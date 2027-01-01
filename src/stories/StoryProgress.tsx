import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { onServerTimeRenewed } from "./server-time";

/** How long a photo is shown. */
export const storyDuration = 5000;

type Props = {
  index: number;
  count: number;
  /** While false, its time stands still. */
  isRunning: boolean;
  onEnd: () => void;
};

/** A bar for each story. The open one's fills up, and then it's over. */
export function StoryProgress({ index, count, isRunning, onEnd }: Props) {
  // Not in the bar itself: that's another one once an earlier story is gone.
  const progress = useProgress(isRunning, onEnd);
  return <StoryBars index={index} count={count} progress={progress} />;
}

/** The same for a video, which says itself how far it is. */
export function StoryBars({
  index,
  count,
  progress,
}: Pick<Props, "index" | "count"> & { progress: SharedValue<number> }) {
  return (
    <View
      style={styles.bars}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {Array.from({ length: count }, (_, i) => (
        <View key={i} testID={`story-bar-${i}`} style={styles.track}>
          {i < index && <View style={styles.full} />}
          {i === index && <Current progress={progress} />}
        </View>
      ))}
    </View>
  );
}

function useProgress(isRunning: boolean, onEnd: () => void) {
  const progress = useSharedValue(0);
  const elapsed = useRef(0);
  const end = useRef(onEnd);
  useEffect(() => {
    end.current = onEnd;
  }, [onEnd]);
  /** Changes when the timer has to be started again. */
  const [start, setStart] = useState(0);
  useEffect(() => onServerTimeRenewed(() => setStart((n) => n + 1)), []);
  // The timer decides. The bar only shows it.
  useEffect(() => {
    if (!isRunning) return;
    // Not by the clock, which can be set meanwhile.
    const from = performance.now();
    const left = storyDuration - elapsed.current;
    progress.set(
      withTiming(1, {
        duration: left,
        easing: Easing.linear,
        // It says how much time is left, so it isn't decoration.
        reduceMotion: ReduceMotion.Never,
      }),
    );
    const timer = setTimeout(() => {
      // iOS has it end early when the clock is set forward.
      if (performance.now() - from < left - 50) setStart((n) => n + 1);
      else end.current();
    }, left);
    return () => {
      clearTimeout(timer);
      elapsed.current = Math.min(
        storyDuration,
        elapsed.current + performance.now() - from,
      );
      progress.set(elapsed.current / storyDuration);
    };
  }, [isRunning, start, progress]);
  return progress;
}

function Current({ progress }: { progress: SharedValue<number> }) {
  const width = useAnimatedStyle(() => ({ width: `${progress.get() * 100}%` }));
  return <Animated.View style={[styles.full, width]} />;
}

const styles = StyleSheet.create({
  bars: { flexDirection: "row", gap: 4 },
  track: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: "#ffffff66",
  },
  full: { width: "100%", height: "100%", backgroundColor: "white" },
});
