import type { Tile } from "@/account/gallery";
import { PostPhoto } from "@/feed/PostPhoto";
import { previews } from "@/explore/discovery";
import { CommentComposer, type ComposerHandle } from "@/feed/CommentComposer";
import { CommentMenu, CommentRow } from "@/feed/CommentRow";
import { type Comment, useComments, viewerId } from "@/feed/Comments";
import { useFeedSession } from "@/feed/FeedSession";
import { LikeButton } from "@/feed/LikeButton";
import { usePostLike } from "@/feed/Likes";
import { Avatar } from "@/feed/ProfileRow";
import { ProfileSheet } from "@/feed/ProfileSheet";
import type { Profile } from "@/feed/profiles";
import { useUser } from "@clerk/expo";
import { Image } from "expo-image";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useEffect, useRef, useState } from "react";
import {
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
import { SafeAreaView } from "react-native-safe-area-context";

export default function PostDetail() {
  const { id, section, source } = useLocalSearchParams<{
    source?: string;
    id: string;
    section?: string;
  }>();
  if (source === "profile") return <ProfilePager selectedId={id} />;
  return <PostPage id={id} section={section} />;
}

function ProfilePager({ selectedId }: { selectedId: string }) {
  const { tiles } = useFeedSession().account;
  const { width } = useWindowDimensions();
  const focused = useIsFocused();
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      tiles.findIndex((tile) => tile.id === selectedId),
    ),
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
      renderItem={({ item }) => (
        <View style={{ width }}>
          <PostPage id={item.id} tile={item} />
        </View>
      )}
    />
  );
}

function PostPage({
  id,
  section,
  tile,
}: {
  id: string;
  section?: string;
  tile?: Tile;
}) {
  const { user } = useUser();
  const viewer = {
    id: viewerId,
    username: user?.username || user?.firstName || "You",
    avatar:
      user?.imageUrl || require("../../../assets/images/home/profile.png"),
  };
  const { posts, account } = useFeedSession();
  const local = posts.find((item) => item.id === id);
  const post = tile
    ? {
        ...tile,
        author: {
          id: "account",
          username: account.profile.username,
          displayName: account.profile.name,
          bio: account.profile.bio,
          avatar:
            account.profile.avatar ??
            require("../../../assets/images/account/avatar.png"),
        },
      }
    : (previews.find((item) => item.id === id) ??
      (local && { ...local, author: viewer }));
  const [menu, setMenu] = useState<{ row: Comment; y: number }>();
  const [profile, setProfile] = useState<Profile | null>(null);
  const { rows, count, add, edit, remove } = useComments(id);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const composer = useRef<ComposerHandle>(null);
  const start = useRef(0);
  const offset = useRef(0);
  const viewport = useRef(0);
  const positions = useRef(new Map<string, number>());
  const jump = useRef(section === "comments");
  const reveal = useRef<string | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  function showComments(animated = true) {
    scroll.current?.scrollTo({ y: start.current, animated });
  }
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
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
                : router.replace(tile ? "/account" : "/explore")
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
                onPress={() => setProfile(post.author)}
              >
                <Avatar profile={post.author} size={46} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{post.author.username}</Text>
                  {local && <Text style={styles.meta}>{local.time}</Text>}
                </View>
              </Pressable>
              <PostPhoto post={post} />
              <PostActions post={post} onComments={() => showComments()} />
              <Text style={styles.caption}>
                <Text style={{ fontWeight: "700" }}>
                  {post.author.username}{" "}
                </Text>
                {post.caption}
                {id === "mountains" ? " 🏔️" : ""}
              </Text>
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
                {!count && <Text style={styles.meta}>No comments yet.</Text>}
                {rows.map((row) => (
                  <View
                    key={row.id}
                    onLayout={({ nativeEvent }) => {
                      positions.current.set(row.id, nativeEvent.layout.y);
                      if (reveal.current === row.id) {
                        reveal.current = null;
                        scroll.current?.scrollTo({
                          y: start.current + nativeEvent.layout.y - 55,
                        });
                      }
                    }}
                  >
                    <CommentRow
                      row={row}
                      now={now}
                      viewer={viewer}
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
              onSend={(text, mode) => {
                if (mode?.type === "edit") edit(mode.row.id, text);
                else reveal.current = add(text, mode?.row);
              }}
            />
          </>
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
              remove(menu.row.id);
            }}
          />
        )}
        {profile && (
          <ProfileSheet profile={profile} onClose={() => setProfile(null)} />
        )}
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

function PostActions({
  post,
  onComments,
}: {
  post: { id: string; likes: number };
  onComments: () => void;
}) {
  const { likes } = usePostLike(post);
  return (
    <View style={styles.actions}>
      <LikeButton post={post} />
      <Pressable
        testID="detail-comments"
        accessibilityLabel="Comments"
        accessibilityRole="button"
        hitSlop={8}
        onPress={onComments}
      >
        <Image
          source={require("../../../assets/images/home/comment.png")}
          style={{ width: 26, height: 24 }}
        />
      </Pressable>
      <Text style={styles.likes}>
        {likes} {likes === 1 ? "like" : "likes"}
      </Text>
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
    gap: 16,
    paddingHorizontal: 7,
    height: 50,
  },
  likes: {
    paddingLeft: 15,
    borderLeftWidth: 1,
    borderColor: "#cccfd9",
    fontWeight: "700",
    fontSize: 17,
    color: "#15141e",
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
