import { Avatar } from "@/feed/ProfileRow";
import { timeAgo } from "@/feed/time-ago";
import { usePaginatedQuery } from "convex/react";
import { Image } from "expo-image";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useServerNow } from "./server-time";

/** Who has seen one of the member's own stories, and who of them likes it. */
export function StoryViewers({
  id,
  onClose,
}: {
  id: Id<"stories">;
  onClose: () => void;
}) {
  const { bottom } = useSafeAreaInsets();
  const now = useServerNow();
  const { results, status, loadMore } = usePaginatedQuery(
    api.stories.viewers,
    { id },
    { initialNumItems: 30 },
  );
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View
        style={styles.overlay}
        accessibilityViewIsModal
        onAccessibilityEscape={onClose}
      >
        <Pressable
          testID="viewers-outside"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
        />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>
              Seen by
            </Text>
            <Pressable
              testID="viewers-close"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onClose}
            >
              <Text style={styles.link}>Close</Text>
            </Pressable>
          </View>
          <FlatList
            testID="story-viewer-list"
            data={results}
            keyExtractor={({ profile }) => profile.id}
            onEndReached={() => {
              if (status === "CanLoadMore") loadMore(30);
            }}
            contentContainerStyle={{
              paddingHorizontal: 20,
              paddingBottom: bottom + 16,
            }}
            renderItem={({ item: { profile, viewedAt, liked } }) => (
              <View
                testID={`story-viewer-${profile.id}`}
                style={styles.row}
                accessible
                accessibilityLabel={`${profile.username}, ${timeAgo(viewedAt, now)}${liked ? ", liked your story" : ""}`}
              >
                <Avatar profile={profile} size={44} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.username}>{profile.username}</Text>
                  <Text style={styles.detail}>{timeAgo(viewedAt, now)}</Text>
                </View>
                {liked && (
                  <Image
                    testID={`story-liked-${profile.id}`}
                    source={require("../../assets/images/explore/heart-filled.svg")}
                    style={{ width: 22, height: 22 }}
                  />
                )}
              </View>
            )}
            ListEmptyComponent={
              status === "Exhausted" ? (
                <Text style={styles.empty}>Nobody has seen this yet.</Text>
              ) : undefined
            }
            ListFooterComponent={
              status === "Exhausted" ? undefined : (
                <ActivityIndicator color="#4935ff" style={{ margin: 24 }} />
              )
            }
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0005" },
  // Like the share sheet.
  sheet: {
    backgroundColor: "white",
    height: "62%",
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 20,
    paddingBottom: 12,
  },
  title: { fontSize: 22, fontWeight: "700", flex: 1, color: "#15141e" },
  link: { color: "#5149ee", fontWeight: "600", fontSize: 16 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 62,
    paddingVertical: 6,
  },
  username: { fontWeight: "700", color: "#15141e", fontSize: 17 },
  detail: { color: "#606475", fontSize: 14, marginTop: 2 },
  empty: {
    fontSize: 16,
    lineHeight: 22,
    color: "#606475",
    textAlign: "center",
    margin: 24,
  },
});
