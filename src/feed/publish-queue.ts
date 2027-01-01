import { errorMessage, isVideoRefused } from "@/errors";
import type { Photo } from "@/photos/picker";
import { preparePhoto } from "@/photos/prepare";
import type { Id } from "../../convex/_generated/dataModel";

export type Upload = {
  key: string;
  photo: Photo;
  caption: string;
  progress: number;
  /** Set once the file is stored, so a retry doesn't send it again. */
  mediaId?: Id<"media">;
  error?: string;
  /** It can't be shared, however often it's tried. Its file is gone already. */
  isRefused?: boolean;
  /** The server may have the post already, so it's too late to cancel. */
  isCreating?: boolean;
};

type Server = {
  upload: (
    photo: Photo,
    onProgress: (fraction: number) => void,
    /** Aborted when the post is given up. */
    signal: AbortSignal,
  ) => Promise<Id<"media">>;
  verify: (
    mediaId: Id<"media">,
    photo: Photo,
    signal: AbortSignal,
  ) => Promise<unknown>;
  create: (post: { mediaId: Id<"media">; caption: string }) => Promise<unknown>;
  /** Removes an upload that was given up, unless it's in use after all. */
  abandon: (mediaId: Id<"media">) => Promise<unknown>;
  /** The phone's own copy isn't needed any more. */
  onGone?: (photo: Photo) => void;
};

/**
 * Posts on their way out, newest first. Each upload makes its own post on the
 * server, so an item must never have two attempts running at once.
 */
export class PublishQueue {
  private items: readonly Upload[] = [];
  private listeners = new Set<() => void>();
  private keys = 0;
  /** Posts being created. The server may have them already. */
  private creating = new Set<string>();
  /** Stops each attempt that's under way. */
  private running = new Map<string, AbortController>();

  constructor(private server: Server) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getItems = () => this.items;

  publish = (photo: Photo, caption: string) => {
    // A second tap on Share.
    if (this.items.some((item) => item.photo === photo)) return;
    const item = { key: String(++this.keys), photo, caption, progress: 0 };
    this.update([item, ...this.items]);
    return this.run(item);
  };

  retry = (key: string) => {
    // Read here, because the button that was tapped may be out of date. Only a
    // failed attempt has an error, and it goes as soon as the next one starts.
    const item = this.items.find((other) => other.key === key);
    if (!item?.error || item.isRefused) return;
    this.change(key, { error: undefined });
    return this.run(item);
  };

  /**
   * Gives up a post, also if a retry has just started. Once it's being created
   * it's too late, and it stays in the list until that succeeds or fails.
   */
  discard = (key: string) => {
    if (this.creating.has(key)) return;
    this.running.get(key)?.abort();
    const mediaId = this.items.find((item) => item.key === key)?.mediaId;
    if (mediaId) this.abandon(mediaId);
    this.remove(key);
  };

  /** If this fails, the server removes it after a day. */
  private abandon(mediaId: Id<"media">) {
    this.server.abandon(mediaId).catch(() => {});
  }

  private remove(key: string) {
    const gone = this.items.find((item) => item.key === key);
    this.update(this.items.filter((item) => item.key !== key));
    if (gone && !gone.isRefused) this.server.onGone?.(gone.photo);
  }

  private async run({ key, photo, caption, mediaId: earlier }: Upload) {
    // The error reaches nobody, because the post is no longer in the list.
    const stopIfDiscarded = () => {
      if (!this.items.some((item) => item.key === key))
        throw new Error("Discarded");
    };
    const controller = new AbortController();
    const { signal } = controller;
    this.running.set(key, controller);
    try {
      const mediaId = await preparePhoto({
        mediaId: earlier,
        verify: (mediaId) => this.server.verify(mediaId, photo, signal),
        upload: () => {
          stopIfDiscarded();
          this.change(key, { mediaId: undefined, progress: 0 });
          return this.server.upload(
            photo,
            (progress) => this.change(key, { progress }),
            signal,
          );
        },
        onUploaded: (mediaId) => {
          // It finished just as it was given up.
          if (signal.aborted) this.abandon(mediaId);
          stopIfDiscarded();
          this.change(key, { mediaId, progress: 1 });
        },
      });
      stopIfDiscarded();
      this.creating.add(key);
      this.change(key, { isCreating: true });
      await this.server.create({ mediaId, caption });
      this.remove(key);
    } catch (error) {
      if (isVideoRefused(error)) return this.refuse(key, error);
      this.change(key, { error: errorMessage(error), isCreating: false });
    } finally {
      this.creating.delete(key);
      if (this.running.get(key) === controller) this.running.delete(key);
    }
  }

  /** It only stays to say why. The server has nothing of it any more. */
  private refuse(key: string, error: unknown) {
    const item = this.items.find((other) => other.key === key);
    if (!item) return;
    this.change(key, {
      error: errorMessage(error),
      isRefused: true,
      mediaId: undefined,
      isCreating: false,
    });
    this.server.onGone?.(item.photo);
  }

  private change(key: string, values: Partial<Upload>) {
    this.update(
      this.items.map((item) =>
        item.key === key ? { ...item, ...values } : item,
      ),
    );
  }

  private update(items: readonly Upload[]) {
    this.items = items;
    for (const listener of this.listeners) listener();
  }
}
