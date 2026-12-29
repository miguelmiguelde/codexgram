import { MemberPhoto } from "@/photos/MemberPhoto";
import { Image, type ImageSource } from "expo-image";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewStyle,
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
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

export type ViewerPhoto = {
  key: string;
  /**
   * A file, a request, or a path on our backend. Undefined while loading, null
   * when it can't be shown.
   */
  source: string | ImageSource | null | undefined;
  label: string;
  ratio: number;
  /** Chat photos must stay in memory. */
  cachePolicy: "disk" | "memory";
  /** Finds another source. Without it, the photo is shown as unavailable. */
  onError?: () => void;
};

type ViewerProps = {
  photo: ViewerPhoto;
  /** What swiping, or the arrows, lead to. */
  previous?: ViewerPhoto;
  next?: ViewerPhoto;
  /** Called with the key of the photo to open. */
  onStep?: (key: string) => void;
  onDelete?: () => void;
  onSave?: () => void;
  isSaving?: boolean;
  /** Where Close leads when the viewer was opened from a link. */
  fallback: "/home" | "/messages";
};

/** Full-screen photo with pinch to zoom, and others to swipe to. */
export function PhotoViewer({
  photo,
  previous,
  next,
  onStep,
  onDelete,
  onSave,
  isSaving,
  fallback,
}: ViewerProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const top = insets.top + 10;
  const right = insets.right + 16;
  // Photos sit side by side in numbered places. Moving on changes the place in
  // view, and photos that load before this one never shift it.
  const [place, setPlace] = useState(0);
  function step(direction: -1 | 1) {
    const target = direction > 0 ? next : previous;
    if (!target) return;
    setPlace(place + direction);
    onStep?.(target.key);
  }
  const middle = (height - 44) / 2;

  return (
    <GestureHandlerRootView style={styles.page}>
      <StatusBar style="light" />
      <Strip
        // A new width needs new offsets.
        key={`${width}-${height}`}
        photos={[previous, photo, next]}
        place={place}
        width={width}
        height={height}
        onStep={step}
      />
      {previous && (
        <RoundButton
          testID="previous-photo"
          label="Previous photo"
          icon={{ ios: "chevron.left", android: "chevron_left", web: "chevron_left" }}
          onPress={() => step(-1)}
          style={{ top: middle, left: insets.left + 10 }}
        />
      )}
      {next && (
        <RoundButton
          testID="next-photo"
          label="Next photo"
          icon={{ ios: "chevron.right", android: "chevron_right", web: "chevron_right" }}
          onPress={() => step(1)}
          style={{ top: middle, right: insets.right + 10 }}
        />
      )}
      {onSave && (
        <RoundButton
          testID="save-photo"
          label="Save photo to gallery"
          icon={{ ios: "arrow.down.to.line", android: "download", web: "download" }}
          onPress={onSave}
          busy={isSaving}
          style={{ top, left: insets.left + 16 }}
        />
      )}
      {onDelete && (
        <RoundButton
          testID="delete-photo"
          label="Delete photo"
          icon={{ ios: "trash", android: "delete", web: "delete" }}
          onPress={onDelete}
          style={{ top, right: right + 56 }}
        />
      )}
      <RoundButton
        testID="close-media"
        label="Close photo"
        icon={{ ios: "xmark", android: "close", web: "close" }}
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace(fallback)
        }
        style={{ top, right }}
      />
    </GestureHandlerRootView>
  );
}

function RoundButton({
  testID,
  label,
  icon,
  onPress,
  busy = false,
  style,
}: {
  testID: string;
  label: string;
  icon: SymbolViewProps["name"];
  onPress: () => void;
  busy?: boolean;
  style: ViewStyle;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      hitSlop={6}
      disabled={busy}
      onPress={onPress}
      style={[styles.button, style]}
    >
      {busy ? (
        <ActivityIndicator color="white" />
      ) : (
        <SymbolView name={icon} size={23} weight="semibold" tintColor="white" />
      )}
    </Pressable>
  );
}

type StripProps = {
  /** The one before, the open one, and the one after. */
  photos: (ViewerPhoto | undefined)[];
  place: number;
  width: number;
  height: number;
  onStep: (direction: -1 | 1) => void;
};

