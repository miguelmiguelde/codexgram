import type { Photo } from "@/photos/picker";
import { useIsInFront } from "@/stories/use-attention";
import { Image, type ImageStyle } from "expo-image";
import { useEffect, useState } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { isVideo, lengthOf } from "./asset";
import { PlaySign, SoundButton, VideoBadge, VideoProblem } from "./controls";
import { spokenLength } from "./length";
import { usePicture } from "./local";
import { claimPlayback, levels } from "./playback";
import { useToggle } from "./use-toggle";
import { VideoClip } from "./VideoClip";

/** Keeps videos on the screens below silent while this is open. */
export function useCover() {
  useEffect(() => claimPlayback(levels.cover), []);
}

/** A small picture of a photo or video that was chosen on this phone. */
export function LocalThumbnail({
  photo,
  hasLength,
  style,
}: {
  photo: Photo;
  /** Where there's room to say that it's a video. */
  hasLength?: boolean;
  style: StyleProp<ImageStyle>;
}) {
  const picture = usePicture(photo);
  const length = lengthOf(photo);
  return (
    <View>
      <Image
        source={picture}
        contentFit="cover"
        style={[isVideo(photo) && { backgroundColor: "#33333c" }, style]}
      />
      {hasLength && isVideo(photo) && <VideoBadge duration={length ?? 0} />}
    </View>
  );
}

/** A video that was chosen on this phone, before it's shared. */
export function LocalVideo({
  photo,
  testID,
  accessibilityLabel,
  style,
}: {
  photo: Photo;
  testID: string;
  accessibilityLabel: string;
  style: StyleProp<ViewStyle>;
}) {
  const isInFront = useIsInFront();
  const picture = usePicture(photo);
  const { isPlaying, isFailed, play, pause, fail } = useToggle();
  const [place, setPlace] = useState(0);
  const length = lengthOf(photo);
  return (
    <View style={style}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${accessibilityLabel}${length ? `, ${spokenLength(length)}` : ""}`}
        accessibilityHint={isPlaying ? "Pauses the video" : "Plays the video"}
        accessibilityValue={{ text: isPlaying ? "Playing" : "Paused" }}
        onPress={isPlaying ? pause : play}
        style={StyleSheet.absoluteFill}
      >
        <Image
          source={picture}
          contentFit="contain"
          style={StyleSheet.absoluteFill}
        />
        {!isFailed && (
          <VideoClip
            source={photo.uri}
            level={levels.preview}
            isWanted={isPlaying && isInFront}
            startAt={place}
            onEnd={pause}
            onInterrupted={pause}
            onFailed={fail}
            onLeave={setPlace}
            style={StyleSheet.absoluteFill}
          />
        )}
        {!isPlaying && !isFailed && <PlaySign />}
      </Pressable>
      {isFailed ? (
        <VideoProblem onRetry={play} />
      ) : (
        <SoundButton testID={`${testID}-sound`} />
      )}
    </View>
  );
}
