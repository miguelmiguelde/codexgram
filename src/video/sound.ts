import { useSyncExternalStore } from "react";

/**
 * Whether videos are silent, for all of them. They are until the member turns
 * the sound on, which then lasts until the app is closed.
 */
let isMuted = true;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const isSoundOff = () => isMuted;

export function setSoundOff(value: boolean) {
  isMuted = value;
  for (const listener of listeners) listener();
}

export const useSoundOff = () => useSyncExternalStore(subscribe, isSoundOff);
