import { VideoView, type VideoPlayer } from "expo-video";
import { useEffect } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import { useVideo } from "./use-video";

/** Only the picture. What it's on top of shows until the first frame is there. */
export function VideoPicture({
  player,
  onShown,
}: {
  player: VideoPlayer;
  onShown?: () => void;
}) {
  return (
    <VideoView
      player={player}
      nativeControls={false}
      contentFit="contain"
      // The other kind ignores rounded corners and anything on top of it.
      surfaceType="textureView"
      // Or iOS puts its own button for copying text on top of ours.
      allowsVideoFrameAnalysis={false}
      onFirstFrameRender={onShown}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  );
}

export function VideoBar({ progress }: { progress: SharedValue<number> }) {
  const width = useAnimatedStyle(() => ({ width: `${progress.get() * 100}%` }));
  return <Animated.View style={[styles.full, width]} />;
}

type Props = Omit<Parameters<typeof useVideo>[0], "startAt"> & {
  startAt: number;
  onFailed: () => void;
  /** Where it was when it was taken away, in seconds. */
  onLeave?: (place: number) => void;
  style?: StyleProp<ViewStyle>;
};

/** A video that's loaded, with how far it is. Unmount it to free its memory. */
export function VideoClip({ onFailed, onLeave, style, ...options }: Props) {
  const { player, progress, status, getPlace } = useVideo(options);
  const isFailed = status === "failed";
  useEffect(() => {
    if (isFailed) onFailed();
    // Only when it fails, not when the caller renders again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFailed]);
  useEffect(
    () => () => onLeave?.(getPlace()),
    // Only at the end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return (
    <View pointerEvents="none" style={[styles.clip, style]}>
      <VideoPicture player={player} />
      {status === "loading" && options.isWanted && (
        <View style={styles.center}>
          <ActivityIndicator testID="video-loading" color="white" />
        </View>
      )}
      <View
        style={styles.track}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <VideoBar progress={progress} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  track: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: "#ffffff66",
  },
  full: { height: "100%", backgroundColor: "white" },
});
