import { useStoryLike } from "@/feed/Likes";
import { Image } from "expo-image";
import { RoundButton } from "./RoundButton";

/** Likes someone else's story, or takes that back. Only they can see it. */
export function StoryLike(story: { id: string; liked: boolean }) {
  const { liked, toggleLike } = useStoryLike(story);
  return (
    <RoundButton
      testID="story-like"
      label={liked ? "Unlike story" : "Like story"}
      icon="heart"
      isSelected={liked}
      onPress={toggleLike}
    >
      {liked && (
        <Image
          source={require("../../assets/images/explore/heart-filled.svg")}
          style={{ width: 22, height: 22 }}
        />
      )}
    </RoundButton>
  );
}
