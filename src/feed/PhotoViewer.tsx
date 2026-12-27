import { Image, type ImageProps } from "expo-image";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
} from "react-native-gesture-handler";
import Animated, {
  clamp,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type ViewerProps = {
  /** Undefined while loading, null when it can't be shown. */
  photo?: Pick<
    PhotoProps,
    "source" | "label" | "ratio" | "cachePolicy" | "onError"
  > | null;
  /** Where Close leads when the viewer was opened from a link. */
  fallback: "/home" | "/messages";
};

/** Full-screen photo with pinch to zoom. */
export function PhotoViewer({ photo, fallback }: ViewerProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  return (
    <GestureHandlerRootView style={styles.page}>
      <StatusBar style="light" />
      {photo === undefined && (
        <ActivityIndicator color="white" style={{ flex: 1 }} />
      )}
      {photo === null && (
        <Text style={styles.missing}>This photo is unavailable.</Text>
      )}
      {photo && (
        <Photo
          key={`${width}-${height}`}
          {...photo}
          width={width}
          height={height}
        />
      )}
      <Pressable
        testID="close-media"
        accessibilityRole="button"
        accessibilityLabel="Close photo"
        hitSlop={8}
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace(fallback)
        }
        style={[
          styles.close,
          { top: insets.top + 10, right: insets.right + 16 },
        ]}
      >
        <SymbolView
          name={{ ios: "xmark", android: "close", web: "close" }}
          size={23}
          weight="semibold"
          tintColor="white"
        />
      </Pressable>
    </GestureHandlerRootView>
  );
}

type PhotoProps = {
  source: ImageProps["source"];
  label: string;
  ratio: number;
  /** Chat photos must stay in memory. */
  cachePolicy: "disk" | "memory";
  onError?: () => void;
  width: number;
  height: number;
};

function Photo({
  source,
  label,
  ratio,
  cachePolicy,
  onError,
  width,
  height,
}: PhotoProps) {
  const [aspect, setAspect] = useState(ratio);
  const photoWidth = Math.min(width, height * aspect);
  const photoHeight = photoWidth / aspect;
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const anchor = useSharedValue({ scale: 1, x: 0, y: 0 });

  function move(dx: number, dy: number, zoom: number) {
    "worklet";
    const limitX = Math.max(0, (photoWidth * zoom - width) / 2);
    const limitY = Math.max(0, (photoHeight * zoom - height) / 2);
    x.set(clamp(dx, -limitX, limitX));
    y.set(clamp(dy, -limitY, limitY));
  }

  const pinch = usePinchGesture({
    onActivate(event) {
      "worklet";
      // Store the point under the fingers in unscaled image coordinates.
      anchor.set({
        scale: scale.get(),
        x: (event.focalX - width / 2 - x.get()) / scale.get(),
        y: (event.focalY - height / 2 - y.get()) / scale.get(),
      });
    },
    onUpdate(event) {
      "worklet";
      // Android reports the remaining finger as the focal point on release.
      if (event.numberOfPointers < 2) return;
      const start = anchor.get();
      const zoom = clamp(start.scale * event.scale, 1, 5);
      scale.set(zoom);
      move(
        event.focalX - width / 2 - start.x * zoom,
        event.focalY - height / 2 - start.y * zoom,
        zoom,
      );
    },
  });
  const pan = usePanGesture({
    averageTouches: true,
    onUpdate(event) {
      "worklet";
      if (event.numberOfPointers === 1 && scale.get() > 1) {
        move(x.get() + event.changeX, y.get() + event.changeY, scale.get());
      }
    },
  });
  const gestures = useSimultaneousGestures(pinch, pan);
  const transform = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.get() },
      { translateY: y.get() },
      { scale: scale.get() },
    ],
  }));

  return (
    <GestureDetector gesture={gestures}>
      <View style={styles.page} collapsable={false} testID="media-viewport">
        <Animated.View style={[StyleSheet.absoluteFill, transform]}>
          <Image
            source={source}
            cachePolicy={cachePolicy}
            accessible
            accessibilityLabel={label || "Photo"}
            contentFit="contain"
            onError={onError}
            style={StyleSheet.absoluteFill}
            onLoad={({ source }) => {
              if (source.width && source.height)
                setAspect(source.width / source.height);
            }}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "black", overflow: "hidden" },
  missing: { color: "white", fontSize: 16, margin: "auto" },
  close: {
    position: "absolute",
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#222226bc",
  },
});
