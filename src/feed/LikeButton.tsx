import { Icon } from "@/Icon";
import { Image } from "expo-image";
import { Pressable, StyleSheet, Text, type TextProps } from "react-native";
import { usePostLike, type Likeable } from "./Likes";

type Props = {
  post: Likeable;
  overlay?: boolean;
  /** How to write the count, where there may be little room for it. */
  count?: { label: (likes: number) => string; text: TextProps };
};

export function LikeButton({ post, overlay = false, count: shown }: Props) {
  const { liked, likes, toggleLike } = usePostLike(post);
  const size = overlay ? 15 : 27;
  const color = overlay ? "white" : "#15141e";
  const count = likes === 1 ? "1 like" : `${likes} likes`;
  return (
    <Pressable
      testID={`${overlay ? "grid" : "detail"}-like-${post.id}`}
      accessibilityRole="button"
      accessibilityLabel={liked ? "Unlike" : "Like"}
      accessibilityState={{ selected: liked }}
      accessibilityValue={{ text: count }}
      onPress={toggleLike}
      style={({ pressed }) => [
        styles.button,
        // It gives way before the other buttons do.
        shown && { flexShrink: 1 },
        overlay && styles.overlay,
        pressed && { opacity: 0.7 },
      ]}
    >
      {liked ? (
        <Image
          source={require("../../assets/images/explore/heart-filled.svg")}
          style={{ width: size, height: size }}
        />
      ) : (
        <Icon name="heart" size={size} color={color} />
      )}
      <Text
        {...shown?.text}
        style={[
          {
            color,
            fontSize: overlay ? 12 : 17,
            fontWeight: "700",
            fontVariant: ["tabular-nums"],
          },
          shown?.text.style,
        ]}
      >
        {shown ? shown.label(likes) : likes}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    gap: 8,
  },
  overlay: {
    position: "absolute",
    bottom: 0,
    left: 0,
    gap: 4,
    paddingLeft: 9,
    paddingRight: 10,
    paddingTop: 13,
  },
});
