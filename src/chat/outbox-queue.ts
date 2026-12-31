import { errorMessage, expiredPhotos, isPhotoExpired } from "@/errors";
import { preparePhoto } from "@/photos/prepare";
import type { Post } from "@/feed/posts";
import type { Profile } from "@/feed/profiles";
import type { Photo } from "@/photos/picker";
import { ConvexError } from "convex/values";
import type { Id } from "../../convex/_generated/dataModel";
import { sharedPost, type SharedPost } from "./shared-post";

export type OutgoingPhoto = {
  file: Photo;
  /** From 0 to 1. */
  progress: number;
  /** Set once it's stored, so a retry doesn't send it again. */
  mediaId?: Id<"media">;
};

export type Outgoing = {
  clientId: string;
  to: Id<"profiles">;
  text: string;
  photos: readonly OutgoingPhoto[];
  /** The post it's about, on its own. */
  share?: {
    postId: Id<"posts">;
    /** Kept, as the chat may not exist yet if it fails. */
    person: Profile;
    /** Null once the post is gone. Then it can only be discarded. */
    preview: SharedPost | null;
  };
  /** The photos it was last sent with. The server may have the message already. */
  offered?: readonly Id<"media">[];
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
    mediaIds: Id<"media">[];
    postId?: Id<"posts">;
  }) => Promise<Id<"messages">>;
  /** Removes uploads whose message was given up, unless it was sent after all. */
  abandon: (mediaIds: Id<"media">[]) => Promise<unknown>;
  newId: () => string;
};

type State = {
  /** Newest first. */
  items: readonly Outgoing[];
  /** Files on this phone by clientId, so sent photos aren't downloaded again. */
  sentPhotos: Readonly<Record<string, readonly string[]>>;
  /**
   * The delivered message by clientId, for photos. Lets a photo that was opened
   * while sending load from the server.
   */
  delivered: Readonly<Record<string, Id<"messages">>>;
  /** Posts that arrived, by `shareKey`. For as long as the member is signed in. */
  shared: ReadonlySet<string>;
};

/** One post for one person. */
export const shareKey = (to: Id<"profiles">, postId: Id<"posts">) =>
  `${to}/${postId}`;

const postGone = "This post is no longer available.";

// How many delivered photos to remember. Older ones load from the server.
const maxRemembered = 100;

// Uploads of one message at the same time. More would only slow each other down.
const maxUploads = 3;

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
 * they were sent: a text waits for the photos before it. A message is only sent
 * once all its photos are stored. One that fails steps aside, and rejoins at the
 * end if it's sent again.
 */
