import { Avatar } from "@/feed/ProfileRow";
import { Icon } from "@/Icon";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { SharedPost } from "./shared-post";

type Props = {
  /** Null once it was deleted, or can't be seen. */
  post: SharedPost | null;
  outgoing: boolean;
  scale: number;
  accessibilityLabel: string;
  accessibilityHint?: string;
  onPress?: () => void;
  onLongPress?: () => void;
};

export function SharedPostCard({
  post,
  outgoing,
  scale: s,
  onPress,
  ...button
}: Props) {
  const color = outgoing ? "white" : "#101014";
  const width = 236 * s;
  if (!post)
    return (
      <View
        testID="post-unavailable"
        style={[styles.row, { gap: 9 * s, padding: 14 * s }]}
      >
        <Icon name="grid" size={20 * s} color={color} />
        <Text style={{ flexShrink: 1, color, fontSize: 16 * s }}>
          Post unavailable
        </Text>
      </View>
    );
  const { author, photo, caption } = post;
  return (
    <Pressable
      testID={`shared-post-${post.id}`}
      accessibilityRole="button"
      {...button}
      onPress={onPress}
      style={({ pressed }) => [{ width }, pressed && { opacity: 0.8 }]}
    >
      <View style={[styles.row, { gap: 9 * s, padding: 11 * s }]}>
        <Avatar profile={author} size={28 * s} />
        <Text
          numberOfLines={1}
          style={{ flex: 1, color, fontWeight: "700", fontSize: 16 * s }}
        >
          {author.username}
        </Text>
      </View>
      <MemberPhoto
        source={photo}
        contentFit="cover"
        style={{ width, height: width, backgroundColor: "#d9dbe5" }}
      />
      {!!caption && (
        <Text
          numberOfLines={2}
          style={{
            color,
            fontSize: 15.5 * s,
            lineHeight: 20 * s,
            paddingHorizontal: 13 * s,
            paddingVertical: 10 * s,
          }}
        >
          {caption}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
});
