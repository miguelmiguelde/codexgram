import { PostPhoto } from "@/feed/PostPhoto";
import { showError } from "@/errors";
import type { Post } from "@/feed/posts";
import { timeAgo, useNow } from "@/feed/time-ago";
import { CommentComposer, type ComposerHandle } from "@/feed/CommentComposer";
import { CommentMenu, CommentRow } from "@/feed/CommentRow";
import { type Comment, useComments } from "@/feed/Comments";
import { useFeedSession } from "@/feed/FeedSession";
import { LikeButton } from "@/feed/LikeButton";
import { Avatar } from "@/feed/ProfileRow";
import { openProfile } from "@/feed/open-profile";
import { useQuery } from "convex/react";
import { Image } from "expo-image";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  useWindowDimensions,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { api } from "../../../convex/_generated/api";

export default function PostDetail() {
  const { id, section, source } = useLocalSearchParams<{
    source?: string;
    id: string;
    section?: string;
  }>();
  const tiles = useFeedSession().tiles.results;
  // A stale profile link must not fall back to a different tile.
  if (source === "profile" && tiles.some((tile) => tile.id === id))
    return <ProfilePager selectedId={id} />;
  return <PostPage id={id} section={section} />;
}

function ProfilePager({ selectedId }: { selectedId: string }) {
  const { results: tiles, status, loadMore } = useFeedSession().tiles;
  const { width } = useWindowDimensions();
  const focused = useIsFocused();
  const [index, setIndex] = useState(() =>
    tiles.findIndex((tile) => tile.id === selectedId),
  );

  return (
    <FlatList
      key={width}
      testID="profile-pager"
      data={tiles}
      horizontal
      pagingEnabled
      directionalLockEnabled
      bounces={false}
      showsHorizontalScrollIndicator={false}
      scrollEnabled={focused}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      initialScrollIndex={index}
      initialNumToRender={1}
      windowSize={3}
      getItemLayout={(_, i) => ({ length: width, offset: i * width, index: i })}
      keyExtractor={(tile) => tile.id}
      onMomentumScrollEnd={({ nativeEvent }) =>
        setIndex(Math.round(nativeEvent.contentOffset.x / width))
      }
      onEndReached={() => {
        if (status === "CanLoadMore") loadMore(30);
      }}
      renderItem={({ item }) => (
        <View style={{ width }}>
          <PostPage id={item.id} initial={item} />
        </View>
      )}
    />
  );
}

