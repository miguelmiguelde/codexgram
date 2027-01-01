import { MemberPhoto } from "@/photos/MemberPhoto";
import { useIsInView } from "@/stories/use-attention";
import { PlaySign, SoundButton, VideoProblem } from "@/video/controls";
import { spokenLength } from "@/video/length";
import { levels } from "@/video/playback";
import { useToggle } from "@/video/use-toggle";
import { VideoClip } from "@/video/VideoClip";
import { useState } from "react";
import {
  StyleSheet,
  View,
  type ImageStyle,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { Likeable } from "./Likes";
import { PhotoGestures } from "./PhotoGestures";
import type { Post } from "./posts";

type Props = {
  post: Likeable & Pick<Post, "caption" | "photo">;
  video: NonNullable<Post["video"]>;
  /**
   * Whether it's the one to look at. Only that one is loaded. The others show
   * their first frame.
   */
  isActive: boolean;
  /** The member started it, so it should be the one. */
  onActivate?: () => void;
  frameStyle: StyleProp<ViewStyle>;
  videoStyle: ViewStyle;
};

/** A tap plays or pauses it, and a double tap likes it. */
export function PostVideo({
  post,
  video,
  isActive,
  onActivate,
  frameStyle,
  videoStyle,
}: Props) {
  const isInView = useIsInView();
  const { isPlaying, isFailed, play, pause, fail } = useToggle();
  const [place, setPlace] = useState(0);
  const isOn = isActive && isPlaying && !isFailed;
  function toggle() {
    if (isOn) return pause();
    start();
  }
  function start() {
    play();
    onActivate?.();
  }
  return (
    <View style={frameStyle}>
      <PhotoGestures
        post={post}
        kind="video"
        accessibilityLabel={`Video, ${spokenLength(video.duration)}${post.caption && `, ${post.caption}`}`}
        accessibilityHint={isOn ? "Pauses the video" : "Plays the video"}
        accessibilityValue={{ text: isOn ? "Playing" : "Paused" }}
        testID={`photo-${post.id}`}
        onOpen={toggle}
        style={styles.whole}
      >
        <MemberPhoto
          source={post.photo}
          contentFit="contain"
          style={videoStyle as ImageStyle}
        />
        {isActive && !isFailed && (
          <View style={styles.above}>
            <VideoClip
              source={video.path}
              level={levels.screen}
              isWanted={isOn && isInView}
              startAt={place}
              onEnd={pause}
              onInterrupted={pause}
              onFailed={fail}
              onLeave={setPlace}
              style={videoStyle}
            />
          </View>
        )}
        {!isOn && !isFailed && <PlaySign />}
      </PhotoGestures>
      {isActive && !isFailed && <SoundButton testID={`sound-${post.id}`} />}
      {isActive && isFailed && <VideoProblem onRetry={start} />}
    </View>
  );
}

const styles = StyleSheet.create({
  whole: { width: "100%", height: "100%" },
  above: StyleSheet.absoluteFill,
});
