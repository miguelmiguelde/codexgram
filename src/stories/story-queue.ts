import { errorMessage, isVideoRefused } from "@/errors";
import type { Photo } from "@/photos/picker";
import { preparePhoto } from "@/photos/prepare";
import type { Id } from "../../convex/_generated/dataModel";

export type StoryUpload = {
  key: string;
  photo: Photo;
  /** From 0 to 1. */
  progress: number;
  /** `ready` once it's stored and checked, and waits for its turn. */
  status: "waiting" | "uploading" | "ready" | "publishing" | "failed";
  /** Set once the file is stored, so a retry doesn't send it again. */
  mediaId?: Id<"media">;
  error?: string;
  /** It can't be shared, however often it's tried. Its file is gone already. */
  isRefused?: boolean;
};

/** Photos and videos that were shared together. Each becomes a story of its own. */
export type StoryBatch = {
  key: string;
  /** As they were chosen, also those that are done or given up. */
  photos: readonly Photo[];
  /** Those still to be shared, in order. */
  items: readonly StoryUpload[];
  /** How many are shared already. */
  shared: number;
};

type Server = {
  upload: (
    photo: Photo,
    onProgress: (fraction: number) => void,
    /** Aborted when the photo is given up. */
    signal: AbortSignal,
  ) => Promise<Id<"media">>;
  verify: (
    mediaId: Id<"media">,
    photo: Photo,
    signal: AbortSignal,
  ) => Promise<unknown>;
  /** `key` is the same each time this one is tried. */
  publish: (mediaId: Id<"media">, key: string) => Promise<unknown>;
  /** Removes uploads that were given up, unless they're in use after all. */
  abandon: (mediaIds: Id<"media">[]) => Promise<unknown>;
  /** Nothing is left of a batch that shared this many. */
  onDone: (shared: number) => void;
  /** The phone's own copy isn't needed any more. */
  onGone?: (photo: Photo) => void;
};

// Uploads of one batch at the same time. More would only slow each other down.
const maxUploads = 3;

const hasFailed = ({ status }: StoryUpload) => status === "failed";

/** Whether trying again is any use for it. */
const canRetryItem = (item: StoryUpload) => hasFailed(item) && !item.isRefused;
export const canRetry = ({ items }: StoryBatch) => items.some(canRetryItem);

/** Whether nothing more happens until the member retries or gives up a photo. */
export const isStuck = ({ items }: StoryBatch) =>
  items.length > 0 &&
  hasFailed(items[0]) &&
  items.every(({ status }) => status === "failed" || status === "ready");

/** Whether anything is left to give up. What's being published isn't. */
export const canCancel = ({ items }: StoryBatch) =>
  items.some(({ status }) => status !== "publishing");

/**
 * Stories on their way out. Photos upload side by side, but are published one by
 * one, because that's the order they're seen in. So one that fails holds up the
 * rest of its batch until it's tried again or given up.
 *
 * Batches take turns as well, or their stories would mix. One that's held up
 * lets the others go first.
 */
export class StoryQueue {
  /** Newest first. */
  private batches: readonly StoryBatch[] = [];
  private listeners = new Set<() => void>();
  private keys = 0;
  /** Stops each upload that's under way. */
  private running = new Map<string, AbortController>();
  /** The batch that others wait for. */
  private turn?: string;
  private isPublishing = false;

  constructor(private server: Server) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getBatches = () => this.batches;

  publish = (photos: readonly Photo[]) => {
    // A second tap on Share.
    if (this.batches.some((batch) => batch.photos === photos)) return;
    if (!photos.length) return;
    const items = photos.map((photo) => ({
      key: String(++this.keys),
      photo,
      progress: 0,
      status: "waiting" as const,
    }));
    const batch = { key: items[0].key, photos, items, shared: 0 };
    this.update([batch, ...this.batches]);
    this.advance(batch.key);
  };

  /** Tries again whatever failed. Does nothing if that's under way already. */
  retry = (batchKey: string) => {
    for (const { key } of this.find(batchKey)?.items.filter(canRetryItem) ?? [])
      this.change(key, { status: "waiting", error: undefined });
    this.advance(batchKey);
  };

  /**
   * Gives up one photo, or all that are left. What's shared stays, and so does
   * one that's being published, as the server may have it already.
   */
  discard = (batchKey: string, itemKey?: string) => {
    const dropped = (this.find(batchKey)?.items ?? []).filter(
      ({ key, status }) =>
        status !== "publishing" && (!itemKey || key === itemKey),
    );
    if (!dropped.length) return;
    const uploaded: Id<"media">[] = [];
    for (const { key, mediaId } of dropped) {
      this.running.get(key)?.abort();
      if (mediaId) uploaded.push(mediaId);
    }
    this.remove(batchKey, dropped);
    this.abandon(uploaded);
    this.advance(batchKey);
  };

