import { showError } from "@/show-error";
import { Suggestions } from "@/explore/Suggestions";
import { useFeedSession } from "@/feed/FeedSession";
import { useMutation } from "convex/react";
import { SafeAreaView } from "react-native-screens/experimental";
import { router } from "expo-router";
import { Image } from "expo-image";

import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PostCard } from "@/feed/PostCard";
import { FeedSheet, type Sheet } from "@/feed/FeedSheet";
import type { Post } from "@/feed/posts";
import { ProfileRow } from "@/feed/ProfileRow";
import { openProfile } from "@/feed/open-profile";
import { useNow } from "@/feed/time-ago";
import { UploadRow } from "@/feed/UploadRow";
import { api } from "../../../convex/_generated/api";

export default function Home() {
  const { width } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const s = Math.min(width, 600) / 426;

  const [sheet, setSheet] = useState<Sheet | null>(null);
  const {
    following,
    loadFollowing,
    feed,
    uploads,
    retry,
    discard,
    homePosts: posts,
    hidePost,
    createPost,
  } = useFeedSession();
  const list = useRef<FlatList<Post>>(null);
  const now = useNow();
  const removePost = useMutation(api.posts.remove);

  function showOptions({ id, author }: Post) {
    if (author.own)
      Alert.alert("Delete this post?", "This can’t be undone.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () =>
            removePost({ id }).catch((error) =>
              showError("Couldn’t delete your post", error),
            ),
        },
      ]);
    else
      Alert.alert(
        author.username,
        "Remove this post from your feed for this session?",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Hide post", onPress: () => hidePost(id) },
        ],
      );
  }

  return (
    <SafeAreaView edges={{ bottom: true }} style={styles.page}>
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(top - 15, 47 * s),
            paddingLeft: 18 * s,
            paddingRight: 6 * s,
            minHeight: Math.max(top + 31, 103 * s),
          },
        ]}
      >
        <Image
          accessible
          accessibilityLabel="Codexgram"
          source={require("../../../assets/images/home/brand.png")}
          style={{
            width: 191 * s,
            height: 35 * s,
            marginBottom: 10 * s,
            marginRight: "auto",
          }}
        />
        <Pressable
          style={[styles.button, { width: 52 * s, marginBottom: 10 * s }]}
          accessibilityLabel="Activity"
          accessibilityRole="button"
          onPress={() => setSheet({ type: "activity" })}
        >
          <Image
            source={require("../../../assets/images/home/activity.png")}
            style={{ width: 28 * s, height: 26 * s }}
          />
        </Pressable>
        <Pressable
          style={[styles.button, { width: 52 * s, marginBottom: 10 * s }]}
          accessibilityLabel="Create post"
          testID="create-post"
          accessibilityRole="button"
          onPress={() =>
            createPost(() => list.current?.scrollToOffset({ offset: 0 }))
          }
        >
          <Image
            source={require("../../../assets/images/home/create.png")}
            style={{ width: 26 * s, height: 26 * s }}
          />
        </Pressable>
      </View>
      <FlatList
        ref={list}
        data={posts}
        ListHeaderComponent={
          <>
            <ProfileRow
              profiles={following}
              onSelect={openProfile}
              onEndReached={loadFollowing}
            />
            {uploads.map((upload) => (
              <UploadRow
                key={upload.key}
                upload={upload}
                onRetry={() => retry(upload)}
                onDiscard={() => discard(upload.key)}
              />
            ))}
          </>
        }
        keyExtractor={(post) => post.id}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }) => (
          <PostCard
            post={item}
            now={now}
            scale={s}
            onProfile={() => openProfile(item.author)}
            onComments={() =>
              router.push({
                pathname: "/post/[id]",
                params: { id: item.id, section: "comments" },
              })
            }
            onMore={() => showOptions(item)}
          />
        )}
        onEndReached={() => {
          if (feed.status === "CanLoadMore") feed.loadMore(10);
        }}
        ListEmptyComponent={
          feed.status === "LoadingFirstPage" ? (
            <ActivityIndicator color="#4935ff" style={{ margin: 30 }} />
          ) : feed.results.length ? (
            <Text style={styles.empty}>No posts to show.</Text>
          ) : (
            <>
              <Text style={styles.empty}>
                Your feed is empty. Share your first photo or follow someone to
                see theirs.
              </Text>
              <View style={{ marginHorizontal: 8 }}>
                <Suggestions onSelect={openProfile} />
              </View>
            </>
          )
        }
      />
      {sheet && <FeedSheet sheet={sheet} onClose={() => setSheet(null)} />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: "white",
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
  },
  empty: {
    textAlign: "center",
    margin: 30,
    fontSize: 16,
    lineHeight: 22,
    color: "#606475",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#dedfe5",
  },
  button: {
    minWidth: 44,
    height: 41,
    alignItems: "center",
    justifyContent: "center",
  },
});
