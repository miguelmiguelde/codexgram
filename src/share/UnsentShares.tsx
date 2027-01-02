import { useOutbox } from "@/chat/Outbox";
import type { Outgoing } from "@/chat/outbox-queue";
import { useConfirmedSend } from "@/chat/use-confirmed-send";
import { Avatar } from "@/feed/ProfileRow";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { useServerTime } from "@/stories/server-time";
import { useQuery } from "convex/react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { api } from "../../convex/_generated/api";

/**
 * Posts and replies to stories that weren't sent, above the conversations, and
 * replies that were to go as a message instead. The first message to someone has
 * no conversation yet, and without following each other there's no other way to
 * it either.
 */
export function UnsentShares({ scale }: { scale: number }) {
  const { items, retry, discard } = useOutbox();
  const failed = items.filter(
    ({ share, reply, alone, error }) => (share || reply || alone) && error,
  );
  // Offline nobody says that a story is over, so this also goes by the phone's
  // clock. The reply itself only forgets it once that's sure.
  const time = useServerTime(
    failed.flatMap(({ reply }) => reply?.preview?.expiresAt ?? []),
  );
  // By account, as its username can be another by now.
  const names = failed.map((item) => describe(item, item.to));
  const confirmSend = useConfirmedSend();
  return failed.map((item, i) => {
    // Some look the same, such as two that are unavailable.
    const alike = names.flatMap((name, at) => (name === names[i] ? [at] : []));
    return (
      <Unsent
        key={item.clientId}
        item={item}
        place={
          alike.length > 1
            ? `${alike.indexOf(i) + 1} of ${alike.length}`
            : undefined
        }
        isStoryOver={
          (item.reply?.preview?.expiresAt ?? Infinity) <= time.latest
        }
        scale={scale}
        onRetry={(username) =>
          // The card shows who it's for and all of it, like a dialog.
          item.share
            ? retry(item.clientId)
            : confirmSend(item.clientId, {
                confirmed: username,
                asReply: !item.alone,
              })
        }
        onSendAlone={() => confirmSend(item.clientId)}
        onDiscard={() => discard(item.clientId)}
      />
    );
  });
}

const startOf = (text: string) => {
  const [...letters] = text;
  return letters.length > 80 ? `${letters.slice(0, 80).join("")}…` : text;
};

/** Tells one from another for screen readers, which don't see the photo. */
function describe({ text, share, reply, alone }: Outgoing, to: string) {
  if (alone) return `message “${startOf(text)}” to ${to}`;
  if (reply) return `reply “${startOf(text)}” to ${to}’s story`;
  const { preview } = share!;
  if (!preview) return `unavailable post to ${to}`;
  const { author, caption } = preview;
  const start = startOf(caption);
  return `post by ${author.username}${start && `, “${start}”`}, to ${to}`;
}

type Props = {
  item: Outgoing;
  /** Which one it is of those that are described the same. */
  place?: string;
  isStoryOver: boolean;
  scale: number;
  /** Given the name that's shown. */
  onRetry: (username: string) => void;
  onSendAlone: () => void;
  onDiscard: () => void;
};

function Unsent({
  item,
  place,
  isStoryOver,
  scale: s,
  onRetry,
  onSendAlone,
  onDiscard,
}: Props) {
  const { clientId, to, text, error, share, reply, alone } = item;
  const post = share?.preview;
  const story = isStoryOver ? null : reply?.preview;
  const isGone = !alone && !post && !story;
  const kind = alone ? "Message" : reply ? "Reply" : "Post";
  // Trying again is no use while they don't follow each other.
  const thread = useQuery(api.messages.thread, { profileId: to });
  // Who has that ID now. Someone else can have the name from back then.
  const person = thread?.person ?? alone ?? (share ?? reply)!.person;
  const isNobody = thread === null;
  const { username } = person;
  const name = [describe(item, username), place].filter(Boolean).join(", ");
  // But a message is offered it in the chat as well.
  const canRetry = (!!alone && !isNobody) || (!isGone && !!thread?.canSend);
  return (
    <View
      testID={`unsent-${clientId}`}
      style={[styles.card, { padding: 12 * s, gap: 12 * s }]}
    >
      <Avatar profile={person} size={44 * s} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[styles.title, { fontSize: 15.5 * s }]}>
          {isNobody
            ? `${kind} not sent, account unavailable`
            : isGone
              ? `${reply ? "Story" : "Post"} unavailable, not sent to ${username}`
              : `${kind} not sent to ${username}`}
          {place && !share && ` (${place})`}
        </Text>
        {!share && (
          <View style={[styles.post, { gap: 10 * s }]}>
            {story && (
              <MemberPhoto
                source={story.photo}
                // Not kept on the phone, as it's only there for a day.
                cachePolicy="memory"
                contentFit="cover"
                style={[styles.photo, { width: 36 * s, height: 50 * s }]}
              />
            )}
            {/* All of it, as the difference can be at the end. */}
            <Text style={[styles.caption, { flex: 1, fontSize: 13.9 * s }]}>
              {text}
            </Text>
          </View>
        )}
        {post && (
          <View style={[styles.post, { gap: 10 * s }]}>
            <MemberPhoto
              source={post.photo}
              contentFit="cover"
              style={[styles.photo, { width: 48 * s, height: 48 * s }]}
            />
            <View style={{ flex: 1 }}>
              <Text style={[styles.author, { fontSize: 13.9 * s }]}>
                {post.author.username}
              </Text>
              {!!post.caption && (
                <Text
                  numberOfLines={2}
                  style={[styles.caption, { fontSize: 13.9 * s }]}
                >
                  {post.caption}
                </Text>
              )}
            </View>
          </View>
        )}
        <Text style={[styles.reason, { fontSize: 13.9 * s }]}>{error}</Text>
        <View style={styles.actions}>
          {canRetry && (
            <Pressable
              testID={`unsent-retry-${clientId}`}
              accessibilityRole="button"
              accessibilityLabel={`Try again, ${name}`}
              onPress={() => onRetry(username)}
              style={styles.action}
            >
              <Text style={[styles.link, { fontSize: 15 * s }]}>Try again</Text>
            </Pressable>
          )}
          {reply && isGone && thread?.canSend && (
            <Pressable
              testID={`unsent-alone-${clientId}`}
              accessibilityRole="button"
              accessibilityLabel={`Send as message, ${name}`}
              onPress={onSendAlone}
              style={styles.action}
            >
              <Text style={[styles.link, { fontSize: 15 * s }]}>
                Send as message
              </Text>
            </Pressable>
          )}
          <Pressable
            testID={`unsent-discard-${clientId}`}
            accessibilityRole="button"
            accessibilityLabel={`Discard, ${name}`}
            onPress={onDiscard}
            style={styles.action}
          >
            <Text style={[styles.link, styles.discard, { fontSize: 15 * s }]}>
              Discard
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    borderRadius: 13,
    backgroundColor: "#fff1f3",
    // The list only leaves space between conversations.
    marginBottom: 11,
  },
  title: { fontWeight: "700", color: "#12122b" },
  post: { flexDirection: "row", alignItems: "center", marginVertical: 4 },
  photo: { borderRadius: 8, backgroundColor: "#d9dbe5" },
  author: { fontWeight: "700", color: "#12122b" },
  caption: { color: "#4b4d60" },
  reason: { color: "#b3142f" },
  actions: { flexDirection: "row", flexWrap: "wrap", columnGap: 24 },
  action: { minHeight: 44, justifyContent: "center" },
  link: { color: "#5149ee", fontWeight: "700" },
  discard: { color: "#b3142f" },
});
