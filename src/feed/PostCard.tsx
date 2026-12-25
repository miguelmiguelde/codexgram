import { PostPhoto } from "@/feed/PostPhoto";
import { useComments } from "./Comments";
import { usePostLike } from "./Likes";
import { Image } from "expo-image";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Post } from "./posts";

type Props = {
  post: Post;
  scale: number;
  onComments: () => void;
  onMore: () => void;
};

export function PostCard({ post, scale: s, onComments, onMore }: Props) {
  const { liked, likes, toggleLike } = usePostLike(post);
  const { count } = useComments(post.id);
  const body = { fontSize: 16.85 * s, lineHeight: 22.5 * s, color: "#101016" };
  return (
    <View>
      <View
        style={[
          styles.row,
          { minHeight: 71 * s, paddingLeft: 19 * s, paddingRight: 10 * s },
        ]}
      >
        <Image
          source={post.avatar}
          style={{ width: 48 * s, height: 48 * s, borderRadius: 24 * s }}
        />
        <View style={{ flex: 1, marginLeft: 16 * s }}>
          <Text
            style={{
              color: "#15141e",
              fontWeight: "700",
              fontSize: 20.5 * s,
              lineHeight: 24 * s,
            }}
          >
            {post.author}
          </Text>
          <Text style={[body, styles.muted]}>{post.time}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post options"
          onPress={onMore}
          style={[styles.action, { width: 44 * s }]}
        >
          <Image
            source={require("../../assets/images/home/more.png")}
            style={{ width: 27 * s, height: 7 * s }}
          />
        </Pressable>
      </View>
      <PostPhoto post={post} scale={s} />
      <View
        style={[
          styles.row,
          { height: 44 * s, paddingLeft: 11 * s, gap: 10 * s },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          testID={"like-" + post.id}
          accessibilityLabel={liked ? "Unlike" : "Like"}
          accessibilityState={{ selected: liked }}
          onPress={toggleLike}
          style={[styles.action, { width: 45 * s }]}
        >
          <Image
            source={
              liked
                ? require("../../assets/images/home/liked.png")
                : require("../../assets/images/home/activity.png")
            }
            style={{ width: 31 * s, height: 27 * s }}
            contentFit="contain"
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          testID={"comment-" + post.id}
          accessibilityLabel="Comment"
          onPress={onComments}
          style={[styles.action, { width: 44 * s }]}
        >
          <Image
            source={require("../../assets/images/home/comment.png")}
            style={{ width: 27 * s, height: 24 * s }}
          />
        </Pressable>
      </View>
      <View style={{ paddingHorizontal: 20 * s }}>
        <Text style={[body, styles.bold, { fontSize: 17.4 * s }]}>
          {likes} {likes === 1 ? "like" : "likes"}
        </Text>
        <View style={[styles.row, { flexWrap: "wrap" }]}>
          <Text style={[body, { fontSize: 16.75 * s }]}>
            <Text style={styles.bold}>{post.author}</Text> {post.caption}
          </Text>
          {post.id === "mountains" && (
            <Image
              source={require("../../assets/images/home/peak.png")}
              style={{ marginLeft: 4 * s, width: 29 * s, height: 20 * s }}
            />
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          testID={"comments-" + post.id}
          onPress={onComments}
          hitSlop={8}
          style={{
            marginTop: 5 * s,
            marginBottom: 17 * s,
            alignSelf: "flex-start",
          }}
        >
          <Text style={[body, styles.muted]}>
            {count > 1
              ? `View all ${count} comments`
              : count
                ? "View 1 comment"
                : "Add a comment"}
          </Text>
        </Pressable>
      </View>
      <View
        style={{
          backgroundColor: "#dedfe5",
          marginHorizontal: 7 * s,
          height: s,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  muted: { color: "#606475", fontWeight: "500" },
  bold: { fontWeight: "700", color: "#09090c" },
  action: {
    alignItems: "center",
    justifyContent: "center",
    width: 44,
    minHeight: 44,
  },
});
