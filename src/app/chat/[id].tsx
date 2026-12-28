import { Bubble, type BubbleMessage } from "@/chat/Bubble";
import { useOutbox } from "@/chat/Outbox";
import type { Outgoing } from "@/chat/outbox-queue";
import { dayAbove, mergeMessages, newestSeen } from "@/chat/timeline";
import { useFeedSession } from "@/feed/FeedSession";
import { openProfile } from "@/feed/open-profile";
import { Avatar } from "@/feed/ProfileRow";
import { useNow } from "@/feed/time-ago";
import { pickPhoto, takePhoto, type Photo } from "@/photos/picker";
import { routeId } from "@/route-id";
import { useSessionState } from "@/session/ConvexSession";
import { showError } from "@/show-error";
import { useLoadOnDemand } from "@/use-load-until";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Image } from "expo-image";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ListViewToken,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

/** A message in the list, with its ID once delivered. */
type Row = BubbleMessage & { id?: Id<"messages"> };

type Delivered = FunctionReturnType<typeof api.messages.list>["page"][number];

/** `id` is the other member's profile. */
export default function ChatScreen() {
  const id = routeId(useLocalSearchParams().id);
  return <Chat key={id} id={id} />;
}

function Chat({ id }: { id: string | null }) {
  const { viewer, recovered, takeRecovered } = useFeedSession();
  const { userId } = useSessionState();
  const found = useQuery(
    api.messages.thread,
    id ? { profileId: id } : "skip",
  );
  const thread = id ? found : null;
  const history = usePaginatedQuery(
    api.messages.list,
    id ? { profileId: id } : "skip",
    { initialNumItems: 30 },
  );
  // Pages leave out deleted messages, so a page may hold few of them or none.
  const loadOlder = useLoadOnDemand(history, history.results.length, {
    atLeast: 15,
    count: 30,
  });
  const { items, sentPhotos, send, retry, discard, forgetPhoto } = useOutbox();
  useForgetDeleted(history, forgetPhoto);
  const remove = useMutation(api.messages.remove);
  const { width } = useWindowDimensions();
  const s = Math.max(0.87, Math.min(width / 426, 1.12));
  const now = useNow();
  const list = useRef<FlatList<Row>>(null);
  const [draft, setDraft] = useState("");
  const [chosen, setChosen] = useState<Photo>();
  // Android may have closed the app while the member was choosing this one.
  const photo =
    chosen ??
    (recovered?.purpose.kind === "chat" && recovered.purpose.to === id
      ? recovered.photo
      : undefined);
  function setPhoto(next?: Photo) {
    setChosen(next);
    takeRecovered();
  }
  const disabled = !draft.trim() && !photo;
  const person = thread?.person;
  const [seen, setSeen] = useState<Row>();
  // Lists don't allow this to change while mounted.
  const onViewable = useCallback(
    ({ viewableItems }: { viewableItems: ListViewToken[] }) =>
      setSeen((previous) =>
        newestSeen(
          viewableItems.map(({ item }) => item as Row),
          previous,
        ),
      ),
    [],
  );
  useMarkRead(person?.id, seen?.id, thread?.unread ?? 0);

  function showFailed(item: Outgoing) {
    Alert.alert("Message not sent", item.error, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => discard(item.clientId),
      },
      { text: "Try again", onPress: () => retry(item.clientId) },
    ]);
  }

  function showDelete({ id, outgoing }: { id: Id<"messages">; outgoing: boolean }) {
    const removeFor = (scope: "me" | "everyone") => () =>
      void remove({ id, scope }).catch((error) =>
        showError("Couldn’t delete the message", error),
      );
    Alert.alert(
      "Delete message?",
      undefined,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete for me", style: "destructive", onPress: removeFor("me") },
        ...(outgoing
          ? [
              {
                text: "Delete for everyone",
                style: "destructive" as const,
                onPress: () =>
                  Alert.alert(
                    "Delete for everyone?",
                    "It disappears from both sides of this chat. This can’t be undone.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Delete",
                        style: "destructive",
                        onPress: removeFor("everyone"),
                      },
                    ],
                  ),
              },
            ]
          : []),
      ],
      { cancelable: true },
    );
  }

  // Newest first keeps the last bubble anchored above the keyboard.
  const messages = mergeMessages<Row>(
    items
      .filter((item) => item.to === id)
      .map((item) => ({
        key: item.clientId,
        outgoing: true,
        text: item.text,
        photo: item.photo && {
          ratio: item.photo.width / item.photo.height || 1,
          uri: item.photo.uri,
          onMissing: () => forgetPhoto(item.clientId),
          progress: item.error ? undefined : item.progress,
        },
        createdAt: item.createdAt,
        sending: !item.error,
        onFailed: item.error ? () => showFailed(item) : undefined,
        // Later messages wait for a photo, so a stuck one must not be final.
        onCancelUpload:
          item.photo && !item.error && !item.delivering
            ? () => discard(item.clientId)
            : undefined,
        onOpenPhoto: () => openPhoto({ client: item.clientId }),
      })),
    // The same key as while sending, so the bubble doesn't remount.
    history.results.map((row) => ({
      ...row,
      key: row.clientId ?? row.id,
      photo: row.photo && {
        ...row.photo,
        messageId: row.id,
        uri: row.clientId && sentPhotos[row.clientId],
        onMissing: () => row.clientId && forgetPhoto(row.clientId),
      },
      onOpenPhoto: () => openPhoto({ message: row.id, client: row.clientId }),
      onLongPress: () => showDelete(row),
    })),
  );

  async function attach(choose: typeof pickPhoto) {
    if (!person || !userId) return;
    const picked = await choose({ kind: "chat", to: person.id, userId });
    if (picked) setPhoto(picked);
  }

  function showSources() {
    Alert.alert(
      "Send a photo",
      undefined,
      [
        // Android stacks these from the last one up.
        { text: "Cancel", style: "cancel" },
        { text: "Choose from gallery", onPress: () => attach(pickPhoto) },
        { text: "Take photo", onPress: () => attach(takePhoto) },
      ],
      { cancelable: true },
    );
  }

  function submit() {
    if (disabled || !person) return;
    send(person.id, draft.trim(), photo, history.results[0]?.createdAt);
    setDraft("");
    setPhoto(undefined);
    list.current?.scrollToOffset({ offset: 0, animated: true });
  }

  return (
    <SafeAreaView style={styles.page}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView style={styles.page} behavior="padding">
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
                  day={dayAbove(
                    messages,
                    index,
                    now,
                    history.status === "Exhausted",
                  )}
                  scale={s}
                />
              )}
              onViewableItemsChanged={onViewable}
              viewabilityConfig={viewability}
              onEndReached={loadOlder}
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
                  <Pressable
                    testID="chat-add"
                    accessibilityLabel="Add a photo"
                    accessibilityHint="Take one or choose from your gallery"
                    accessibilityRole="button"
                    onPress={showSources}
                    hitSlop={5}
                    style={({ pressed }) => [
                      styles.add,
                      {
                        width: 40 * s,
                        height: Math.max(44, 46 * s),
                        opacity: pressed ? 0.5 : 1,
                      },
                    ]}
                  >
                    <SymbolView
                      name={{ ios: "plus", android: "add", web: "add" }}
                      size={(Platform.OS === "ios" ? 23 : 29) * s}
                      weight="medium"
                      tintColor="#5652ff"
                    />
                  </Pressable>
                  <View style={styles.field}>
                    {photo && (
                      <View style={styles.preview}>
                        <Image
                          testID="photo-preview"
                          accessible
                          accessibilityLabel="Photo to send"
                          source={photo.uri}
                          style={styles.previewPhoto}
                        />
                        <Pressable
                          testID="photo-remove"
                          accessibilityLabel="Remove photo"
                          accessibilityRole="button"
                          hitSlop={10}
                          onPress={() => setPhoto(undefined)}
                          style={styles.remove}
                        >
                          <SymbolView
                            name={{
                              ios: "xmark",
                              android: "close",
                              web: "close",
                            }}
                            size={Platform.OS === "ios" ? 12 : 16}
                            weight="bold"
                            tintColor="white"
                          />
                        </Pressable>
                      </View>
                    )}
                    <View style={styles.entry}>
                      <TextInput
                        testID="chat-input"
                        accessibilityLabel={
                          photo ? "Caption" : "Message " + person.username
                        }
                        multiline
                        maxLength={2000}
                        placeholder={
                          photo
                            ? "Add a caption…"
                            : "Message " + person.username + "…"
                        }
                        placeholderTextColor="#595d70"
                        value={draft}
                        onChangeText={setDraft}
                        style={[
                          styles.input,
                          {
                            fontSize: 18 * s,
                            minHeight: 44 * s,
                            paddingLeft: 17 * s,
                          },
                        ]}
                      />
                      <Pressable
                        testID="chat-gallery"
                        accessibilityLabel="Choose a photo from your gallery"
                        accessibilityRole="button"
                        onPress={() => attach(pickPhoto)}
                        style={({ pressed }) => [
                          styles.gallery,
                          {
                            width: 46 * s,
                            height: 44 * s,
                            opacity: pressed ? 0.5 : 1,
                          },
                        ]}
                      >
                        <SymbolView
                          name={{ ios: "photo", android: "image", web: "image" }}
                          size={(Platform.OS === "ios" ? 21 : 25) * s}
                          tintColor="#595d70"
                        />
                      </Pressable>
                    </View>
                  </View>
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

