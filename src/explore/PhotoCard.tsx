import { SymbolView } from "expo-symbols";
import { VideoBadge } from "@/video/controls";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { PhotoGestures } from "@/feed/PhotoGestures";
import { LikeButton } from "@/feed/LikeButton";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Profile } from "@/feed/profiles";
import { Author } from "./Author";
import type { Post } from "@/feed/posts";

export function PhotoCard({
  item,
  onSelect,
}: {
  item: Post;
  onSelect: (profile: Profile) => void;
}) {
  const count = item.comments;
  function openPost() {
    router.push({ pathname: "/post/[id]", params: { id: item.id } });
  }
  return (
    <View style={styles.card}>
      <View style={styles.photo}>
        <PhotoGestures
          post={item}
          compact
          testID={`post-${item.id}`}
          kind={item.video && "video"}
          accessibilityLabel={`Open ${item.video ? "video" : "post"} by ${item.author.username}, ${item.caption}`}
          onOpen={openPost}
          style={StyleSheet.absoluteFill}
        >
          <MemberPhoto
            source={item.thumbnail}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
          />
          <LinearGradient
            colors={["#080817c9", "#08081700", "#08081700", "#080817b8"]}
            locations={[0, 0.39, 0.65, 1]}
            style={StyleSheet.absoluteFill}
          />
        </PhotoGestures>
        {item.video && (
          <View pointerEvents="none" style={styles.length}>
            <VideoBadge duration={item.video.duration} />
          </View>
        )}
        <Author
          compact
          profile={item.author}
          testID={`author-${item.id}`}
          onSelect={onSelect}
        />
        <LikeButton post={item} overlay />
        <Pressable
          style={styles.comments}
          testID={"grid-comments-" + item.id}
          accessibilityRole="button"
          accessibilityLabel={count === 1 ? "1 comment" : count + " comments"}
          onPress={() =>
            router.push({
              pathname: "/post/[id]",
              params: { id: item.id, section: "comments" },
            })
          }
        >
          <SymbolView
            name={{
              ios: "bubble.left",
              android: "chat_bubble",
              web: "chat_bubble",
            }}
            size={14}
            tintColor="white"
          />
          <Text style={{ color: "white", fontSize: 12, fontWeight: "700" }}>
            {count}
          </Text>
        </Pressable>
      </View>
      <Pressable accessible={false} onPress={openPost}>
        <Text numberOfLines={2} style={styles.caption}>
          {item.caption}
        </Text>
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  comments: {
    position: "absolute",
    bottom: 0,
    right: 0,
    height: 44,
    minWidth: 40,
    paddingRight: 8,
    paddingTop: 13,
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 4,
    flexDirection: "row",
  },
  // Below the author, who takes up the whole top.
  length: { ...StyleSheet.absoluteFill, top: 36 },
  card: { flex: 1, maxWidth: "32.2%" },
  photo: {
    aspectRatio: 0.8,
    width: "100%",
    borderRadius: 9,
    overflow: "hidden",
    backgroundColor: "#eeeef4",
  },
  caption: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: "500",
    color: "#252532",
    marginTop: 6,
    paddingHorizontal: 5,
  },
});
