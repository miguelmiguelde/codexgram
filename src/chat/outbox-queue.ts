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
  createdAt: number;
  error?: string;
};

type Server = {
  upload: (
    photo: Photo,
    to: Id<"profiles">,
    onProgress: (fraction: number) => void,
  ) => Promise<Id<"media">>;
  verify: (mediaId: Id<"media">) => Promise<unknown>;
  deliver: (message: {
    clientId: string;
    to: Id<"profiles">;
    text: string;
    mediaId?: Id<"media">;
  }) => Promise<unknown>;
  newId: () => string;
};

type State = {
  /** Newest first. */
  items: readonly Outgoing[];
  /** Files on this phone by clientId, so sent photos aren't downloaded again. */
  sentPhotos: Readonly<Record<string, string>>;
};

/**
 * Messages on their way out. They outlive the chat screen, not a restart.
 *
 * Photos upload side by side, but each person receives messages in the order
 * they were sent: a text waits for the photo before it. A message that fails
 * steps aside, and rejoins at the end if it's sent again.
 */
export class OutboxQueue {
  private state: State = { items: [], sentPhotos: {} };
  private listeners = new Set<() => void>();
  private lastTurn = new Map<Id<"profiles">, Promise<void>>();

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

  /** Deletes a message that wasn't sent. */
  discard = (clientId: string) => {
    this.remove(clientId);
    this.forgetPhoto(clientId);
  };

  /** Has the photo load from the server, because its file here is gone. */
  forgetPhoto = (clientId: string) => {
    if (!(clientId in this.state.sentPhotos)) return;
    const { [clientId]: _, ...sentPhotos } = this.state.sentPhotos;
    this.update({ sentPhotos });
  };

  private remove(clientId: string) {
    this.update({
      items: this.state.items.filter((item) => item.clientId !== clientId),
    });
  }

  private enqueue(item: Outgoing) {
    const { clientId, to } = item;
    const ready = this.prepare(item);
    // Handled below, once it's this message's turn.
    ready.catch(() => {});
    const turn = (this.lastTurn.get(to) ?? Promise.resolve()).then(async () => {
      // Convex holds a send until the phone is back online, so an error here
      // means the server refused it or the photo didn't upload.
      try {
        const mediaId = await ready;
        try {
          await this.deliver(item, mediaId);
        } catch (error) {
          // It can also run out while waiting for its turn.
          if (!isPhotoExpired(error)) throw error;
          this.change(clientId, { mediaId: undefined, progress: 0 });
          await this.deliver(
            item,
            await this.prepare({ ...item, mediaId: undefined }),
          );
        }
        this.remove(clientId);
      } catch (error) {
        this.change(clientId, { error: errorMessage(error) });
      }
    });
    this.lastTurn.set(to, turn);
    return turn;
  }

  private deliver({ clientId, to, text }: Outgoing, mediaId?: Id<"media">) {
    return this.server.deliver({ clientId, to, text, mediaId });
  }

  private async prepare({ clientId, to, photo, mediaId }: Outgoing) {
    if (!photo) return undefined;
    return await preparePhoto({
      mediaId,
      verify: this.server.verify,
      upload: () => {
        this.change(clientId, { mediaId: undefined, progress: 0 });
        return this.server.upload(photo, to, (progress) =>
          this.change(clientId, { progress }),
        );
      },
      onUploaded: (fresh) =>
        this.change(clientId, { mediaId: fresh, progress: 1 }),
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
