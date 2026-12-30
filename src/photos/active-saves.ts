import { useSyncExternalStore } from "react";

/** How many of a message's photos have ended, whether they were saved or not. */
export type Progress = { done: number; total: number };

type State = {
  /** By photo. Each tells, once it has ended, whether it was saved. */
  photos: Readonly<Record<string, Promise<boolean>>>;
  /** By message, for those whose photos are saved together. */
  batches: Readonly<Record<string, Progress>>;
};

export const keyIn = (message: string, position: number) =>
  `${message}/${position}`;

/**
 * What one session has on its way to the gallery, from any screen. Not part of
 * one: leaving it stops nothing, and coming back shows how far it is.
 *
 * Photos go by their `photoKey`, and messages by the part before the position.
 * Neither changes when a message is delivered.
 */
class ActiveSaves {
  private state: State = { photos: {}, batches: {} };
  private listeners = new Set<() => void>();
  /** Counts the saves that worked, to tell which came first. */
  private count = 0;
  private savedAt = new Map<string, number>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getState = () => this.state;

  private change(next: Partial<State>) {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }

  /** The save of a photo that's going on or about to, if there is one. */
  find = (photo: string): Promise<boolean> | undefined =>
    this.state.photos[photo];

  /** Reserves a photo. The function it returns lets go of it. */
  reserve(photo: string) {
    let settle!: (isSaved: boolean) => void;
    const saved = new Promise<boolean>((resolve) => (settle = resolve));
    this.change({ photos: { ...this.state.photos, [photo]: saved } });
    return (isSaved: boolean) => {
      if (this.state.photos[photo] !== saved) return;
      if (isSaved) this.savedAt.set(photo, ++this.count);
      const { [photo]: _, ...photos } = this.state.photos;
      this.change({ photos });
      settle(isSaved);
    };
  }

  /** Now, for `savedSince`. */
  now = () => this.count;

  /** Whether a photo was saved after that, by anyone. */
  savedSince = (photo: string, time: number) =>
    (this.savedAt.get(photo) ?? 0) > time;

  isBatchActive = (message: string) => message in this.state.batches;

  /** Without `progress` it has ended. */
  setBatch(message: string, progress?: Progress) {
    const { [message]: _, ...batches } = this.state.batches;
    this.change({
      batches: progress ? { ...batches, [message]: progress } : batches,
    });
  }
}

/** By the signal of their session, so one that ends late only changes its own. */
const sessions = new WeakMap<AbortSignal, ActiveSaves>();

export function useActiveSaves(session: AbortSignal) {
  let saves = sessions.get(session);
  if (!saves) sessions.set(session, (saves = new ActiveSaves()));
  const { photos, batches } = useSyncExternalStore(
    saves.subscribe,
    saves.getState,
  );
  return {
    saves,
    isSaving: (photo: string) => photo in photos,
    /** How far a message is, or undefined if none of its photos is being saved. */
    progressOf: (message: string): Progress | undefined =>
      batches[message] ??
      (Object.keys(photos).some((key) => key.startsWith(`${message}/`))
        ? { done: 0, total: 1 }
        : undefined),
  };
}
