import { Icon } from "@/Icon";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { clockLength } from "./length";
import { setSoundOff, useSoundOff } from "./sound";

/** Turns the sound of all videos on or off. */
export function SoundButton({ testID }: { testID: string }) {
  const isOff = useSoundOff();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={isOff ? "Turn sound on" : "Turn sound off"}
      onPress={() => setSoundOff(!isOff)}
      style={({ pressed }) => [styles.sound, pressed && { opacity: 0.7 }]}
    >
      <View style={styles.soundIcon}>
        <Icon name={isOff ? "muted" : "sound"} size={18} color="white" />
      </View>
    </Pressable>
  );
}

/** On a video that isn't playing. A tap anywhere on it plays it. */
export function PlaySign() {
  return (
    <View pointerEvents="none" style={styles.center}>
      <View testID="video-paused" style={styles.play}>
        <Icon name="play" size={34} color="white" />
      </View>
    </View>
  );
}

export function VideoProblem({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={[styles.center, styles.problem]}>
      <Text accessibilityLiveRegion="polite" style={styles.message}>
        Couldn’t play this video.
      </Text>
      <Pressable
        testID="video-retry"
        accessibilityRole="button"
        onPress={onRetry}
        style={styles.retry}
      >
        <Text style={styles.retryLabel}>Try again</Text>
      </Pressable>
    </View>
  );
}

/** On a picture in a grid, to tell that it's a video. Its label says so too. */
export function VideoBadge({ duration }: { duration: number }) {
  return (
    <View
      testID="video-badge"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.badge}
    >
      <Icon name="play" size={12} color="white" />
      <Text maxFontSizeMultiplier={1.4} style={styles.length}>
        {clockLength(duration)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  // Large enough to tap, with a smaller circle to see.
  sound: {
    position: "absolute",
    right: 2,
    bottom: 6,
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  soundIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#222226bc",
  },
  play: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#222226bc",
  },
  problem: { gap: 4, padding: 16, backgroundColor: "#101014b8" },
  message: { color: "white", fontSize: 16, textAlign: "center" },
  retry: { minHeight: 44, justifyContent: "center", paddingHorizontal: 16 },
  retryLabel: { color: "#c9c5ff", fontSize: 16, fontWeight: "700" },
  badge: {
    position: "absolute",
    top: 6,
    right: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingLeft: 5,
    paddingRight: 7,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: "#101014a6",
  },
  length: {
    color: "white",
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
});
