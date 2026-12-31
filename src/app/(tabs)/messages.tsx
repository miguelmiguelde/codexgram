import { blue } from "@/chat/colors";
import { openChat } from "@/chat/open-chat";
import { daysBetween, inboxTime } from "@/chat/time";
import { Avatar } from "@/feed/ProfileRow";
import { UnsentShares } from "@/share/UnsentShares";
import { useLoadOnDemand } from "@/use-load-until";
import { useNow } from "@/feed/time-ago";
import { usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../../convex/_generated/api";

type Conversation = FunctionReturnType<typeof api.messages.inbox>["page"][number];

const filters = ["All", "Unread", "Groups"] as const;
const empty = {
  All: "No conversations yet. Tap the pencil to start one.",
  Unread: "You’re all caught up.",
  Groups: "Group chats aren’t available yet.",
};

export default function Messages() {
  const [filter, setFilter] = useState<(typeof filters)[number]>("All");
  const { width } = useWindowDimensions();
  // Sizes follow the 402-point design canvas.
  const s = Math.min(width, 600) / 402;
  const now = useNow();
  const inbox = usePaginatedQuery(
    api.messages.inbox,
    filter === "Groups" ? "skip" : { unreadOnly: filter === "Unread" },
    { initialNumItems: 20 },
  );
  const rows = filter === "Groups" ? [] : inbox.results;
  // Unread chats can be far apart, so a page may hold few of them or none.
  const loadMore = useLoadOnDemand(inbox, rows.length, {
    atLeast: 10,
    count: 20,
    of: filter,
  });
  const complete = filter === "Groups" || inbox.status === "Exhausted";

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.page}>
      <View
        style={[
          styles.header,
          {
            height: 68 * s,
            marginTop: 7 * s,
            paddingLeft: 20 * s,
            paddingRight: 16 * s,
          },
        ]}
      >
        <Text
          accessibilityRole="header"
          style={[styles.title, { fontSize: 34.5 * s, letterSpacing: -0.8 * s }]}
        >
          Messages
        </Text>
        <Pressable
          testID="new-message"
          accessibilityRole="button"
          accessibilityLabel="New message"
          hitSlop={4}
          style={[styles.compose, { marginBottom: 6 * s }]}
          onPress={() => router.navigate("/new-message")}
        >
          <SymbolView
            name={{
              ios: "square.and.pencil",
              android: "edit_square",
              web: "edit_square",
            }}
            size={32 * s}
            weight="medium"
            tintColor={blue}
          />
        </Pressable>
      </View>
      <View
        style={{
          flexDirection: "row",
          gap: 8.5 * s,
          paddingHorizontal: 18 * s,
          paddingTop: 9 * s,
          paddingBottom: 20 * s,
        }}
      >
        {filters.map((name) => (
          <Pressable
            key={name}
            testID={`filter-${name.toLowerCase()}`}
            accessibilityRole="button"
            accessibilityState={{ selected: filter === name }}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => setFilter(name)}
            style={[
              styles.filter,
              {
                height: 38 * s,
                borderRadius: 19 * s,
                paddingHorizontal: (name === "All" ? 28.5 : 23) * s,
              },
              filter === name && { backgroundColor: blue },
            ]}
          >
            <Text
              style={[
                styles.filterLabel,
                { fontSize: 13.6 * s },
                filter === name && { color: "white" },
              ]}
            >
              {name}
            </Text>
          </Pressable>
        ))}
      </View>
      <FlatList
        data={rows}
        testID="inbox"
        onEndReached={loadMore}
        keyExtractor={(row) => row.person.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          gap: 11.5 * s,
          paddingHorizontal: 18 * s,
          paddingBottom: 100,
        }}
        renderItem={({ item }) => <Row row={item} now={now} scale={s} />}
        ListHeaderComponent={
          filter === "Groups" ? undefined : <UnsentShares scale={s} />
        }
        ListEmptyComponent={
          complete ? (
            <Text style={styles.empty}>{empty[filter]}</Text>
          ) : (
            <ActivityIndicator color={blue} />
          )
        }
        ListFooterComponent={
          rows.length > 0 && !complete ? (
            <ActivityIndicator color={blue} />
          ) : filter === "All" && complete ? (
            <View
              style={[
                styles.card,
                { height: 66 * s, paddingLeft: 27 * s, gap: 19 * s },
              ]}
            >
              <SymbolView
                name={{ ios: "info.circle", android: "info", web: "info" }}
                size={30 * s}
                tintColor={muted}
              />
              <Text
                style={{
                  flex: 1,
                  color: muted,
                  fontSize: 14 * s,
                  lineHeight: 19.5 * s,
                }}
              >
                You can message people once you{"\n"}both follow each other.
              </Text>
            </View>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

function Row({
  row,
  now,
  scale: s,
}: {
  row: Conversation;
  now: number;
  scale: number;
}) {
  const { person, text, photo, photoCount, outgoing, createdAt, unread, online } =
    row;
  const time = inboxTime(createdAt, now);
  const today = daysBetween(createdAt, now) <= 0;
  const photos = photoCount > 1 ? `${photoCount} photos` : "Photo";
  const preview =
    (outgoing ? "You: " : "") + (photo ? `📷 ${text || photos}` : text);
  return (
    <Pressable
      testID={`conversation-${person.id}`}
      accessibilityRole="button"
      accessibilityLabel={[
        person.username,
        online && "online",
        unread > 0 && `${unread} unread`,
        preview,
        time,
      ]
        .filter(Boolean)
        .join(", ")}
      onPress={() => openChat(person)}
      style={({ pressed }) => [
        styles.card,
        { height: 82 * s, paddingLeft: 9 * s, paddingRight: 15 * s },
        pressed && { opacity: 0.65 },
      ]}
    >
      <View>
        <Avatar profile={person} size={63 * s} />
        {online && (
          <View
            style={[
              styles.online,
              { width: 17 * s, height: 17 * s, borderRadius: 9 * s },
            ]}
          />
        )}
      </View>
      <View style={{ flex: 1, marginLeft: 19 * s, marginTop: 3 * s }}>
        <View style={styles.line}>
          <Text
            numberOfLines={1}
            style={[styles.name, { fontSize: 17.2 * s, lineHeight: 24 * s }]}
          >
            {person.username}
          </Text>
          <Text
            style={{
              color: muted,
              fontSize: 13 * s,
              marginRight: (today ? 3 : 16) * s,
              marginBottom: 3 * s,
            }}
          >
            {time}
          </Text>
        </View>
        <View style={styles.line}>
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              marginRight: unread ? 0 : 16 * s,
              color: muted,
              fontSize: 13.9 * s,
              lineHeight: 25 * s,
            }}
          >
            {preview}
          </Text>
          {unread > 0 && (
            <View
              style={{
                width: 11 * s,
                height: 11 * s,
                borderRadius: 6 * s,
                backgroundColor: blue,
                marginLeft: 8 * s,
                marginRight: 13 * s,
              }}
            />
          )}
        </View>
      </View>
      <SymbolView
        name={{
          ios: "chevron.right",
          android: "chevron_right",
          web: "chevron_right",
        }}
        size={chevron * s}
        weight="medium"
        tintColor={muted}
        // Older rows centre it beside the date; today's tuck it below the time.
        style={{
          position: "absolute",
          right: (18.5 - chevron / 2) * s,
          top: ((today ? 51.5 : 42.5) - chevron / 2) * s,
        }}
      />
    </Pressable>
  );
}

const muted = "#8a8da3";
// Material icons have padding built in, so they need a larger box.
const chevron = Platform.OS === "ios" ? 15 : 25;

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "white" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: { fontWeight: "700", color: "#12122b" },
  compose: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  filter: {
    backgroundColor: "#f5f6fc",
    alignItems: "center",
    justifyContent: "center",
  },
  filterLabel: { fontWeight: "500", color: "#2b2d45" },
  card: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 13,
    backgroundColor: "#f7f8fd",
  },
  line: { flexDirection: "row", alignItems: "center" },
  name: {
    flex: 1,
    fontWeight: "700",
    letterSpacing: -0.3,
    color: "#12122b",
  },
  online: {
    position: "absolute",
    right: -1,
    bottom: 0,
    borderWidth: 2,
    borderColor: "white",
    backgroundColor: "#14ce5c",
  },
  empty: {
    textAlign: "center",
    fontSize: 16,
    lineHeight: 22,
    color: "#606475",
    marginVertical: 24,
  },
});
