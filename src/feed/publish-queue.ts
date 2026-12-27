import { errorMessage } from "@/errors";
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
};

type Server = {
  upload: (
    photo: Photo,
    onProgress: (fraction: number) => void,
  ) => Promise<Id<"media">>;
  verify: (mediaId: Id<"media">) => Promise<unknown>;
  create: (post: { mediaId: Id<"media">; caption: string }) => Promise<unknown>;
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
    if (!item?.error) return;
    this.change(key, { error: undefined });
    return this.run(item);
  };

  /**
   * Gives up a post, also if a retry has just started. Once it's being created
   * it's too late, and it stays in the list until that succeeds or fails.
   */
  discard = (key: string) => {
    if (!this.creating.has(key)) this.remove(key);
  };

  private remove(key: string) {
    this.update(this.items.filter((item) => item.key !== key));
  }

  private async run({ key, photo, caption, mediaId: earlier }: Upload) {
    // The error reaches nobody, because the post is no longer in the list.
    const stopIfDiscarded = () => {
      if (!this.items.some((item) => item.key === key))
        throw new Error("Discarded");
    };
    try {
      const mediaId = await preparePhoto({
        mediaId: earlier,
        verify: this.server.verify,
        upload: () => {
          stopIfDiscarded();
          this.change(key, { mediaId: undefined, progress: 0 });
          return this.server.upload(photo, (progress) =>
            this.change(key, { progress }),
          );
        },
        onUploaded: (mediaId) => {
          stopIfDiscarded();
          this.change(key, { mediaId, progress: 1 });
        },
      });
      stopIfDiscarded();
      this.creating.add(key);
      await this.server.create({ mediaId, caption });
      this.remove(key);
    } catch (error) {
      this.change(key, { error: errorMessage(error) });
    } finally {
      this.creating.delete(key);
    }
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