function Strip({ photos, place, width, height, onStep }: StripProps) {
  const [start] = useState(place);
  const rest = (start - place) * width;
  const offset = useSharedValue(rest);
  useEffect(() => {
    offset.set(withTiming(rest, settle));
  }, [offset, rest]);
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.get() }],
  }));
  return (
    <Animated.View style={[StyleSheet.absoluteFill, slide]}>
      {photos.map(
        (photo, i) =>
          photo && (
            <Photo
              // The same photo, so it isn't loaded again when it's reached.
              key={photo.key}
              photo={photo}
              open={i === 1}
              left={(place - start + i - 1) * width}
              width={width}
              height={height}
              offset={offset}
              rest={rest}
              hasPrevious={!!photos[0]}
              hasNext={!!photos[2]}
              onStep={onStep}
            />
          ),
      )}
    </Animated.View>
  );
}

const settle = { duration: 220 };

type PhotoProps = {
  photo: ViewerPhoto;
  /** Whether it's the one in view. */
  open: boolean;
  left: number;
  width: number;
  height: number;
  /** Where the strip is, and where it is when this photo is in view. */
  offset: SharedValue<number>;
  rest: number;
  hasPrevious: boolean;
  hasNext: boolean;
  onStep: (direction: -1 | 1) => void;
};

function Photo({
  photo,
  open,
  left,
  width,
  height,
  offset,
  rest,
  hasPrevious,
  hasNext,
  onStep,
}: PhotoProps) {
  const { source, label, ratio, cachePolicy, onError } = photo;
  const [loaded, setLoaded] = useState<number>();
  const [failed, setFailed] = useState(false);
  const aspect = loaded ?? ratio;
  const photoWidth = Math.min(width, height * aspect);
  const photoHeight = photoWidth / aspect;
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const anchor = useSharedValue({ scale: 1, x: 0, y: 0 });
  // One that's left comes back as it was at first.
  useEffect(() => {
    if (open) return;
    for (const value of [x, y]) value.set(withTiming(0, settle));
    scale.set(withTiming(1, settle));
  }, [open, scale, x, y]);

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
      // A second finger ends a swipe.
      offset.set(withTiming(rest, settle));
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
      if (event.numberOfPointers !== 1) return;
      if (scale.get() > 1) {
        move(x.get() + event.changeX, y.get() + event.changeY, scale.get());
        return;
      }
      // At its normal size, a photo can be swiped away.
      offset.set(
        clamp(
          offset.get() + event.changeX,
          rest - (hasNext ? width : 0),
          rest + (hasPrevious ? width : 0),
        ),
      );
    },
    onDeactivate(event) {
      "worklet";
      const moved = offset.get() - rest;
      const far = Math.abs(moved) > width / 4;
      const flicked = moved * event.velocityX > 0 && Math.abs(event.velocityX) > 500;
      if (event.canceled || scale.get() > 1 || !moved || !(far || flicked)) {
        offset.set(withTiming(rest, settle));
        return;
      }
      offset.set(withTiming(rest + (moved > 0 ? width : -width), settle));
      scheduleOnRN(onStep, moved > 0 ? -1 : 1);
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
  const unavailable = source === null || failed;

  return (
    <GestureDetector gesture={gestures}>
      <View
        style={[styles.photo, { left, width, height }]}
        collapsable={false}
        testID={open ? "media-viewport" : undefined}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      >
        {unavailable && (
          <Text style={styles.missing}>This photo is unavailable.</Text>
        )}
        {!unavailable && !loaded && (
          <ActivityIndicator color="white" style={StyleSheet.absoluteFill} />
        )}
        {!unavailable && source !== undefined && (
          <Animated.View style={[StyleSheet.absoluteFill, transform]}>
            <Picture
              source={source}
              cachePolicy={cachePolicy}
              accessible
              accessibilityLabel={label || "Photo"}
              contentFit="contain"
              onError={onError ?? (() => setFailed(true))}
              style={StyleSheet.absoluteFill}
              onLoad={({ source }) =>
                setLoaded(source.width / source.height || ratio)
              }
            />
          </Animated.View>
        )}
      </View>
    </GestureDetector>
  );
}

/** A request is used as it is. Only paths are made into one. */
function Picture({
  source,
  ...props
}: Omit<Parameters<typeof MemberPhoto>[0], "source"> & {
  source: string | ImageSource;
}) {
  return typeof source === "string" ? (
    <MemberPhoto source={source} {...props} />
  ) : (
    <Image source={source} {...props} />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "black", overflow: "hidden" },
  photo: { position: "absolute", top: 0, overflow: "hidden" },
  missing: { color: "white", fontSize: 16, margin: "auto" },
  button: {
    position: "absolute",
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#222226bc",
  },
});
