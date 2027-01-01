import { config } from "@/config";
import { useSessionState } from "@/session/ConvexSession";
import { useEventListener } from "expo";
import { useVideoPlayer, type VideoPlayer } from "expo-video";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { claimPlayback } from "./playback";
import { isSoundOff, useSoundOff } from "./sound";

type Options = {
  /** A path on our backend, or a file on this phone. */
  source: string;
  /** See `levels` in playback.ts. */
  level: number;
  /** Whether it should play. It still waits for its turn. */
  isWanted: boolean;
  /** Where to begin, in seconds. */
  startAt?: number;
  onEnd: () => void;
  /** The phone paused it, as for a call or when headphones are unplugged. */
  onInterrupted: () => void;
};

/** A sign-in token lasts about a minute. One this old may be the problem. */
const oldToken = 30_000;

/** In seconds. A player that reports its end can be this far from it. */
const nearEnd = 0.25;
/** One that stands still this close to it is over, even if it doesn't say so. */
const atEnd = 0.05;
/** In milliseconds. A player that stood still for a moment goes on by then. */
const settling = 700;

/** Nothing can be done with a player that's gone, and nothing needs to be. */
function tell(player: VideoPlayer, change: (player: VideoPlayer) => void) {
  try {
    change(player);
  } catch {}
}

/**
 * A player for one video. It plays only while it's wanted and it's its turn. The
 * backend checks who is asking for every part of a video, so when that fails it
 * asks again with a new token, and goes on from the same place.
 */
