import { Alert } from "@/alert";
import { Bubble, type BubbleMessage } from "@/chat/Bubble";
import { HeldDraft } from "@/chat/HeldDraft";
import { useOutbox } from "@/chat/Outbox";
import type { Outgoing } from "@/chat/outbox-queue";
import { dayAbove, mergeMessages, newestSeen } from "@/chat/timeline";
import { MessageMenu } from "@/chat/MessageMenu";
import { messageKey } from "@/chat/photo-timeline";
import { useReactions } from "@/chat/reactions";
import { useConfirmedSend } from "@/chat/use-confirmed-send";
import { useDeleteMessage } from "@/chat/use-delete-message";
import { useFeedSession } from "@/feed/FeedSession";
import { openProfile } from "@/feed/open-profile";
import { Avatar } from "@/feed/ProfileRow";
import { useNow } from "@/feed/time-ago";
import {
  pickPhotos,
  takePhoto,
  type ChatDraft,
  type Photo,
  type PickerPurpose,
} from "@/photos/picker";
import { addPhotos, isEmpty, type Unsent } from "@/photos/picker-purpose";
import { keyIn } from "@/photos/active-saves";
import { useSavePhoto } from "@/photos/save-photo";
import { useSavePhotos } from "@/photos/save-photos";
import type { Recovered } from "@/photos/use-recovered-photo";
import { routeId } from "@/route-id";
import { useSessionState } from "@/session/ConvexSession";
import { useServerTime } from "@/stories/server-time";
import { useLoadOnDemand } from "@/use-load-until";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { randomUUID } from "expo-crypto";
import { Image } from "expo-image";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SymbolView } from "expo-symbols";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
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
import { maxPhotos } from "../../../convex/model/photos";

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
  const { items, sentPhotos, send, retry, discard, forgetPhoto } =
    useOutbox();
  useForgetDeleted(history, forgetPhoto);
  const confirmSend = useConfirmedSend();
  const { askToDelete } = useDeleteMessage();
  const { reactionsOf, choicesFor } = useReactions();
  const { saveAll, progressOf } = useSavePhotos();
  const { save } = useSavePhoto();
  /** What the open menu is about: a message, or one of its photos. */
  const [onHold, setOnHold] = useState<{
    id: Id<"messages">;
    position?: number;
  }>();
  // Photos can be deleted, or lose their file here, while others are saved.
  const fileOf = (messageId: string, position: number) => {
    const row = history.results.find((row) => row.id === messageId);
    return row?.clientId && row.photos.some((one) => one.position === position)
      ? sentPhotos[row.clientId]?.[position]
      : undefined;
  };
  const latestFileOf = useRef(fileOf);
  useLayoutEffect(() => void (latestFileOf.current = fileOf));
  const { width } = useWindowDimensions();
  const s = Math.max(0.87, Math.min(width / 426, 1.12));
  const now = useNow();
  const list = useRef<FlatList<Row>>(null);
  const [draft, setDraft] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const changePhotos = (change: (photos: Photo[]) => Photo[]) =>
    setPhotos((now) => change(now).slice(0, maxPhotos));
  // The last choice this screen started. It gets the result itself, and still
  // has what the message had before.
  const [asked, setAsked] = useState<string>();
  const choosing = useRef(false);
  const [isChoosing, setIsChoosing] = useState(false);
  // Unsent messages from before the one being written. They're never mixed.
  const [held, setHeld] = useState<Unsent[]>([]);
  // Android may have closed the app while the member was choosing photos.
  const rescued =
    recovered?.purpose.kind === "chat" && recovered.purpose.to === id
      ? recovered
      : undefined;
  const [used, setUsed] = useState<Recovered>();
  if (rescued && rescued !== used) {
    setUsed(rescued);
    const { purpose, draft: before } = rescued;
    if (!(purpose.kind === "chat" && purpose.draft && purpose.draft === asked)) {
      const older = {
        text: before?.text ?? "",
        photos: addPhotos(before?.photos ?? [], rescued.photos),
      };
      // Photos that are still being chosen belong to a newer message too.
      const isFree = !isChoosing && isEmpty({ text: draft, photos });
      if (isFree) {
        setDraft(older.text);
        changePhotos(() => older.photos);
      }
      setHeld((now) =>
        [...now, ...(isFree ? [] : [older]), ...(before?.held ?? [])].filter(
          (one) => !isEmpty(one),
        ),
      );
    }
  }
  // What's there when a dialog is answered, not when it was opened.
  const latest = useRef({ draft, photos, held });
  useLayoutEffect(() => void (latest.current = { draft, photos, held }));

  /** Brings back a message, and sets aside the one that's being written. */
  function restore() {
    // The photos being chosen are for the current one.
    if (isChoosing) return;
    const [{ text, photos: before }, ...others] = held;
    const current = { text: draft, photos };
    setHeld(isEmpty(current) ? others : [...others, current]);
    setDraft(text);
    changePhotos(() => before);
  }
  useEffect(() => {
    if (!rescued) return;
    if (rescued.retake)
      Alert.alert(
        "Your photo wasn’t added",
        "Android closed Codexgram while the camera was open. If you took a photo, take it again or choose one from your gallery.",
      );
    if (rescued.isLost)
      Alert.alert(
        "Your photos weren’t added",
        "Android closed Codexgram while you were adding them, and they couldn’t be read after that. Please choose them again.",
      );
    takeRecovered();
  }, [rescued, takeRecovered]);
  const disabled = !draft.trim() && !photos.length;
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

  const stories = [
    ...items.map(({ reply }) => reply?.preview),
    ...history.results.map(({ story }) => story),
  ];
  // The server can be late to say that one is over, or out of reach.
  const time = useServerTime(stories.flatMap((one) => one?.expiresAt ?? []));
  const whileOn = (story: BubbleMessage["story"]) =>
    story && (story.expiresAt > time.latest ? story : null);

  function showFailed(item: Outgoing) {
    const { share, reply, alone, text } = item;
    const about = share ? share.preview : whileOn(reply?.preview);
    // It can be the only thing left of it, so this says which one it is.
    const to = reply || alone ? person?.username : undefined;
    const sendTo = (asReply: boolean) =>
      confirmSend(item.clientId, { confirmed: to, asReply });
    const message = to ? `${item.error}\n\nTo ${to}: “${text}”` : item.error;
    Alert.alert("Message not sent", message, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => discard(item.clientId),
      },
      // A post that's gone, or for someone who can't get it, would only fail
      // again. So would a reply, but its text can still be sent.
      ...((share || reply) && !(about && thread?.canSend)
        ? reply && thread?.canSend
          ? [
              {
                text: "Send as message",
                onPress: () => sendTo(false),
              },
            ]
          : []
        : [{
            text: "Try again",
            // A reply, or what's left of one, goes to who has that account now.
            onPress: () =>
              reply || alone ? sendTo(!!reply) : retry(item.clientId),
          }]),
    ]);
  }

  /** Undefined from a backend that has no reactions. */
  function choicesOf(row: Delivered) {
    const reactions = reactionsOf(row);
    return reactions && choicesFor(row.id, reactions, !!thread?.canSend);
  }
  const heldRow =
    onHold &&
    person &&
    history.results.find(
      ({ id, photos }) =>
        id === onHold.id &&
        (onHold.position === undefined ||
          photos.some(({ position }) => position === onHold.position)),
    );
  // The message or photo went, and mustn't open it again if it comes back.
  if (onHold && !heldRow) setOnHold(undefined);

  /** Saves the held photo, or else every one of its message. */
  function saveHeld(position?: number) {
    if (!heldRow) return;
    const { id: messageId, clientId, photos } = heldRow;
    const key = messageKey({ messageId, clientId });
    // The server is asked in any case, so this can outlive the screen.
    const find = (position: number) => ({
      file: latestFileOf.current(messageId, position),
      path: `/chat-photos/${messageId}/full/${position}`,
    });
    if (position !== undefined)
      void save(keyIn(key, position), () => find(position));
    else
      void saveAll(
        key,
        photos.map(({ position }) => position),
        find,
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
        post: item.share?.preview,
        story: whileOn(item.reply?.preview),
        onOpenPost: () => item.share && openPost(item.share.postId),
        photos: item.photos.map(({ file, progress }, position) => ({
          position,
          ratio: file.width / file.height || 1,
          uri: file.uri,
          onMissing: () => forgetPhoto(item.clientId),
          progress: item.error ? undefined : progress,
        })),
        createdAt: item.createdAt,
        sending: !item.error,
        onFailed: item.error ? () => showFailed(item) : undefined,
        // Later messages wait for a photo, so a stuck one must not be final.
        onCancelUpload:
          item.photos.length && !item.error && !item.delivering
            ? () => discard(item.clientId)
            : undefined,
        onOpenPhoto: (position: number) =>
          openPhoto(position, { chat: item.to, client: item.clientId }),
      })),
    // The same key as while sending, so the bubble doesn't remount.
    history.results.map((row) => ({
      ...row,
      story: whileOn(row.story),
      reactions: reactionsOf(row),
      canReact: !!row.reactions && !!thread?.canSend,
      key: row.clientId ?? row.id,
      // With a post it's only a stand-in, for where that can't be shown.
      text: row.post === undefined ? row.text : "",
      onOpenPost: () => row.post && openPost(row.post.id),
      photos: row.photos.map((photo) => ({
        ...photo,
        messageId: row.id,
        uri: row.clientId && sentPhotos[row.clientId]?.[photo.position],
        onMissing: () => row.clientId && forgetPhoto(row.clientId),
      })),
      onOpenPhoto: (position: number) =>
        openPhoto(position, {
          chat: id ?? undefined,
          message: row.id,
          client: row.clientId,
        }),
      saving: progressOf(messageKey({ messageId: row.id, clientId: row.clientId })),
      onLongPress: (position?: number) => {
        const isPhotoOfSeveral =
          position !== undefined && row.photos.length > 1;
        if (!isPhotoOfSeveral && !choicesOf(row)?.length)
          return askToDelete(row, position);
        // It would stay open over the menu.
        Keyboard.dismiss();
        // A second finger doesn't replace the one that's open.
        setOnHold((now) => now ?? { id: row.id, position });
      },
    })),
  );

  async function attach(
    choose: (
      purpose: PickerPurpose,
      limit: number,
      draft: ChatDraft,
    ) => Promise<Photo[]>,
  ) {
    // A second tap before the gallery covers the button isn't another choice.
    if (!person || !userId || choosing.current) return;
    const { draft, photos, held } = latest.current;
    const left = maxPhotos - photos.length;
    if (left <= 0) {
      Alert.alert(
        `${maxPhotos} photos at most`,
        "Remove one to add another, or send these first.",
      );
      return;
    }
    const id = randomUUID();
    setAsked(id);
    choosing.current = true;
    setIsChoosing(true);
    try {
      const picked = await choose(
        { kind: "chat", to: person.id, userId, draft: id },
        left,
        { text: draft, photos, ...(held.length && { held }) },
      );
      if (picked.length) changePhotos((now) => [...now, ...picked]);
    } finally {
      choosing.current = false;
      setIsChoosing(false);
    }
  }
  const fromGallery = () => attach(pickPhotos);
  const fromCamera = () =>
    attach(async (purpose, _, before) => {
      const taken = await takePhoto(purpose, before);
      return taken ? [taken] : [];
    });

  function showSources() {
    Alert.alert(
      "Send photos",
      `Up to ${maxPhotos} at a time.`,
      [
        // Android stacks these from the last one up.
        { text: "Cancel", style: "cancel" },
        { text: "Choose from gallery", onPress: fromGallery },
        { text: "Take photo", onPress: fromCamera },
      ],
      { cancelable: true },
    );
  }

  function submit() {
    if (disabled || !person) return;
    send(person.id, draft.trim(), photos, history.results[0]?.createdAt);
    setDraft("");
    changePhotos(() => []);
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
                  otherName={person.username}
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
            {thread.canSend && held.length > 0 && (
              <HeldDraft
                message={held[0]}
                scale={s}
                onRestore={restore}
                onDelete={() =>
                  setHeld((now) => now.filter((one) => one !== held[0]))
                }
              />
            )}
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
                    accessibilityLabel="Add photos"
                    accessibilityHint="Take one or choose some from your gallery"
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
                    {photos.length > 0 && (
                      <ScrollView
                        horizontal
                        testID="photo-previews"
                        showsHorizontalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                        style={styles.previews}
                        contentContainerStyle={styles.previewRow}
                      >
                        {photos.map((photo, i) => (
                          <View key={`${photo.uri} ${i}`}>
                            <Image
                              testID={`photo-preview-${i}`}
                              accessible
                              accessibilityLabel={`Photo ${i + 1} of ${photos.length} to send`}
                              source={photo.uri}
                              style={styles.previewPhoto}
                            />
                            <Pressable
                              testID={`photo-remove-${i}`}
                              accessibilityLabel={`Remove photo ${i + 1}`}
                              accessibilityRole="button"
                              hitSlop={8}
                              // Not by its place, which a second tap could find
                              // taken by the next one.
                              onPress={() =>
                                changePhotos((now) =>
                                  now.filter((other) => other !== photo),
                                )
                              }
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
                        ))}
                      </ScrollView>
                    )}
                    <View style={styles.entry}>
                      <TextInput
                        testID="chat-input"
                        accessibilityLabel={
                          photos.length ? "Caption" : "Message " + person.username
                        }
                        multiline
                        maxLength={2000}
                        placeholder={
                          photos.length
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
                        accessibilityLabel="Choose photos from your gallery"
                        accessibilityRole="button"
                        onPress={fromGallery}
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
      <MessageMenu
        message={heldRow || undefined}
        position={onHold?.position}
        reactions={heldRow ? choicesOf(heldRow) : undefined}
        onSaveOne={() => saveHeld(onHold?.position)}
        onSaveAll={() => saveHeld()}
        onClose={() => setOnHold(undefined)}
      />
    </SafeAreaView>
  );
}

