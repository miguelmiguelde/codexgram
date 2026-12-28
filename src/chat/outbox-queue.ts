import { errorMessage, isPhotoExpired } from "@/errors";
import { preparePhoto } from "@/photos/prepare";
import type { Photo } from "@/photos/picker";
import type { Id } from "../../convex/_generated/dataModel";

export type Outgoing = {
  clientId: string;
  to: Id<"profiles">;
  text: string;
  photo?: Photo;
  /** From 0 to 1, for the photo. */
  progress: number;
  /** Set once the photo is stored, so a retry doesn't send it again. */
  mediaId?: Id<"media">;
  /** The photo it was last sent with. The server may have the message already. */
  offered?: Id<"media">;
  createdAt: number;
  /** While true it can't be discarded. The server may have it already. */
  delivering?: boolean;
  error?: string;
};

type Server = {
  upload: (
    photo: Photo,
    to: Id<"profiles">,
    onProgress: (fraction: number) => void,
    /** Aborted when the message is discarded. */
    signal: AbortSignal,
  ) => Promise<Id<"media">>;
  verify: (mediaId: Id<"media">) => Promise<unknown>;
  deliver: (message: {
    clientId: string;
    to: Id<"profiles">;
    text: string;
    mediaId?: Id<"media">;
  }) => Promise<Id<"messages">>;
  newId: () => string;
};

type State = {
  /** Newest first. */
  items: readonly Outgoing[];
  /** Files on this phone by clientId, so sent photos aren't downloaded again. */
  sentPhotos: Readonly<Record<string, string>>;
  /**
   * The delivered message by clientId, for photos. Lets a photo that was opened
   * while sending load from the server.
   */
  delivered: Readonly<Record<string, Id<"messages">>>;
};

// How many delivered photos to remember. Older ones load from the server.
const maxRemembered = 100;

/** Stops waiting for `work` once aborted, even if it never settles. */
const unlessAborted = <T>(work: Promise<T>, signal: AbortSignal) =>
  Promise.race([
    work,
    new Promise<never>((_, reject) => {
      const stop = () => reject(new Error("Discarded"));
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop);
    }),
  ]);

const without = <T>(record: Readonly<Record<string, T>>, key: string) => {
  const { [key]: _, ...rest } = record;
  return rest;
};

/**
 * Messages on their way out. They outlive the chat screen, not a restart.
 *
 * Photos upload side by side, but each person receives messages in the order
 * they were sent: a text waits for the photo before it. A message that fails
 * steps aside, and rejoins at the end if it's sent again.
 */
export class OutboxQueue {
  private state: State = { items: [], sentPhotos: {}, delivered: {} };
  private listeners = new Set<() => void>();
  /** The last message in line for each person who has any. */
  private lastTurn = new Map<Id<"profiles">, Promise<void>>();
  /** Stops each message that's on its way. */
  private running = new Map<string, AbortController>();
  /** Photos that are open. */
  private held = new Set<{ clientId: string }>();

  constructor(private server: Server) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getState = () => this.state;

  /** `after` is the newest message on screen, in case this phone's clock is slow. */
  send = (
    to: Id<"profiles">,
    text: string,
    photo?: Photo,
    after: number = 0,
  ) => {
    const newest = this.state.items.find((item) => item.to === to);
    const item: Outgoing = {
      clientId: this.server.newId(),
      to,
      text,
      photo,
      progress: 0,
      createdAt: Math.max(
        Date.now(),
        after + 1,
        (newest?.createdAt ?? 0) + 1,
      ),
    };
    this.update({
      items: [item, ...this.state.items],
      sentPhotos: photo
        ? { ...this.state.sentPhotos, [item.clientId]: photo.uri }
        : this.state.sentPhotos,
    });
    return this.enqueue(item);
  };

  retry = (clientId: string) => {
    const item = this.find(clientId);
    if (!item?.error) return;
    // The same clientId, so it can't be delivered twice.
    this.change(clientId, { error: undefined });
    return this.enqueue({ ...item, error: undefined });
  };

  /**
   * Deletes a message that wasn't sent, or cancels one on its way. Once it's
   * being delivered it's too late, and it stays until that's settled.
   */
  discard = (clientId: string) => {
    if (this.find(clientId)?.delivering) return;
    // Its upload may be stuck, and later messages are waiting for it.
    this.running.get(clientId)?.abort();
    this.update({
      items: this.state.items.filter((item) => item.clientId !== clientId),
      sentPhotos: without(this.state.sentPhotos, clientId),
    });
  };