export class OutboxQueue {
  private state: State = {
    items: [],
    sentPhotos: {},
    delivered: {},
    shared: new Set(),
  };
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
    photos: readonly Photo[] = [],
    after: number = 0,
  ) => this.add(to, { text }, photos, after);

  /**
   * Shares a post with someone, once. While that's on its way or after it has
   * arrived, asking again changes nothing. After a failure it sends the same
   * message again.
   */
  share = (person: Profile, post: Post) => {
    const { id: to } = person;
    if (this.state.shared.has(shareKey(to, post.id))) return;
    const item = this.state.items.find(
      (item) => item.to === to && item.share?.postId === post.id,
    );
    if (item) return this.retry(item.clientId);
    const share = { postId: post.id, person, preview: sharedPost(post) };
    return this.add(to, { text: "", share });
  };

  /**
   * A post was deleted, so nothing of it is shown any more, and sending it is no
   * use. One that's being delivered may have arrived before that.
   */
  forgetPost = (postId: Id<"posts">) =>
    this.update({
      items: this.state.items.map((item) =>
        item.share?.postId === postId && item.share.preview
          ? {
              ...item,
              share: { ...item.share, preview: null },
              error: item.delivering ? item.error : postGone,
            }
          : item,
      ),
    });

  private add(
    to: Id<"profiles">,
    content: Pick<Outgoing, "text" | "share">,
    photos: readonly Photo[] = [],
    after: number = 0,
  ) {
    const newest = this.state.items.find((item) => item.to === to);
    const item: Outgoing = {
      clientId: this.server.newId(),
      to,
      ...content,
      photos: photos.map((file) => ({ file, progress: 0 })),
      createdAt: Math.max(
        Date.now(),
        after + 1,
        (newest?.createdAt ?? 0) + 1,
      ),
    };
    this.update({
      items: [item, ...this.state.items],
      sentPhotos: photos.length
        ? {
            ...this.state.sentPhotos,
            [item.clientId]: photos.map(({ uri }) => uri),
          }
        : this.state.sentPhotos,
    });
    return this.enqueue(item);
  }

  retry = (clientId: string) => {
    const item = this.find(clientId);
    if (!item?.error || item.share?.preview === null) return;
    // The same clientId, so it can't be delivered twice.
    this.change(clientId, { error: undefined });
    return this.enqueue({ ...item, error: undefined });
  };

  /**
   * Deletes a message that wasn't sent, or cancels one on its way. Once it's
   * being delivered it's too late, and it stays until that's settled.
   */
  discard = (clientId: string) => {
    const item = this.find(clientId);
    if (!item || item.delivering) return;
    // Its upload may be stuck, and later messages are waiting for it.
    this.running.get(clientId)?.abort();
    this.update({
      items: this.state.items.filter((item) => item.clientId !== clientId),
      sentPhotos: without(this.state.sentPhotos, clientId),
    });
    this.abandon(item.photos.flatMap(({ mediaId }) => mediaId ?? []));
  };

  /** Has its photos load from the server, because a file here is gone. */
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
  private settle(
    { clientId, to, photos, share }: Outgoing,
    messageId: Id<"messages">,
  ) {
    const items = this.state.items.filter((item) => item.clientId !== clientId);
    if (share) {
      const shared = new Set(this.state.shared).add(shareKey(to, share.postId));
      return this.update({ items, shared });
    }
    if (!photos.length) return this.update({ items });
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
    // arrived, and it recognizes it by the same photos, even ones that are gone.
    const { offered } = item;
    const ready =
      offered?.length &&
      item.photos.every(({ mediaId }, i) => mediaId === offered[i])
        ? Promise.resolve([...offered])
        : this.prepare(item, signal);
    // Handled below, once it's this message's turn.
    ready.catch(() => {});
    const turn = (this.lastTurn.get(to) ?? Promise.resolve()).then(async () => {
      // Convex holds a send until the phone is back online, so an error here
      // means the server refused it or a photo didn't upload.
      try {
        const mediaIds = await unlessAborted(ready, signal);
        let messageId: Id<"messages">;
        try {
          messageId = await this.deliver(item, mediaIds);
        } catch (error) {
          // They can also run out while waiting for their turn.
          if (!isPhotoExpired(error)) throw error;
          const gone = expiredPhotos(error) ?? mediaIds;
          const photos = item.photos.map(({ file }, i) =>
            gone.includes(mediaIds[i])
              ? { file, progress: 0 }
              : { file, progress: 1, mediaId: mediaIds[i] },
          );
          this.change(clientId, { photos });
          messageId = await this.deliver(
            item,
            await unlessAborted(
              this.prepare({ ...item, photos }, signal),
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
    { clientId, to, text, share }: Outgoing,
    mediaIds: Id<"media">[],
  ) {
    this.stopIfDiscarded(clientId);
    // It went while this was waiting for its turn.
    if (this.find(clientId)?.share?.preview === null)
      throw new ConvexError(postGone);
    this.change(clientId, { delivering: true, offered: mediaIds });
    try {
      return await this.server.deliver({
        clientId,
        to,
        text,
        mediaIds,
        // Left out otherwise, as an older backend would refuse it.
        ...(share && { postId: share.postId }),
      });
    } catch (error) {
      this.change(clientId, { delivering: false });
      throw error;
    }
  }

  /** The error reaches nobody, because the message is no longer in the list. */
  private stopIfDiscarded(clientId: string) {
    if (!this.find(clientId)) throw new Error("Discarded");
  }

  /**
   * Gets every photo onto the server, a few at a time. After a failure it starts
   * no more, and waits for the ones under way: a retry then only sends the rest.
   */
  private async prepare(item: Outgoing, signal: AbortSignal) {
    const mediaIds: Id<"media">[] = [];
    const errors: unknown[] = [];
    let next = 0;
    const work = async () => {
      while (next < item.photos.length && !errors.length) {
        const position = next++;
        try {
          mediaIds[position] = await this.preparePhoto(item, position, signal);
        } catch (error) {
          errors.push(error);
        }
      }
    };
    await Promise.all(Array.from({ length: maxUploads }, work));
    if (errors.length) throw errors[0];
    return mediaIds;
  }

  private preparePhoto(
    { clientId, to, photos }: Outgoing,
    position: number,
    signal: AbortSignal,
  ) {
    const { file, mediaId } = photos[position];
    return preparePhoto({
      mediaId,
      verify: this.server.verify,
      upload: () => {
        this.stopIfDiscarded(clientId);
        this.changePhoto(clientId, position, {
          mediaId: undefined,
          progress: 0,
        });
        return this.server.upload(
          file,
          to,
          (progress) => this.changePhoto(clientId, position, { progress }),
          signal,
        );
      },
      onUploaded: (fresh) => {
        // It finished just as the message was discarded.
        if (!this.find(clientId)) this.abandon([fresh]);
        this.stopIfDiscarded(clientId);
        this.changePhoto(clientId, position, { mediaId: fresh, progress: 1 });
      },
    });
  }

  /** If this fails, the server removes them after a day. */
  private abandon(mediaIds: Id<"media">[]) {
    if (mediaIds.length) this.server.abandon(mediaIds).catch(() => {});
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

  private changePhoto(
    clientId: string,
    position: number,
    values: Partial<OutgoingPhoto>,
  ) {
    const photos = this.find(clientId)?.photos.map((photo, i) =>
      i === position ? { ...photo, ...values } : photo,
    );
    if (photos) this.change(clientId, { photos });
  }

  private update(values: Partial<State>) {
    this.state = { ...this.state, ...values };
    for (const listener of this.listeners) listener();
  }
}
