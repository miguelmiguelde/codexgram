import { Image } from "expo-image";
import { StyleSheet, View, type ViewProps } from "react-native";
import {
  GestureDetector,
  useExclusiveGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { type Likeable, usePostLike } from "./Likes";

type Props = Pick<
  ViewProps,
  | "children"
  | "style"
  | "testID"
  | "accessibilityLabel"
  | "accessibilityHint"
  | "accessibilityValue"
> & {
  post: Likeable;
  compact?: boolean;
  kind?: "photo" | "video";
  onOpen: () => void;
};

export function PhotoGestures({
  post,
  compact,
  kind = "photo",
  onOpen,
  children,
  ...props
}: Props) {
  const { like } = usePostLike(post);
  const progress = useSharedValue(1);
  function showLike() {
    like();
    progress.set(0);
    progress.set(withTiming(1, { duration: 650, easing: Easing.linear }));
  }

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    maxDelay: 300,
    maxDistance: 10,
    runOnJS: true,
    onActivate: showLike,
  });
  const singleTap = useTapGesture({
    maxDistance: 10,
    runOnJS: true,
    onActivate: onOpen,
  });
  // The single tap waits for the double tap to fail.
  const taps = useExclusiveGestures(doubleTap, singleTap);
  const heart = useAnimatedStyle(() => {
    const t = progress.get();
    return {
      opacity: interpolate(t, [0, 0.1, 0.65, 1], [0, 1, 1, 0]),
      transform: [
        {
          scale: interpolate(
            t,
            [0, 0.23, 0.38, 0.65, 1],
            [0.45, 1.12, 1, 1, 0.85],
          ),
        },
      ],
    };
  });
  const size = compact ? 50 : 88;
  return (
    <GestureDetector gesture={taps}>
      <View
        {...props}
        accessible
        accessibilityRole="button"
        accessibilityActions={[
          { name: "activate" },
          { name: "like", label: `Like ${kind}` },
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "like") showLike();
          if (nativeEvent.actionName === "activate") onOpen();
        }}
      >
        {children}
        <Animated.View pointerEvents="none" style={[styles.overlay, heart]}>
          <Image
            source={require("../../assets/images/explore/heart-filled.svg")}
            style={{ width: size, height: size }}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
});