function PostPage({
  id,
  section,
  initial,
}: {
  id: string;
  section?: string;
  initial?: Post;
}) {
  const { viewer } = useFeedSession();
  const live = useQuery(api.posts.get, { id });
  // The pager already has the post, so it can show before the query answers.
  const post = live === undefined ? initial : live;
  const [menu, setMenu] = useState<{ row: Comment; y: number }>();
  const { loading, rows, count, add, edit, remove } = useComments(id);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const composer = useRef<ComposerHandle>(null);
  const start = useRef(0);
  const offset = useRef(0);
  const viewport = useRef(0);
  const positions = useRef(new Map<string, number>());
  const jump = useRef(section === "comments");
  const reveal = useRef<string | null>(null);
  const now = useNow();
  const insets = useSafeAreaInsets();
  function showComments(animated = true) {
    scroll.current?.scrollTo({ y: start.current, animated });
  }
  function showRow(y: number) {
    scroll.current?.scrollTo({ y: start.current + y - 55 });
  }
  return (
    <KeyboardAvoidingView
      behavior="padding"
      // Android keeps the safe area's bottom inset while the keyboard is open.
      keyboardVerticalOffset={Platform.OS === "android" ? -insets.bottom : 0}
      style={styles.page}
    >
      <SafeAreaView style={styles.page}>
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            testID="close-post"
            hitSlop={10}
            onPress={() =>
              router.canGoBack()
                ? router.back()
                : router.replace(initial ? "/account" : "/explore")
            }
          >
            <SymbolView
              name={{
                ios: "chevron.left",
                android: "arrow_back_ios_new",
                web: "arrow_back_ios_new",
              }}
              size={24}
              tintColor="#15141e"
              weight="medium"
            />
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>
            Post Details
          </Text>
          <View style={{ width: 30, height: 30, overflow: "hidden" }}>
            <Image
              source={require("../../../assets/images/home/brand.png")}
              style={{ width: 164, height: 30 }}
            />
          </View>
        </View>
        {post ? (
          <>
            <ScrollView
              style={{ flex: 1 }}
              ref={scroll}
              onScroll={(event) => {
                offset.current = event.nativeEvent.contentOffset.y;
              }}
              onLayout={({ nativeEvent: { layout } }) => {
                // Keep the active thread in view when the composer or keyboard grows.
                if (
                  layout.height < viewport.current &&
                  composer.current?.focused()
                ) {
                  const target = composer.current?.target();
                  const rowY = target
                    ? positions.current.get(target)
                    : undefined;
                  const y =
                    rowY === undefined ? start.current : start.current + rowY;
                  if (y + 108 > offset.current + layout.height) {
                    requestAnimationFrame(() =>
                      scroll.current?.scrollTo({
                        y: Math.max(start.current, y - 48),
                      }),
                    );
                  }
                }
                viewport.current = layout.height;
              }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={styles.content}
            >
              <Pressable
                accessibilityRole="button"
                testID="post-author"
                style={styles.author}
                onPress={() => openProfile(post.author)}
              >
                <Avatar profile={post.author} size={46} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{post.author.username}</Text>
                  <Text style={styles.meta}>{timeAgo(post.createdAt, now)}</Text>
                </View>
              </Pressable>
              <PostPhoto post={post} />
              <PostActions post={post} onComments={() => showComments()} />
              {!!post.caption && (
                <Text style={styles.caption}>
                  <Text
                    style={{ fontWeight: "700" }}
                    onPress={() => openProfile(post.author)}
                  >
                    {post.author.username}{" "}
                  </Text>
                  {post.caption}
                </Text>
              )}
              <View
                onLayout={({ nativeEvent }) => {
                  start.current = nativeEvent.layout.y;
                  if (jump.current) {
                    jump.current = false;
                    requestAnimationFrame(() => showComments(false));
                  }
                }}
                style={styles.thread}
              >
                <View style={styles.heading}>
                  <Text accessibilityRole="header" style={styles.title}>
                    Comments
                  </Text>
                  <Text testID="comment-count" style={styles.count}>
                    {count}
                  </Text>
                </View>
                {!count && !loading && (
                  <Text style={styles.meta}>No comments yet.</Text>
                )}
                {rows.map((row) => (
                  <View
                    key={row.id}
                    onLayout={({ nativeEvent }) => {
                      positions.current.set(row.id, nativeEvent.layout.y);
                      if (reveal.current === row.id) {
                        reveal.current = null;
                        showRow(nativeEvent.layout.y);
                      }
                    }}
                  >
                    <CommentRow
                      row={row}
                      now={now}
                      onReply={() =>
                        composer.current?.start({ type: "reply", row })
                      }
                      onOptions={(y) => setMenu({ row, y })}
                    />
                  </View>
                ))}
              </View>
            </ScrollView>
            <CommentComposer
              viewer={viewer}
              ref={composer}
              onSend={async (text, mode) => {
                if (mode?.type === "edit") {
                  await edit(mode.row, text);
                  return;
                }
                const added = await add(post, text, mode?.row);
                // The new row may have been laid out before this resolved.
                const y = positions.current.get(added);
                if (y === undefined) reveal.current = added;
                else showRow(y);
              }}
            />
          </>
        ) : post === undefined ? (
          <ActivityIndicator color="#4935ff" style={{ flex: 1 }} />
        ) : (
          <Text style={styles.content}>This post is unavailable.</Text>
        )}
        {menu && (
          <CommentMenu
            row={menu.row}
            y={menu.y}
            dismiss={() => setMenu(undefined)}
            onEdit={() =>
              composer.current?.start({ type: "edit", row: menu.row })
            }
            onDelete={() => {
              composer.current?.cancelIfTarget(menu.row.id);
              remove(menu.row).catch((error) =>
                showError("Couldn’t delete your comment", error),
              );
            }}
          />
        )}
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

function PostActions({
  post,
  onComments,
}: {
  post: Post;
  onComments: () => void;
}) {
  const { comments } = post;
  return (
    <View style={styles.actions}>
      <LikeButton post={post} />
      <Pressable
        testID="detail-comments"
        accessibilityLabel="Comments"
        accessibilityRole="button"
        accessibilityValue={{
          text: `${comments} ${comments === 1 ? "comment" : "comments"}`,
        }}
        hitSlop={8}
        onPress={onComments}
        style={styles.commentAction}
      >
        <Image
          source={require("../../../assets/images/home/comment.png")}
          style={{ width: 26, height: 24 }}
        />
        <Text style={styles.actionCount}>{comments}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "white" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    height: 54,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#dedfe5",
  },
  title: { fontSize: 21, fontWeight: "700", color: "#15141e" },
  content: { paddingHorizontal: 10, paddingBottom: 24 },
  author: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingHorizontal: 7,
    minHeight: 68,
  },
  name: { fontSize: 18, fontWeight: "700", color: "#15141e" },
  meta: { fontSize: 15, color: "#606475", marginTop: 2 },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 26,
    paddingHorizontal: 7,
    height: 50,
  },
  commentAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 44,
  },
  actionCount: {
    fontWeight: "700",
    fontSize: 17,
    color: "#15141e",
    fontVariant: ["tabular-nums"],
  },
  caption: {
    fontSize: 16,
    lineHeight: 22,
    color: "#15141e",
    marginHorizontal: 7,
    marginBottom: 17,
  },
  thread: {
    marginHorizontal: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#d2d5e0",
  },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 17,
    paddingBottom: 5,
  },
  count: { color: "#686d80", fontSize: 18, fontWeight: "600" },
});
