import { Bubble, type BubbleMessage } from "@/chat/Bubble";
import { useOutbox, type Outgoing } from "@/chat/Outbox";
import { dayLabel, daysBetween } from "@/chat/time";
import { useFeedSession } from "@/feed/FeedSession";
import { openProfile } from "@/feed/open-profile";
import { Avatar } from "@/feed/ProfileRow";
import { useNow } from "@/feed/time-ago";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SymbolView } from "expo-symbols";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

/** `id` is the other member's profile. */
export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { viewer } = useFeedSession();
  const thread = useQuery(api.messages.thread, { profileId: id });
  const history = usePaginatedQuery(
    api.messages.list,
    { profileId: id },
    { initialNumItems: 30 },
  );
  const { items, send, retry, discard } = useOutbox();
  const { width } = useWindowDimensions();
  const s = Math.max(0.87, Math.min(width / 426, 1.12));
  const now = useNow();
  const list = useRef<FlatList<BubbleMessage>>(null);
  const [draft, setDraft] = useState("");
  const disabled = !draft.trim();
  const person = thread?.person;
  useMarkRead(person?.id, thread?.unread ?? 0);

  function showFailed(item: Outgoing) {
    Alert.alert("Message not sent", item.error, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => discard(item.clientId),
      },
      { text: "Try again", onPress: () => retry(item) },
    ]);
  }

  // Newest first keeps the last bubble anchored above the keyboard.
  const delivered = new Set(history.results.map((row) => row.clientId));
  const messages: BubbleMessage[] = [
    ...items
      .filter((item) => item.to === id && !delivered.has(item.clientId))
      .map((item) => ({
        key: item.clientId,
        outgoing: true,
        text: item.text,
        createdAt: item.createdAt,
        sending: !item.error,
        onFailed: item.error ? () => showFailed(item) : undefined,
      })),
    // The same key as while sending, so the bubble doesn't remount.
    ...history.results.map((row) => ({ ...row, key: row.clientId ?? row.id })),
  ];

  function dayAbove(index: number) {
    const { createdAt } = messages[index];
    const older = messages[index + 1];
    const startsDay = older
      ? daysBetween(older.createdAt, createdAt) > 0
      : history.status === "Exhausted";
    return startsDay ? dayLabel(createdAt, now) : undefined;
  }

  function submit() {
    if (disabled || !person) return;
    send(person.id, draft.trim());
    setDraft("");
    list.current?.scrollToOffset({ offset: 0, animated: true });
  }

  return (
    <SafeAreaView style={styles.page}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView
        style={styles.page}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View
          style={[styles.header, { marginHorizontal: 13 * s, height: 68 * s }]}
        >
          <Pressable
            testID="chat-back"
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={8}
            style={styles.back}
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/messages")
            }
          >
            <SymbolView
              name={{
                ios: "chevron.left",
                android: "arrow_back_ios_new",
                web: "arrow_back_ios_new",
              }}
              size={25 * s}
              weight="medium"
              tintColor="#101017"
            />
          </Pressable>
          {person && (
            <Pressable
              testID="chat-person"
              accessibilityRole="button"
              accessibilityLabel={`View ${person.username}’s profile`}
              onPress={() => openProfile(person)}
              style={[styles.person, { gap: 11 * s }]}
            >
              <Avatar profile={person} size={52 * s} />
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                style={[styles.name, { fontSize: 24 * s }]}
              >
                {person.username}
              </Text>
            </Pressable>
          )}
        </View>
        {thread === null ? (
          <Text style={styles.notice}>This account is unavailable.</Text>
        ) : !person || history.status === "LoadingFirstPage" ? (
          <ActivityIndicator color="#5652ff" style={{ flex: 1 }} />
        ) : (
          <>
            <FlatList
              ref={list}
              testID="chat-history"
              inverted
              data={messages}
              keyExtractor={(item) => item.key}
              renderItem={({ item, index }) => (
                <Bubble
                  message={item}
                  sender={item.outgoing ? viewer : person}
                  day={dayAbove(index)}
                  scale={s}
                />
              )}
              onEndReached={() => {
                if (history.status === "CanLoadMore") history.loadMore(30);
              }}
              // New messages don't move someone who scrolled up to read.
              maintainVisibleContentPosition={{
                minIndexForVisible: 0,
                autoscrollToTopThreshold: 60,
              }}
              ListFooterComponent={
                history.status === "LoadingMore" ? (
                  <ActivityIndicator color="#5652ff" style={{ margin: 16 }} />
                ) : undefined
              }
              contentContainerStyle={{
                paddingHorizontal: 13 * s,
                flexGrow: 1,
                // Inverted, so this puts a short chat at the top.
                justifyContent: "flex-end",
              }}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              style={{ flex: 1 }}
            />
            <View
              style={[
                styles.composer,
                { paddingHorizontal: 13 * s, paddingVertical: 11 * s },
              ]}
            >
              {thread.canSend ? (
                <>
                  <TextInput
                    testID="chat-input"
                    accessibilityLabel={"Message " + person.username}
                    multiline
                    maxLength={2000}
                    placeholder={"Message " + person.username + "…"}
                    placeholderTextColor="#595d70"
                    value={draft}
                    onChangeText={setDraft}
                    style={[
                      styles.input,
                      {
                        fontSize: 18 * s,
                        minHeight: 46 * s,
                        paddingHorizontal: 17 * s,
                      },
                    ]}
                  />
                  <Pressable
                    testID="chat-send"
                    accessibilityLabel="Send message"
                    accessibilityRole="button"
                    disabled={disabled}
                    onPress={submit}
                    hitSlop={5}
                    style={({ pressed }) => [
                      styles.send,
                      {
                        width: Math.max(44, 46 * s),
                        height: Math.max(44, 46 * s),
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}
                  >
                    <SymbolView
                      name={{
                        ios: "paperplane.fill",
                        android: "send",
                        web: "send",
                      }}
                      size={23 * s}
                      tintColor="white"
                      style={
                        Platform.OS === "ios"
                          ? { transform: [{ rotate: "45deg" }] }
                          : undefined
                      }
                    />
                  </Pressable>
                </>
              ) : (
                <Text testID="chat-closed" style={styles.closed}>
                  You can message each other once you both follow each other.
                </Text>
              )}
            </View>
          </>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Clears the unread count while the chat is actually being looked at. */
function useMarkRead(
  profileId: Id<"profiles"> | undefined,
  unread: number,
) {
  const markRead = useMutation(api.messages.markRead);
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    // Nothing to tell anyone if this fails: the next message tries again.
    if (profileId && unread && focused && active)
      markRead({ profileId }).catch(() => {});
  }, [profileId, unread, focused, active, markRead]);
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "white" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#d8dbe6",
  },
  back: {
    width: 44,
    marginLeft: -9,
    marginRight: 10,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  person: { flex: 1, flexDirection: "row", alignItems: "center" },
  name: { flexShrink: 1, fontWeight: "700", color: "#101017" },
  notice: {
    fontSize: 16,
    color: "#606475",
    textAlign: "center",
    marginTop: 40,
  },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#d8dbe6",
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
  },
  closed: {
    flex: 1,
    textAlign: "center",
    fontSize: 15,
    lineHeight: 20,
    color: "#606475",
    paddingVertical: 4,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#dedfe9",
    borderRadius: 24,
    backgroundColor: "#f5f5f8",
    color: "#101017",
    paddingTop: 10,
    paddingBottom: 10,
    maxHeight: 118,
  },
  send: {
    borderRadius: 30,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#5652ff",
  },
});
