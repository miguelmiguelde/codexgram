import { useOutbox } from "@/chat/Outbox";
import type { Outgoing } from "@/chat/outbox-queue";
import { Avatar } from "@/feed/ProfileRow";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { useQuery } from "convex/react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { api } from "../../convex/_generated/api";

/**
 * Posts that weren't sent, above the conversations. The first message to
 * someone has no conversation yet, and without following each other there's no
 * other way to it either.
 */
export function UnsentShares({ scale }: { scale: number }) {
  const { items, retry, discard } = useOutbox();
  const failed = items.flatMap((item) =>
    item.share && item.error ? [{ item, share: item.share }] : [],
  );
  const names = failed.map(({ share }) => describe(share));
  return failed.map(({ item, share }, i) => {
    // Some look the same, such as two that are unavailable.
    const alike = names.flatMap((name, at) => (name === names[i] ? [at] : []));
    return (
      <Unsent
        key={item.clientId}
        item={item}
        share={share}
        name={
          alike.length > 1
            ? `${names[i]}, ${alike.indexOf(i) + 1} of ${alike.length}`
            : names[i]
        }
        scale={scale}
        onRetry={() => retry(item.clientId)}
        onDiscard={() => discard(item.clientId)}
      />
    );
  });
}

type Share = NonNullable<Outgoing["share"]>;

/** Tells one from another for screen readers, which don't see the photo. */
function describe({ person, preview }: Share) {
  if (!preview) return `unavailable post to ${person.username}`;
  const { author, caption } = preview;
  const [...letters] = caption;
  const start =
    letters.length > 80 ? `${letters.slice(0, 80).join("")}…` : caption;
  return `post by ${author.username}${start && `, “${start}”`}, to ${person.username}`;
}

type Props = {
  item: Outgoing;
  share: Share;
  /** Says which one it is, unlike any other in the list. */
  name: string;
  scale: number;
  onRetry: () => void;
  onDiscard: () => void;
};

function Unsent({ item, share, name, scale: s, onRetry, onDiscard }: Props) {
  const { clientId, to, error } = item;
  const { person, preview } = share;
  // Trying again is no use while they don't follow each other.
  const thread = useQuery(api.messages.thread, { profileId: to });
  const canRetry = !!preview && !!thread?.canSend;
  return (
    <View
      testID={`unsent-${clientId}`}
      style={[styles.card, { padding: 12 * s, gap: 12 * s }]}
    >
      <Avatar profile={person} size={44 * s} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[styles.title, { fontSize: 15.5 * s }]}>
          {preview
            ? `Post not sent to ${person.username}`
            : `Post unavailable, not sent to ${person.username}`}
        </Text>
        {preview && (
          <View style={[styles.post, { gap: 10 * s }]}>
            <MemberPhoto
              source={preview.photo}
              contentFit="cover"
              style={[styles.photo, { width: 48 * s, height: 48 * s }]}
            />
            <View style={{ flex: 1 }}>
              <Text style={[styles.author, { fontSize: 13.9 * s }]}>
                {preview.author.username}
              </Text>
              {!!preview.caption && (
                <Text
                  numberOfLines={2}
                  style={[styles.caption, { fontSize: 13.9 * s }]}
                >
                  {preview.caption}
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
              onPress={onRetry}
              style={styles.action}
            >
              <Text style={[styles.link, { fontSize: 15 * s }]}>Try again</Text>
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
