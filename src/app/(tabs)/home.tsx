import { Alert } from "@/alert";
import { showError } from "@/show-error";
import { Suggestions } from "@/explore/Suggestions";
import { useFeedSession } from "@/feed/FeedSession";
import { useMutation } from "convex/react";
import { SafeAreaView } from "react-native-screens/experimental";
import { router } from "expo-router";
import { Image } from "expo-image";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
} from "react";
import {
  ActivityIndicator,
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
import { homeLayout, widestColumn } from "@/feed/home-layout";
import { KeepPlace } from "@/feed/keep-place";
import { useActiveVideo } from "@/feed/use-active-video";
import type { Post } from "@/feed/posts";
import { ProfileRow } from "@/feed/ProfileRow";
import { openProfile } from "@/feed/open-profile";
import { useNow } from "@/feed/time-ago";
import { UploadRow } from "@/feed/UploadRow";
import { useStories } from "@/stories/Stories";
import { useClockWatch } from "@/stories/use-clock-watch";
import { StoryUploadRow } from "@/stories/StoryUploadRow";
import { api } from "../../../convex/_generated/api";

const PlaceContext = createContext<KeepPlace | null>(null);

/** A row of the list, which tells where it is. */
function Row({
  item,
  onLayout,
  ...props
}: ComponentProps<typeof View> & { item: Post }) {
  const place = useContext(PlaceContext);
  const { id } = item;
  useEffect(() => () => place?.removed(id), [place, id]);
  return (
    <View
      {...props}
      onLayout={(event) => {
        place?.moved(id, event.nativeEvent.layout);
        onLayout?.(event);
      }}
    />
  );
}

export default function Home() {
  const { width } = useWindowDimensions();
  const layout = homeLayout(width);
  // What's left between the header and the tab bar. Nothing is guessed: posts
  // are only drawn once it's known.
  const [viewport, setViewport] = useState<number>();
  const { top } = useSafeAreaInsets();
  const s = layout.scale;

  const [sheet, setSheet] = useState<Sheet | null>(null);
  const {
    following,
    loadFollowing,
    feed,
    uploads,
    retry,
    discard,
    homePosts: posts,
    loadMorePosts,
    hidePost,
    createPost,
  } = useFeedSession();
  const stories = useStories();
  useClockWatch(stories.canEnd);
  const [place] = useState(() => new KeepPlace());
  useEffect(() => () => place.touched(), [place]);
  const card = useMemo(
    () => viewport !== undefined && { ...homeLayout(width), viewport },
    [viewport, width],
  );
  const { active, choose } = useActiveVideo(posts, place);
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
            paddingLeft: layout.side + 18 * s,
            paddingRight: layout.side + 6 * s,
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
          onPress={() => createPost(() => place.toTop())}
        >
          <Image
            source={require("../../../assets/images/home/create.png")}
            style={{ width: 26 * s, height: 26 * s }}
          />
        </Pressable>
      </View>
      <View
        testID="feed-viewport"
        style={{ flex: 1 }}
        onLayout={({ nativeEvent: { layout: size } }) => {
          // Nothing fits in a screen that's hidden, so that's no size to use.
          if (size.height <= 0) return;
          setViewport(size.height);
          place.resized(size);
        }}
      >
        {card && (
          <PlaceContext value={place}>
            <FlatList
              ref={(list) => place.attach(list)}
              CellRendererComponent={Row}
              scrollEventThrottle={16}
              onScroll={({ nativeEvent }) =>
                place.scrolled(
                  nativeEvent.contentOffset.y,
                  nativeEvent.layoutMeasurement,
                )
              }
              onScrollBeginDrag={() => place.touched()}
              data={posts}
              contentContainerStyle={styles.column}
              // Posts that arrive above don't move the ones in view.
              maintainVisibleContentPosition={{
                minIndexForVisible: 0,
                autoscrollToTopThreshold: 100,
              }}
              ListHeaderComponent={
                <>
                  <ProfileRow
                    profiles={following}
                    stories={stories}
                    onSelect={openProfile}
                    onEndReached={loadFollowing}
                  />
                  {stories.uploads.map((batch) => (
                    <StoryUploadRow
                      key={`story-${batch.key}`}
                      batch={batch}
                      onRetry={() => stories.retry(batch.key)}
                      onDiscard={(item) => stories.discard(batch.key, item)}
                    />
                  ))}
                  {uploads.map((upload) => (
                    <UploadRow
                      key={upload.key}
                      upload={upload}
                      onRetry={() => retry(upload.key)}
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
                  layout={card}
                  isActive={item.id === active}
                  onVideoLayout={(bounds) =>
                    place.measuredVideo(item.id, bounds)
                  }
                  onActivate={() => choose(item.id)}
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
              onEndReached={loadMorePosts}
              ListEmptyComponent={
                feed.status !== "Exhausted" ? (
                  <ActivityIndicator color="#4935ff" style={{ margin: 30 }} />
                ) : feed.results.length ? (
                  <Text style={styles.empty}>No posts to show.</Text>
                ) : (
                  <>
                    <Text style={styles.empty}>
                      Your feed is empty. Share your first photo or video, or
                      follow someone to see theirs.
                    </Text>
                    <View style={{ marginHorizontal: 8 }}>
                      <Suggestions onSelect={openProfile} />
                    </View>
                  </>
                )
              }
            />
          </PlaceContext>
        )}
      </View>
      {sheet && <FeedSheet sheet={sheet} onClose={() => setSheet(null)} />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "white" },
  // Not space at the sides: when the phone is folded, that would be too much
  // until the next render, and squeeze the photos in between.
  column: { width: "100%", maxWidth: widestColumn, alignSelf: "center" },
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