function openPhoto(params: { message?: string; client?: string }) {
  // Android would leave it open over the photo.
  Keyboard.dismiss();
  // `navigate`, so a double tap opens it once.
  router.navigate({ pathname: "/chat-photo", params });
}

/**
 * Lets go of this phone's copies of photos whose messages were deleted, by
 * either member. The server already refuses to send them again.
 */
function useForgetDeleted(
  { results, status }: { results: Delivered[]; status: string },
  forgetPhoto: (clientId: string) => void,
) {
  const shown = useRef<Delivered[]>([]);
  useEffect(() => {
    // Starting over isn't a deletion.
    if (status === "LoadingFirstPage") return;
    const left = new Set(results.map(({ id }) => id));
    const gone = shown.current.filter(({ id }) => !left.has(id));
    shown.current = results.filter(({ photo }) => photo);
    if (!gone.length) return;
    for (const { clientId } of gone) if (clientId) forgetPhoto(clientId);
    // There's no way to remove just one. The others load again when needed.
    Image.clearMemoryCache().catch(() => {});
  }, [results, status, forgetPhoto]);
}

// Fully on screen, or filling much of it if it's taller than that.
const viewability = { viewAreaCoveragePercentThreshold: 25 };

/**
 * Tells the server the newest message that was on screen while the chat was
 * actually being looked at. Anything newer stays unread.
 */
function useMarkRead(
  profileId: Id<"profiles"> | undefined,
  through: Id<"messages"> | undefined,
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
    if (profileId && through && unread && focused && active)
      markRead({ profileId, through }).catch(() => {});
  }, [profileId, through, unread, focused, active, markRead]);
}

const centered = { alignItems: "center", justifyContent: "center" } as const;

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
  add: { marginLeft: -6, marginRight: -4, ...centered },
  field: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#dedfe9",
    borderRadius: 24,
    backgroundColor: "#f5f5f8",
  },
  preview: { alignSelf: "flex-start", margin: 10, marginBottom: 2 },
  previewPhoto: { width: 96, height: 96, borderRadius: 14 },
  remove: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "#222226bc",
    ...centered,
  },
  entry: { flexDirection: "row", alignItems: "flex-end" },
  gallery: centered,
  input: {
    flex: 1,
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