/** The original, wherever it was shared. */
function openPost(id: string) {
  Keyboard.dismiss();
  // `navigate`, so a double tap opens it once.
  router.navigate({ pathname: "/post/[id]", params: { id } });
}

function openPhoto(
  position: number,
  params: { chat?: string; message?: string; client?: string },
) {
  // Android would leave it open over the photo.
  Keyboard.dismiss();
  // `navigate`, so a double tap opens it once.
  router.navigate({
    pathname: "/chat-photo",
    params: { ...params, position: String(position) },
  });
}

/**
 * Lets go of this phone's copies of photos that were deleted, alone or with
 * their messages, by either member. The server already refuses to send them.
 */
function useForgetDeleted(
  { results, status }: { results: Delivered[]; status: string },
  forgetPhoto: (clientId: string) => void,
) {
  const shown = useRef<Delivered[]>([]);
  useEffect(() => {
    // Starting over isn't a deletion.
    if (status === "LoadingFirstPage") return;
    const left = new Map(results.map((row) => [row.id, row]));
    const gone = shown.current.filter(({ id }) => !left.has(id));
    const fewer = shown.current.some(
      ({ id, photos }) => photos.length > (left.get(id)?.photos.length ?? 0),
    );
    shown.current = results.filter(({ photos }) => photos.length);
    if (!fewer) return;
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
  // Clipped to the field's own corners.
  previews: { flexGrow: 0, borderTopLeftRadius: 23, borderTopRightRadius: 23 },
  previewRow: { gap: 8, padding: 10, paddingBottom: 2 },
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
