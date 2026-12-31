import { useEffect } from "react";
import { Platform } from "react-native";
import {
  cancelAnimation,
  ReduceMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { renewServerTime, watchClock } from "./server-time";
import { useIsInView } from "./use-attention";

/**
 * Notices when an iPhone's clock is set back while the app is in front. No timer
 * can do that, as they'd all be late by as much. An animation isn't. It does keep
 * the phone drawing, so it's only for where a story can end in plain sight.
 */
export function useClockWatch(isNeeded = true) {
  const isInView = useIsInView() && isNeeded;
  const beat = useSharedValue(0);
  useEffect(() => {
    // Nothing was watching until now, and timers may be late from then.
    if (isInView) renewServerTime();
  }, [isInView]);
  useEffect(() => {
    if (Platform.OS !== "ios" || !isInView) return;
    let isOn = true;
    function wait() {
      beat.set(0);
      beat.set(
        withTiming(
          1,
          { duration: 1000, reduceMotion: ReduceMotion.Never },
          (isFinished) => {
            "worklet";
            if (isFinished) scheduleOnRN(look);
          },
        ),
      );
    }
    function look() {
      if (!isOn) return;
      watchClock();
      wait();
    }
    wait();
    return () => {
      isOn = false;
      cancelAnimation(beat);
    };
  }, [isInView, beat]);
}
