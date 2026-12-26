import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text } from "react-native";
import { usePostLike, type Likeable } from "./Likes";

type Props = {
  post: Likeable;
  overlay?: boolean;
};

export function LikeButton({ post, overlay = false }: Props) {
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
        <SymbolView
          name={{ ios: "heart", android: "favorite", web: "favorite" }}
          size={size}
          tintColor={color}
        />
      )}
      <Text
        style={{
          color,
          fontSize: overlay ? 12 : 17,
          fontWeight: "700",
          fontVariant: ["tabular-nums"],
        }}
      >
        {likes}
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
