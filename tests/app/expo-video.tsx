import { useEffect, useRef, useState } from "react";

/** Stands in for expo-video and the events of expo. See setup.ts. */

type Listener = (event: never) => void;
type Source = { uri: string; headers?: Record<string, string> } | null;

/** Every player that isn't released yet, in the order they were made. */
export const players: FakePlayer[] = [];
/** Files that can't be played. */
export const broken = new Set<string>();
export const playing = () => players.filter((player) => player.playing);

/** Plays nothing, but keeps its state like a real one. */
export class FakePlayer {
  loop = false;
  muted = false;
  timeUpdateEventInterval = 0;
  currentTime = 0;
  duration = 0;
  status = "idle";
  playing = false;
  source: Source = null;
  sources: Source[] = [];
  isReleased = false;
  videoTrack = { size: { width: 720, height: 1280 } };
  private listeners = new Map<string, Set<Listener>>();

  constructor() {
    players.push(this);
  }

  addListener(name: string, listener: Listener) {
    const all = this.listeners.get(name) ?? new Set();
    this.listeners.set(name, all.add(listener));
    return { remove: () => void all.delete(listener) };
  }

  emit(name: string, event: object = {}) {
    for (const listener of [...(this.listeners.get(name) ?? [])])
      listener(event as never);
  }

  async replaceAsync(source: Source) {
    this.check();
    this.source = source;
    this.sources.push(source);
    await null;
    if (!this.isReleased) this.setStatus("loading");
  }

  /** What the phone does by itself. */
  setStatus(status: string) {
    this.status = status;
    this.emit("statusChange", { status });
  }

  setPlaying(isPlaying: boolean) {
    if (this.playing === isPlaying) return;
    this.playing = isPlaying;
    this.emit("playingChange", { isPlaying });
  }

  load(duration = 12) {
    this.duration = duration;
    this.currentTime = 0;
    this.setStatus("readyToPlay");
  }

  reach(currentTime: number) {
    this.currentTime = currentTime;
    this.emit("timeUpdate", { currentTime });
  }

  end() {
    this.currentTime = this.duration;
    this.setPlaying(false);
    this.emit("playToEnd");
  }

  play() {
    this.check();
    if (this.status === "readyToPlay") this.setPlaying(true);
    // Android has nothing left to play then.
    else if (this.status === "idle")
      void Promise.resolve().then(() => this.emit("playToEnd"));
  }

  pause() {
    this.check();
    this.setPlaying(false);
  }

  async generateThumbnailsAsync() {
    return [];
  }

  release() {
    this.isReleased = true;
    this.playing = false;
    if (players.includes(this)) players.splice(players.indexOf(this), 1);
  }

  private check() {
    if (this.isReleased) throw new Error("It was released");
  }
}

export function useVideoPlayer(
  _source: null,
  setup?: (player: FakePlayer) => void,
) {
  const [player] = useState(() => {
    const created = new FakePlayer();
    setup?.(created);
    return created;
  });
  // Before the effects of whoever uses it end, as in the real one.
  useEffect(() => () => player.release(), [player]);
  return player;
}

/** Opens what's on the phone by itself. */
export function createVideoPlayer() {
  const player = new FakePlayer();
  // Not one that's on the screen.
  players.pop();
  const { replaceAsync } = player;
  player.replaceAsync = async (source) => {
    await replaceAsync.call(player, source);
    if (broken.has(source!.uri)) player.setStatus("error");
    else player.load();
  };
  return player;
}

export function VideoView({
  player,
  onFirstFrameRender,
}: {
  player: FakePlayer;
  onFirstFrameRender?: () => void;
}) {
  const shown = useRef(onFirstFrameRender);
  useEffect(() => {
    shown.current = onFirstFrameRender;
  });
  useEffect(() => {
    const { remove } = player.addListener("statusChange", ((event: {
      status: string;
    }) => {
      if (event.status === "readyToPlay") shown.current?.();
    }) as Listener);
    return remove;
  }, [player]);
  return <div data-testid="video-view" />;
}

export function useEventListener(
  player: FakePlayer,
  name: string,
  listener: Listener,
) {
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(
    () =>
      player.addListener(name, ((event: never) =>
        latest.current(event)) as Listener).remove,
    [player, name],
  );
}

/** An app without the package for notifications. Tests of those replace it. */
export const isRunningInExpoGo = () => false;
export const requireOptionalNativeModule = () => null;