  /** Has the photo load from the server, because its file here is gone. */
  forgetPhoto = (clientId: string) => {
    if (!(clientId in this.state.sentPhotos)) return;
    this.update({ sentPhotos: without(this.state.sentPhotos, clientId) });
  };

  /** Remembers an open photo, however many are sent. Returns how to stop. */
  hold = (clientId: string) => {
    const hold = { clientId };
    this.held.add(hold);
    return () => void this.held.delete(hold);
  };

  /** All at once, so a photo on screen is always either sending or delivered. */
  private settle({ clientId, photo }: Outgoing, messageId: Id<"messages">) {
    const items = this.state.items.filter((item) => item.clientId !== clientId);
    if (!photo) return this.update({ items });
    const delivered = { ...this.state.delivered, [clientId]: messageId };
    const sentPhotos = { ...this.state.sentPhotos };
    const held = new Set(Array.from(this.held, (hold) => hold.clientId));
    const closed = Object.keys(delivered).filter((id) => !held.has(id));
    for (const oldest of closed.slice(0, -maxRemembered)) {
      delete delivered[oldest];
      delete sentPhotos[oldest];
    }
    this.update({ items, delivered, sentPhotos });
  }

  private enqueue(item: Outgoing) {
    const { clientId, to } = item;
    const controller = new AbortController();
    const { signal } = controller;
    this.running.set(clientId, controller);
    // One that was sent before goes again as it was: only the server knows if it
    // arrived, and it recognizes it by the same photo, even one that's gone.
    const { mediaId: earlier, offered } = item;
    const ready =
      earlier && earlier === offered
        ? Promise.resolve(earlier)
        : this.prepare(item, signal);
    // Handled below, once it's this message's turn.
    ready.catch(() => {});
    const turn = (this.lastTurn.get(to) ?? Promise.resolve()).then(async () => {
      // Convex holds a send until the phone is back online, so an error here
      // means the server refused it or the photo didn't upload.
      try {
        const mediaId = await unlessAborted(ready, signal);
        let messageId: Id<"messages">;
        try {
          messageId = await this.deliver(item, mediaId);
        } catch (error) {
          // It can also run out while waiting for its turn.
          if (!isPhotoExpired(error)) throw error;
          this.change(clientId, { mediaId: undefined, progress: 0 });
          messageId = await this.deliver(
            item,
            await unlessAborted(
              this.prepare({ ...item, mediaId: undefined }, signal),
              signal,
            ),
          );
        }
        this.settle(item, messageId);
      } catch (error) {
        this.change(clientId, { error: errorMessage(error) });
      }
      this.running.delete(clientId);
      if (this.lastTurn.get(to) === turn) this.lastTurn.delete(to);
    });
    this.lastTurn.set(to, turn);
    return turn;
  }

  private async deliver(
    { clientId, to, text }: Outgoing,
    mediaId?: Id<"media">,
  ) {
    this.stopIfDiscarded(clientId);
    this.change(clientId, { delivering: true, offered: mediaId });
    try {
      return await this.server.deliver({ clientId, to, text, mediaId });
    } catch (error) {
      this.change(clientId, { delivering: false });
      throw error;
    }
  }

  /** The error reaches nobody, because the message is no longer in the list. */
  private stopIfDiscarded(clientId: string) {
    if (!this.find(clientId)) throw new Error("Discarded");
  }

  private async prepare(
    { clientId, to, photo, mediaId }: Outgoing,
    signal: AbortSignal,
  ) {
    if (!photo) return undefined;
    return await preparePhoto({
      mediaId,
      verify: this.server.verify,
      upload: () => {
        this.stopIfDiscarded(clientId);
        this.change(clientId, { mediaId: undefined, progress: 0 });
        return this.server.upload(
          photo,
          to,
          (progress) => this.change(clientId, { progress }),
          signal,
        );
      },
      onUploaded: (fresh) => {
        this.stopIfDiscarded(clientId);
        this.change(clientId, { mediaId: fresh, progress: 1 });
      },
    });
  }

  private find(clientId: string) {
    return this.state.items.find((item) => item.clientId === clientId);
  }

  private change(clientId: string, values: Partial<Outgoing>) {
    this.update({
      items: this.state.items.map((item) =>
        item.clientId === clientId ? { ...item, ...values } : item,
      ),
    });
  }

  private update(values: Partial<State>) {
    this.state = { ...this.state, ...values };
    for (const listener of this.listeners) listener();
  }
}
