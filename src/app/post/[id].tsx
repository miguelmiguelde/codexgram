import { SaveButton, ShareButton } from "@/feed/PostButtons";
import { enough, shownPart } from "@/feed/active-video";
import { postPadding } from "@/feed/home-layout";
import { PostPhoto } from "@/feed/PostPhoto";
import { showError } from "@/show-error";
import type { Post } from "@/feed/posts";
import { timeAgo, useNow } from "@/feed/time-ago";
import { CommentComposer, type ComposerHandle } from "@/feed/CommentComposer";
import { CommentMenu, CommentRow } from "@/feed/CommentRow";
import { type Comment, useComments } from "@/feed/Comments";
import { CommentThread, EarlierButton } from "@/feed/CommentThread";
import { useFeedSession } from "@/feed/FeedSession";
import { ProfilePager } from "@/feed/ProfilePager";
import { routeId } from "@/route-id";
import { FollowButton } from "@/feed/Follows";
import { useActionRow } from "@/feed/action-row";
import { LikeButton } from "@/feed/LikeButton";
import { Avatar } from "@/feed/ProfileRow";
import { openProfile } from "@/feed/open-profile";
import { useQuery } from "convex/react";
import { Image } from "expo-image";
import { router, useLocalSearchParams, type Href } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { api } from "../../../convex/_generated/api";

/** With `source`, an author's ID, the author's other posts are a swipe away. */
export default function PostDetail() {
  const params = useLocalSearchParams();
  const id = routeId(params.id);
  const source = routeId(params.source);
  const { me, tiles } = useFeedSession();
  if (!id || !source)
    return <PostPage id={id} section={params.section} fallback="/explore" />;
  const fallback =
    source === me?.id
      ? "/account"
      : ({ pathname: "/profile/[id]", params: { id: source } } as const);
  return (
    <ProfilePager
      authorId={source}
      id={id}
      renderPost={(postId, post, isSelected) => (
        <PostPage
          id={postId}
          // The member's own posts are usually loaded before the pager.
          initial={post ?? tiles.results.find((tile) => tile.id === postId)}
          fallback={fallback}
          isSelected={isSelected}
        />
      )}
    />
  );
}

function PostPage({
  id,
  section,
  initial,
  fallback,
  isSelected = true,
}: {
  /** Null when the link has no usable ID. */
  id: string | null;
  section?: string | string[];
  initial?: Post;
  /** Where Back leads when the post was opened from a link. */
  fallback: Href;
  /** False for one that's only a swipe away. */
  isSelected?: boolean;
}) {
  const { viewer } = useFeedSession();
  const live = useQuery(api.posts.get, id ? { id } : "skip");
  // The pager already has the post, so it can show before the query answers.
  const post = !id ? null : live === undefined ? initial : live;
  const [menu, setMenu] = useState<{ row: Comment; y: number }>();
  const { loading, threads, loadEarlier, add, edit, remove } = useComments(id);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const composer = useRef<ComposerHandle>(null);
  const start = useRef(0);
  const offset = useRef(0);
  const viewport = useRef(0);
  /** Where the photo or video is. */
  const media = useRef({ top: 0, height: 0 });
  const [isMediaShown, setMediaShown] = useState(section !== "comments");
  function lookAtMedia() {
    const view = { top: offset.current, height: viewport.current };
    if (view.height && media.current.height)
      setMediaShown(shownPart(media.current, view) >= enough);
  }
  function revealVideo() {
    if (!isSelected || isMediaShown || !scroll.current) return;
    // A partially visible play button can be tapped below the autoplay
    // threshold. Centre the video, or show its top if the keyboard is up.
    const { top, height } = media.current;
    const y = Math.max(0, top - Math.max(0, viewport.current - height) / 2);
    scroll.current.scrollTo({ y, animated: false });
    setMediaShown(true);
  }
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
              router.canGoBack() ? router.back() : router.replace(fallback)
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
            Post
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
                lookAtMedia();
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
                lookAtMedia();
              }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={styles.content}
            >
              <View style={styles.authorRow}>
                <Pressable
                  accessibilityRole="button"
                  testID="post-author"
                  style={styles.author}
                  onPress={() => openProfile(post.author)}
                >
                  <Avatar profile={post.author} size={46} />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={styles.name}>
                      {post.author.username}
                    </Text>
                    <Text style={styles.meta}>
                      {timeAgo(post.createdAt, now)}
                    </Text>
                  </View>
                </Pressable>
                {!post.author.own && (
                  <FollowButton pill profile={post.author} />
                )}
              </View>
              <View
                testID="post-media"
                onLayout={({ nativeEvent: { layout } }) => {
                  media.current = { top: layout.y, height: layout.height };
                  lookAtMedia();
                }}
              >
                <PostPhoto
                  post={post}
                  isActive={isSelected && isMediaShown}
                  onActivate={revealVideo}
                />
              </View>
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
                    {post.comments}
                  </Text>
                </View>
                {!threads.length && !loading && !loadEarlier && (
                  <Text style={styles.meta}>No comments yet.</Text>
                )}
                {loadEarlier && (
                  <EarlierButton
                    testID="earlier-comments"
                    label="View earlier comments"
                    onPress={loadEarlier}
                  />
                )}
                {threads.map((thread) => (
                  <CommentThread
                    key={thread.id}
                    thread={thread}
                    renderRow={(row) => (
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
                    )}
                  />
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
  const { gap, label, text } = useActionRow((window) => ({
    width: window - 34,
    // Four icons, and the gap before each count.
    fixed: 27 + 3 * 26 + 2 * 8,
    gap: 26,
    smallestGap: 14,
    fontSize: 17,
    counts: [post.likes, comments],
  }));
  return (
    <View style={[styles.actions, { gap }]}>
      <LikeButton post={post} count={{ label, text }} />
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
        <Text {...text} style={[styles.actionCount, text.style]}>
          {label(comments)}
        </Text>
      </Pressable>
      <ShareButton detail post={post} size={26} />
      <SaveButton detail post={post} size={26} />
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
  content: { paddingHorizontal: postPadding, paddingBottom: 24 },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingHorizontal: 7,
  },
  author: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    minHeight: 68,
  },
  name: { fontSize: 18, fontWeight: "700", color: "#15141e" },
  meta: { fontSize: 15, color: "#606475", marginTop: 2 },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 7,
    height: 50,
  },
  commentAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 44,
    flexShrink: 1,
  },
  actionCount: {
    fontWeight: "700",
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
