import { useOutbox } from "@/chat/Outbox";
import { shareKey } from "@/chat/outbox-queue";
import { useContacts } from "@/chat/use-contacts";
import type { Post } from "@/feed/posts";
import { Avatar } from "@/feed/ProfileRow";
import type { Profile } from "@/feed/profiles";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePostGone } from "./ShareWatch";

/**
 * Sends a post to people one by one, each with their own button. They go
 * through the outbox like any message, which knows what became of each, so this
 * can be closed and opened again at any time.
 */
export function ShareSheet({
  post,
  onClose,
}: {
  post: Post;
  onClose: () => void;
}) {
  const { bottom } = useSafeAreaInsets();
  const contacts = useContacts();
  const { items, shared, share, discard } = useOutbox();
  const isGone = usePostGone(post.id);
  const mine = items.filter((item) => item.share?.postId === post.id);
  const canGet = (id: Profile["id"]) =>
    !!contacts?.some((one) => one.id === id);
  // Those who stopped following meanwhile come first, as theirs has failed or
  // is about to. So does everyone it's on its way to while contacts load.
  const people = [
    ...mine.flatMap(({ share }) =>
      share && !canGet(share.person.id) ? [share.person] : [],
    ),
    ...(contacts ?? []),
  ];
  const isUsed =
    mine.length > 0 ||
    people.some(({ id }) => shared.has(shareKey(id, post.id)));

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable
          testID="share-backdrop"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Dismiss"
        />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>
              Send to
            </Text>
            <Pressable
              testID="share-close"
              onPress={onClose}
              accessibilityRole="button"
              hitSlop={10}
            >
              <Text style={styles.link}>{isUsed ? "Done" : "Close"}</Text>
            </Pressable>
          </View>
          {isGone && (
            <Text testID="share-gone" style={styles.gone}>
              This post is no longer available.
            </Text>
          )}
          <FlatList
            testID="share-people"
            data={people}
            keyExtractor={(person) => person.id}
            contentContainerStyle={{
              paddingHorizontal: 20,
              paddingBottom: bottom + 16,
            }}
            renderItem={({ item: person }) => {
              const { id } = person;
              const item = mine.find(({ to }) => to === id);
              const isWaiting =
                item &&
                !item.error &&
                !item.delivering &&
                items.some(
                  (one) => one !== item && one.to === id && !one.error,
                );
              return (
                <Recipient
                  person={person}
                  error={item?.error}
                  state={
                    item
                      ? item.error
                        ? "failed"
                        : "sending"
                      : shared.has(shareKey(id, post.id))
                        ? "sent"
                        : "idle"
                  }
                  onSend={
                    isGone || !canGet(id)
                      ? undefined
                      : () => share(person, post)
                  }
                  onDiscard={
                    // Otherwise it's too late, or it's done.
                    item && (item.error || isWaiting)
                      ? () => discard(item.clientId)
                      : undefined
                  }
                />
              );
            }}
            ListEmptyComponent={
              contacts && (
                <Text style={styles.empty}>
                  No one to send this to yet. People appear here once you both
                  follow each other.
                </Text>
              )
            }
            ListFooterComponent={
              contacts ? undefined : (
                <ActivityIndicator color="#4935ff" style={{ marginTop: 40 }} />
              )
            }
          />
        </View>
      </View>
    </Modal>
  );
}

const labels = {
  idle: "Send",
  sending: "Sending…",
  failed: "Try again",
  sent: "Sent",
};

/** What's left for a name with the button beside it, in points. */
const nameRoom = (width: number, fontScale: number) =>
  Math.min(width, 600) -
  // The sides, the picture and the gaps.
  (40 + 46 + 24) -
  Math.max(84, 28 + 80 * fontScale);

function Recipient({
  person,
  state,
  error,
  onSend,
  onDiscard,
}: {
  person: Profile;
  state: keyof typeof labels;
  error?: string;
  /** Missing when it would fail. */
  onSend?: () => void;
  onDiscard?: () => void;
}) {
  const { id, username, displayName } = person;
  const send = state === "idle" || state === "failed" ? onSend : undefined;
  // Behind photos that are still uploading.
  const cancel = state === "sending" ? onDiscard : undefined;
  const label = cancel ? "Cancel" : labels[state];
  const press = send ?? cancel;
  // Without a way to send it again, there's only the way to let go of it.
  const hasButton = state !== "failed" || !!send;
  const { width, fontScale } = useWindowDimensions();
  // Beside large text or on a narrow phone it would leave too little of the name,
  // so there it goes below.
  const isBelow = nameRoom(width, fontScale) < 100 * fontScale;
  const button = hasButton && (
    <Pressable
      testID={`share-to-${id}`}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${username}`}
      accessibilityState={{ disabled: !press, busy: state === "sending" }}
      accessibilityLiveRegion="polite"
      disabled={!press}
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={press}
      style={({ pressed }) => [
        styles.button,
        isBelow && styles.below,
        send && styles.main,
        pressed && { opacity: 0.7 },
      ]}
    >
      <Text style={[styles.label, send && { color: "white" }]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.row}>
      <Avatar profile={person} size={46} />
      <View style={{ flex: 1 }}>
        {/* Whole, as similar names may only differ at the end. */}
        <Text testID={`share-name-${id}`} style={styles.username}>
          {username}
        </Text>
        {error ? (
          <>
            <Text style={styles.error}>Not sent. {error}</Text>
            <Pressable
              testID={`share-discard-${id}`}
              accessibilityRole="button"
              accessibilityLabel={`Discard, ${username}`}
              onPress={onDiscard}
              style={styles.discard}
            >
              <Text style={styles.discardLabel}>Discard</Text>
            </Pressable>
          </>
        ) : (
          <Text style={styles.name}>
            {cancel ? "Waiting for your earlier messages…" : displayName}
          </Text>
        )}
        {isBelow && button}
      </View>
      {!isBelow && button}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0005" },
  sheet: {
    backgroundColor: "white",
    // Fixed, so it doesn't jump once people have loaded.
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
    minHeight: 66,
    paddingVertical: 6,
  },
  username: { fontWeight: "700", color: "#15141e", fontSize: 17 },
  name: { color: "#606475", fontSize: 15, marginTop: 2 },
  error: { color: "#d3183a", fontSize: 14, marginTop: 2 },
  discard: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  discardLabel: { color: "#5149ee", fontWeight: "700", fontSize: 15 },
  gone: {
    color: "#606475",
    fontSize: 15,
    paddingHorizontal: 20,
    paddingBottom: 6,
  },
  button: {
    minWidth: 84,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#eeedff",
  },
  below: { alignSelf: "flex-start", marginTop: 8 },
  main: { backgroundColor: "#5954ff" },
  label: { color: "#5149ee", fontWeight: "700", fontSize: 15 },
  empty: {
    fontSize: 16,
    lineHeight: 22,
    color: "#606475",
    textAlign: "center",
    margin: 24,
  },
});