  /** Starts whatever can start now. */
  private advance(batchKey: string) {
    const items = this.find(batchKey)?.items ?? [];
    const isUnderWay = items.filter(({ status }) => status === "uploading");
    for (const item of items
      .filter(({ status }) => status === "waiting")
      .slice(0, Math.max(0, maxUploads - isUnderWay.length)))
      this.prepare(batchKey, item);
    this.publishNext();
  }

  private async prepare(batchKey: string, item: StoryUpload) {
    const { key, photo } = item;
    const controller = new AbortController();
    this.running.set(key, controller);
    this.change(key, { status: "uploading" });
    // The error reaches nobody, because the photo is no longer in the list.
    const stopIfDiscarded = () => {
      if (controller.signal.aborted) throw new Error("Discarded");
    };
    try {
      await preparePhoto({
        mediaId: item.mediaId,
        verify: (mediaId) =>
          this.server.verify(mediaId, photo, controller.signal),
        upload: () => {
          stopIfDiscarded();
          this.change(key, { mediaId: undefined, progress: 0 });
          return this.server.upload(
            photo,
            (progress) => this.change(key, { progress }),
            controller.signal,
          );
        },
        onUploaded: (mediaId) => {
          // It finished just as it was given up.
          if (controller.signal.aborted) this.abandon([mediaId]);
          stopIfDiscarded();
          this.change(key, { mediaId, progress: 1 });
        },
      });
      this.change(key, { status: "ready" });
    } catch (error) {
      const isRefused = isVideoRefused(error) && !controller.signal.aborted;
      this.change(key, {
        status: "failed",
        error: errorMessage(error),
        // The server has nothing of it any more.
        ...(isRefused && { isRefused, mediaId: undefined }),
      });
      if (isRefused) this.server.onGone?.(photo);
    }
    this.running.delete(key);
    this.advance(batchKey);
  }

  private async publishNext() {
    if (this.isPublishing) return;
    const canGoOn = ({ items }: StoryBatch) =>
      items.length > 0 && !hasFailed(items[0]);
    const current = this.batches.find(({ key }) => key === this.turn);
    const batch =
      current && canGoOn(current) ? current : this.batches.findLast(canGoOn);
    this.turn = batch?.key;
    const first = batch?.items[0];
    if (!batch || first?.status !== "ready" || !first.mediaId) return;
    this.isPublishing = true;
    this.change(first.key, { status: "publishing" });
    try {
      await this.server.publish(first.mediaId, first.key);
      this.remove(batch.key, [first], 1);
    } catch (error) {
      // Convex holds a request until the phone is back online, so this means
      // that the server refused it.
      this.change(first.key, { status: "failed", error: errorMessage(error) });
    }
    this.isPublishing = false;
    this.publishNext();
  }

  /** If this fails, the server removes them after a day. */
  private abandon(mediaIds: Id<"media">[]) {
    if (mediaIds.length) this.server.abandon(mediaIds).catch(() => {});
  }

  private find(batchKey: string) {
    return this.batches.find(({ key }) => key === batchKey);
  }

  private remove(
    batchKey: string,
    gone: readonly StoryUpload[],
    shared: number = 0,
  ) {
    const keys = new Set(gone.map(({ key }) => key));
    const batches = this.batches.map((batch) =>
      batch.key === batchKey
        ? {
            ...batch,
            items: batch.items.filter(({ key }) => !keys.has(key)),
            shared: batch.shared + shared,
          }
        : batch,
    );
    for (const { photo, isRefused } of gone)
      if (!isRefused) this.server.onGone?.(photo);
    const done = batches.find(({ items }) => !items.length);
    this.update(batches.filter((batch) => batch !== done));
    if (done?.shared) this.server.onDone(done.shared);
  }

  private change(key: string, values: Partial<StoryUpload>) {
    this.update(
      this.batches.map((batch) =>
        batch.items.some((item) => item.key === key)
          ? {
              ...batch,
              items: batch.items.map((item) =>
                item.key === key ? { ...item, ...values } : item,
              ),
            }
          : batch,
      ),
    );
  }

  private update(batches: readonly StoryBatch[]) {
    this.batches = batches;
    for (const listener of this.listeners) listener();
  }
}
