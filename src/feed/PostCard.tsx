import { SaveButton, ShareButton } from "@/feed/PostButtons";
import { PostPhoto } from "@/feed/PostPhoto";
import { usePostLike } from "./Likes";
import { Image } from "expo-image";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useActionRow } from "./action-row";
import { cardHeader, widestColumn, type HomeLayout } from "./home-layout";
import type { Post } from "./posts";
import { Avatar } from "./ProfileRow";
import { timeAgo } from "./time-ago";

type Props = {
  post: Post;
  now: number;
  layout: HomeLayout;
  /** Whether it's the video to play, if it has one. */
  isActive?: boolean;
  /** Its video was tapped while another one was playing. */
  onActivate?: () => void;
  onVideoLayout?: (bounds: { y: number; height: number }) => void;
  onProfile: () => void;
  onComments: () => void;
  onMore: () => void;
};

export function PostCard({
  post,
  now,
  layout,
  isActive,
  onActivate,
  onVideoLayout,
  onProfile,
  onComments,
  onMore,
}: Props) {
  const s = layout.scale;
  const { liked, likes, toggleLike } = usePostLike(post);
  const comments = post.comments;
  const body = { fontSize: 16.85 * s, lineHeight: 22.5 * s, color: "#101016" };
  const { gap, label, text } = useActionRow((window) => ({
    width: Math.min(window, widestColumn) - 23 * s,
    // Four icons, the padding of their buttons, and a gap before each count.
    fixed: (31 + 3 * 27 + 8 * 7 + 2 * 7) * s,
    gap: 12 * s,
    smallestGap: 2 * s,
    fontSize: 17.4 * s,
    counts: [likes, comments],
  }));
  const action = [
    styles.action,
    // Counts give way before the other buttons do.
    { gap: 7 * s, paddingHorizontal: 7 * s, flexShrink: 1 },
  ];
  const count = { ...text, style: [styles.count, text.style] };
  return (
    <View>
      <View
        style={[
          styles.row,
          {
            minHeight: cardHeader * s,
            paddingLeft: 19 * s,
            paddingRight: 10 * s,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View ${post.author.username}’s profile`}
          testID={"author-avatar-" + post.id}
          onPress={onProfile}
        >
          <Avatar profile={post.author} size={48 * s} />
        </Pressable>
        <View style={{ flex: 1, marginLeft: 16 * s, alignItems: "flex-start" }}>
          <Text
            accessibilityRole="link"
            testID={"author-name-" + post.id}
            onPress={onProfile}
            style={{
              color: "#15141e",
              fontWeight: "700",
              fontSize: 20.5 * s,
              lineHeight: 24 * s,
            }}
          >
            {post.author.username}
          </Text>
          <Text style={[body, styles.muted]}>
            {timeAgo(post.createdAt, now)}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post options"
          testID={"options-" + post.id}
          onPress={onMore}
          style={[styles.action, styles.more, { width: 44 * s }]}
        >
          <Image
            source={require("../../assets/images/home/more.png")}
            style={{ width: 27 * s, height: 7 * s }}
          />
        </Pressable>
      </View>
      {post.video ? (
        <View
          testID={`video-frame-${post.id}`}
          onLayout={({ nativeEvent }) => onVideoLayout?.(nativeEvent.layout)}
        >
          <PostPhoto
            post={post}
            layout={layout}
            isActive={isActive}
            onActivate={onActivate}
          />
        </View>
      ) : (
        <PostPhoto post={post} layout={layout} />
      )}
      <View
        style={[
          styles.row,
          {
            height: 44 * s,
            paddingLeft: 11 * s,
            paddingRight: 12 * s,
            gap,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          testID={"like-" + post.id}
          accessibilityLabel={liked ? "Unlike" : "Like"}
          accessibilityState={{ selected: liked }}
          accessibilityValue={{
            text: `${likes} ${likes === 1 ? "like" : "likes"}`,
          }}
          onPress={toggleLike}
          style={action}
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
          <Text {...count}>{label(likes)}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          testID={"comment-" + post.id}
          accessibilityLabel="Comment"
          accessibilityValue={{
            text: `${comments} ${comments === 1 ? "comment" : "comments"}`,
          }}
          onPress={onComments}
          style={action}
        >
          <Image
            source={require("../../assets/images/home/comment.png")}
            style={{ width: 27 * s, height: 24 * s }}
          />
          <Text {...count}>{label(comments)}</Text>
        </Pressable>
        <ShareButton post={post} size={27 * s} padding={7 * s} />
        <SaveButton post={post} size={27 * s} padding={7 * s} />
      </View>
      {!!post.caption && (
        <Text
          style={[
            body,
            { fontSize: 16.75 * s, marginHorizontal: 20 * s, marginTop: 2 * s },
          ]}
        >
          <Text style={styles.bold} onPress={onProfile}>
            {post.author.username}
          </Text>{" "}
          {post.caption}
        </Text>
      )}
      <View
        style={{
          backgroundColor: "#dedfe5",
          marginHorizontal: layout.margin,
          marginTop: (post.caption ? 17 : 8) * s,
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
  action: { flexDirection: "row", alignItems: "center", minHeight: 44 },
  more: { justifyContent: "center" },
  // Equal-width digits, so a changing count doesn't nudge its neighbor.
  count: { fontWeight: "700", color: "#09090c", fontVariant: ["tabular-nums"] },
});
