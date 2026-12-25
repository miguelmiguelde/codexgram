import { useFeedSession } from "@/feed/FeedSession";
import { SafeAreaView } from "react-native-screens/experimental";
import { router } from "expo-router";
import { Image } from "expo-image";

import { useRef, useState } from "react";
import {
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
import { ProfileSheet } from "@/feed/ProfileSheet";
import type { Profile } from "@/feed/profiles";

export default function Home() {
  const { width } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const s = Math.min(width, 600) / 426;

  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const { profiles: following, posts, setPosts, createPost } = useFeedSession();
  const list = useRef<FlatList<Post>>(null);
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
          <ProfileRow profiles={following} onSelect={setProfile} />
        }
        keyExtractor={(post) => post.id}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }) => (
          <PostCard
            post={item}
            scale={s}
            onComments={() =>
              router.push({
                pathname: "/post/[id]",
                params: { id: item.id, section: "comments" },
              })
            }
            onMore={() =>
              Alert.alert(
                item.author,
                "Remove this post from your feed for this session?",
                [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Hide post",
                    onPress: () =>
                      setPosts((current) =>
                        current.filter((p) => p.id !== item.id),
                      ),
                  },
                ],
              )
            }
          />
        )}
        ListEmptyComponent={
          <Text style={{ textAlign: "center", margin: 30 }}>
            No posts to show.
          </Text>
        }
      />
      {profile && (
        <ProfileSheet profile={profile} onClose={() => setProfile(null)} />
      )}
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