export function useVideo({
  source,
  level,
  isWanted,
  startAt = 0,
  onEnd,
  onInterrupted,
}: Options) {
  const { photoToken } = useSessionState();
  const player = useVideoPlayer(null, (created) => {
    created.loop = false;
    created.muted = isSoundOff();
    created.timeUpdateEventInterval = 0.25;
  });
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  /** From 0 to 1, for a bar. */
  const progress = useSharedValue(0);
  const place = useRef(startAt);
  const isTurn = useRef(false);
  /** Whether the player has the video. Android ends an empty one at once. */
  const isLoaded = useRef(false);
  const hasEnded = useRef(false);
  /** The player got to its end, so it has to go back before it can play. */
  const isSpent = useRef(false);
  /**
   * From one start to the next stop. Events arrive in order but late, so the
   * end of an earlier run can still arrive in this one. `isUnderway` once an
   * event shows that this one plays. Any end before that is an old one.
   */
  const run = useRef({ from: startAt, isUnderway: false, hasCompleted: false });
  const newRun = () => {
    const from = place.current;
    run.current = { from, isUnderway: false, hasCompleted: false };
  };
  const loadedAt = useRef(0);
  const latest = useRef({ onEnd, onInterrupted });
  useLayoutEffect(() => {
    latest.current = { onEnd, onInterrupted };
  });

  useEffect(() => {
    let current = true;
    const fail = () => current && setStatus("failed");
    async function load() {
      const isLocal = !source.startsWith("/");
      const token = isLocal
        ? undefined
        : (attempt === 0 && photoToken.peek()) ||
          (await photoToken.get(attempt > 0));
      if (!current) return;
      if (!isLocal && !token) return fail();
      loadedAt.current = performance.now();
      isLoaded.current = false;
      newRun();
      await player.replaceAsync(
        isLocal
          ? { uri: source }
          : {
              uri: config!.convexSiteUrl + source,
              headers: { Authorization: `Bearer ${token}` },
              contentType: "progressive",
            },
      );
    }
    load().catch(fail);
    return () => {
      current = false;
    };
  }, [player, source, attempt, photoToken]);

  const isMuted = useSoundOff();
  useEffect(
    () => tell(player, (one) => void (one.muted = isMuted)),
    [player, isMuted],
  );

  /** Shows where it is. While it plays, the bar moves on by itself. */
  function showPlace(seconds: number, isMoving: boolean) {
    const { duration } = player;
    if (!(duration > 0)) return;
    progress.set(Math.min(1, seconds / duration));
    const left = Math.max(0, duration - seconds);
    if (isMoving)
      progress.set(
        withTiming(1, {
          duration: left * 1000,
          easing: Easing.linear,
          // It says how much time is left, so it isn't decoration.
          reduceMotion: ReduceMotion.Never,
        }),
      );
  }

  const check = useRef<ReturnType<typeof setTimeout>>(undefined);
  function stopCheck() {
    clearTimeout(check.current);
    check.current = undefined;
  }
  const isWithin = (spare: number) =>
    player.duration > 0 && player.duration - player.currentTime <= spare;

  /**
   * Ends it if this run is really over. `isSettled` if the player has had time
   * to do what it was told, so that its state can be relied on by itself.
   */
  function endIfOver(isSettled: boolean) {
    const { from, isUnderway, hasCompleted } = run.current;
    if (!isTurn.current || !isLoaded.current || hasEnded.current) return false;
    if (AppState.currentState !== "active") return false;
    if (!hasCompleted && !isSettled) return false;
    if (!isUnderway && !(isSettled && player.currentTime > from + 0.01))
      return false;
    if (!isWithin(hasCompleted ? nearEnd : atEnd)) return false;
    // Android is idle at the end, and iOS stays ready on the last frame.
    const { status } = player;
    const isStill =
      status === "idle" ||
      (!player.playing &&
        (status === "readyToPlay" ||
          (status === "loading" && isSettled && hasCompleted)));
    if (!isStill) return false;
    stopCheck();
    cancelAnimation(progress);
    progress.set(1);
    // If it plays again, it's from the beginning.
    hasEnded.current = true;
    isSpent.current = true;
    place.current = 0;
    latest.current.onEnd();
    return true;
  }

  /**
   * Looks again once the player has settled. Its end can be reported while it
   * still says that it plays, or much later, or not at all.
   */
  function checkSoon(canInterrupt: boolean, isLast = false) {
    stopCheck();
    check.current = setTimeout(() => {
      check.current = undefined;
      if (!isTurn.current || !isLoaded.current || hasEnded.current) return;
      if (AppState.currentState !== "active") return checkSoon(canInterrupt);
      if (endIfOver(true) || !canInterrupt) return;
      if (player.playing || player.status !== "readyToPlay") return;
      // So close to the end, that may just not have been reported yet.
      if (!isLast && isWithin(nearEnd)) checkSoon(true, true);
      else latest.current.onInterrupted();
    }, settling);
  }

  // Relinquish the turn in the same commit that hides or pauses the video,
  // before a queued native event can advance the viewer.
  useLayoutEffect(() => {
    if (!isWanted) return;
    return claimPlayback(level, {
      start() {
        isTurn.current = true;
        hasEnded.current = false;
        newRun();
        // Otherwise it starts once it's ready.
        if (!isLoaded.current) return;
        tell(player, (one) => {
          // A last frame can arrive after pause. Resume at the last watched
          // position, even if the native player has already reached its end.
          if (
            isSpent.current ||
            one.status === "idle" ||
            (one.duration > 0 && one.duration - one.currentTime <= atEnd)
          )
            one.currentTime = place.current;
          isSpent.current = false;
          one.play();
        });
      },
      stop() {
        isTurn.current = false;
        clearTimeout(check.current);
        check.current = undefined;
        cancelAnimation(progress);
        tell(player, (one) => one.pause());
      },
    });
  }, [isWanted, level, player, progress]);

  useEventListener(player, "statusChange", ({ status: now }) => {
    if (now === "readyToPlay") {
      setStatus("ready");
      // A new source starts at the beginning, and doesn't always start at all.
      // Later on this only says that more has loaded, and can be out of date.
      const at = place.current;
      if (!isLoaded.current && Math.abs(player.currentTime - at) > 1)
        tell(player, (one) => void (one.currentTime = at));
      if (!isLoaded.current) isSpent.current = false;
      isLoaded.current = true;
      if (isTurn.current) player.play();
      return;
    }
    if (now === "loading") {
      // Android loads again after going back from its end, and can get to the
      // end from there without ever saying that it plays.
      if (isTurn.current && isLoaded.current) run.current.isUnderway = true;
      cancelAnimation(progress);
      setStatus("loading");
    }
    if (now !== "error") return;
    isLoaded.current = false;
    cancelAnimation(progress);
    const isOld = performance.now() - loadedAt.current > oldToken;
    if (source.startsWith("/") && (attempt === 0 || isOld)) {
      setStatus("loading");
      setAttempt((count) => count + 1);
    } else setStatus("failed");
  });
  useEventListener(player, "timeUpdate", ({ currentTime }) => {
    // Before it got to its place, or while the next source loads.
    if (!isTurn.current || player.status !== "readyToPlay" || hasEnded.current)
      return;
    // A final time update can precede a pause and its queued completion.
    if (currentTime < player.duration) place.current = currentTime;
    showPlace(currentTime, player.playing);
  });
  useEventListener(player, "playingChange", ({ isPlaying }) => {
    stopCheck();
    if (isTurn.current && player.status === "readyToPlay" && !hasEnded.current)
      showPlace(player.currentTime, isPlaying);
    if (isPlaying) {
      // It was told to stop just as it started.
      if (!isTurn.current) player.pause();
      else run.current.isUnderway = true;
      return;
    }
    if (!isTurn.current) return;
    // It also stops for a moment by itself, to load or at the end.
    if (!endIfOver(false)) checkSoon(true);
  });
  useEventListener(player, "playToEnd", () => {
    if (!isLoaded.current) return;
    // Also if it isn't its turn any more, or it would stay there.
    if (!isTurn.current) {
      isSpent.current = true;
      return;
    }
    if (hasEnded.current) return;
    if (run.current.isUnderway && isWithin(nearEnd))
      run.current.hasCompleted = true;
    if (!endIfOver(false) && check.current === undefined) checkSoon(false);
  });

  return {
    player,
    progress,
    status,
    isMuted,
    /** Where it is, in seconds. */
    getPlace: () => place.current,
    retry() {
      setStatus("loading");
      setAttempt((count) => count + 1);
    },
  };
}
