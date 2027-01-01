import { levels } from "@/video/playback";
import { useVideo } from "@/video/use-video";
import { VideoPicture } from "@/video/VideoClip";
import { useEffect } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { StoryBars } from "./StoryProgress";

type Props = {
  source: string;
  index: number;
  count: number;
  isWanted: boolean;
  /** Its first frame is there, so it can be seen. */
  onShown: () => void;
  onFailed: () => void;
  onInterrupted: () => void;
  onEnd: () => void;
  barStyle: ViewStyle;
};

/** A story's video, and the bars, as only the video knows how far it is. */
export function StoryVideo({
  source,
  index,
  count,
  isWanted,
  onShown,
  onFailed,
  onInterrupted,
  onEnd,
  barStyle,
}: Props) {
  const { player, progress, status } = useVideo({
    source,
    level: levels.screen,
    isWanted,
    onEnd,
    onInterrupted,
  });
  const isFailed = status === "failed";
  useEffect(() => {
    if (isFailed) onFailed();
    // Only when it fails, not when the caller renders again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFailed]);
  return (
    <>
      <VideoPicture player={player} onShown={onShown} />
      <View pointerEvents="none" style={[styles.bars, barStyle]}>
        <StoryBars index={index} count={count} progress={progress} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  bars: {
    position: "absolute",
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
  },
});
