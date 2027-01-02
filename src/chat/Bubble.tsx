import { Avatar } from "@/feed/ProfileRow";
import type { Person } from "@/feed/profiles";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { RepliedStory } from "@/stories/replied-story";
import { ChatPhoto, type BubblePhoto } from "./ChatPhoto";
import { photoGap, photoRows } from "./photo-rows";
import { describeReactions, type Reactions } from "./reactions";
import { RepliedStoryCard } from "./RepliedStory";
import { SharedPostCard } from "./SharedPost";
import type { SharedPost } from "./shared-post";
import { clock } from "./time";

export type BubbleMessage = {
  key: string;
  outgoing: boolean;
  /** With photos this is the caption, which may be empty. */
  text: string;
  photos: readonly BubblePhoto[];
  /** On its own, without a text. Null when it isn't available any more. */
  post?: SharedPost | null;
  /** What the text replies to. Null when it isn't available any more. */
  story?: RepliedStory | null;
  createdAt: number;
  sending?: boolean;
  /** Offers to retry or delete a message that wasn't sent. */
  onFailed?: () => void;
  /** Offered until the photos are ready and their message is being delivered. */
  onCancelUpload?: () => void;
  onOpenPhoto?: (position: number) => void;
  onOpenPost?: () => void;
  /** How many of the photos were saved to the gallery, while that's going on. */
  saving?: { done: number; total: number };
  /** Left out while it's being sent, and by a backend that has none. */
  reactions?: Reactions;
  /** Whether holding it offers them. */
  canReact?: boolean;
  /** Offers what can be done with a delivered message, or the held photo. */
  onLongPress?: (position?: number) => void;
};

type Props = {
  message: BubbleMessage;
  sender: Person;
  /** The other member's name, whoever sent this. */
  otherName: string;
  scale: number;
  /** Shown above the first message of each day. */
  day?: string;
};

export function Bubble({ message, sender, otherName, scale: s, day }: Props) {
  const { outgoing, text, photos, createdAt, sending, onFailed } = message;
  const { onCancelUpload, onLongPress, post, story, saving } = message;
  const { reactions } = message;
  const { deleteHint, menuHint } = hintsFor(
    message.canReact,
    !!reactions?.mine,
  );
  // With a photo or post the reactions are read out on their own, once.
  const isWhole = !photos.length && !post;
  const reacted = reactions ? describeReactions(reactions, otherName) : "";
  const several = photos.length > 1;
  const uploading = photos.some(
    ({ progress }) => progress !== undefined && progress < 1,
  );
  const status = onFailed
    ? "Not sent. Tap for options."
    : sending
      ? uploading
        ? several
          ? "Uploading photos…"
          : "Uploading photo…"
        : "Sending…"
      : saving
        ? saving.total === 1
          ? "Saving photo…"
          : `Saving photo ${Math.min(saving.done + 1, saving.total)} of ${saving.total}…`
        : clock(createdAt);
  const describe = (what?: string) =>
    `${outgoing ? "You" : sender.username}: ${[what, text].filter(Boolean).join(", ")}, ${status}`;
  // Only ever a story of whoever got the message.
  const repliedTo =
    story !== undefined
      ? `Reply to ${outgoing ? `${otherName}’s` : "your"} story${story ? (story.isVideo ? ", video" : ", photo") : ", Story unavailable"}`
      : undefined;
  // One view, because an inverted list reverses the children of a row.
  return (
    <View>
      {day && (
        <Text
          style={[styles.day, { fontSize: 19 * s, paddingVertical: 17 * s }]}
        >
          {day}
        </Text>
      )}
      <Pressable
        testID={`bubble-${message.key}`}
        onPress={onFailed}
        onLongPress={onLongPress && (() => onLongPress())}
        // A photo or post is its own button, with the same label.
        accessible={isWhole}
        accessibilityRole={onFailed ? "button" : "text"}
        accessibilityLabel={[
          describe(post === null ? "Post unavailable" : repliedTo),
          reacted,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={onLongPress && deleteHint}
        style={[
          styles.message,
          { alignItems: outgoing ? "flex-end" : "flex-start" },
        ]}
      >
        <View
          style={[
            styles.pair,
            { flexDirection: outgoing ? "row-reverse" : "row", gap: 7 * s },
          ]}
        >
          <Avatar profile={sender} size={44 * s} />
          <View
            style={{
              maxWidth: outgoing ? "66%" : "72%",
              backgroundColor: outgoing ? "#5652ff" : "#ececf1",
              borderRadius: 20 * s,
              overflow: "hidden",
              opacity: onFailed || (sending && !photos.length) ? 0.6 : 1,
            }}
          >
            {photoRows(photos.length, 236 * s).map(({ start, end, ...size }) => (
              <View
                key={start}
                style={[styles.photos, start > 0 && { marginTop: photoGap }]}
              >
                {photos.slice(start, end).map((photo, i) => (
                  <ChatPhoto
                    key={photo.position}
                    photo={photo}
                    {...size}
                    accessibilityLabel={describe(
                      several
                        ? `Photo ${start + i + 1} of ${photos.length}`
                        : "Photo",
                    )}
                    accessibilityHint={
                      onLongPress && (several ? menuHint : deleteHint)
                    }
                    onPress={() =>
                      onFailed ? onFailed() : message.onOpenPhoto?.(photo.position)
                    }
                    onLongPress={
                      onLongPress && (() => onLongPress(photo.position))
                    }
                  />
                ))}
              </View>
            ))}
            {post !== undefined && (
              <SharedPostCard
                post={post}
                outgoing={outgoing}
                scale={s}
                accessibilityLabel={describe(
                  post
                    ? [`Post by ${post.author.username}`, post.caption]
                        .filter(Boolean)
                        .join(", ")
                    : undefined,
                )}
                accessibilityHint={onLongPress && deleteHint}
                onPress={onFailed ?? message.onOpenPost}
                onLongPress={onLongPress && (() => onLongPress())}
              />
            )}
            {story !== undefined && (
              <RepliedStoryCard
                story={story}
                title={outgoing ? `${otherName}’s story` : "Your story"}
                outgoing={outgoing}
                scale={s}
              />
            )}
            {!!text && (
              <Text
                style={{
                  // A long caption wraps instead of widening the photo.
                  maxWidth: photos.length ? 236 * s : undefined,
                  paddingHorizontal: outgoing ? 17 * s : 15 * s,
                  paddingVertical: 10 * s,
                  fontSize: 18 * s,
                  lineHeight: 22 * s,
                  letterSpacing: -0.2 * s,
                  color: outgoing ? "white" : "#101014",
                }}
              >
                {text}
              </Text>
            )}
          </View>
        </View>
        {reactions && reacted && (
          <View
            testID={`reactions-${message.key}`}
            accessible={!isWhole}
            accessibilityLabel={reacted}
            style={[
              styles.reactions,
              {
                // Over the bubble's lower edge.
                marginTop: -7 * s,
                marginHorizontal: 61 * s,
                paddingHorizontal: 7 * s,
                paddingVertical: 2 * s,
                gap: 3 * s,
              },
            ]}
          >
            {[...new Set([reactions.mine, reactions.theirs])].map(
              (emoji) =>
                emoji && (
                  <Text key={emoji} style={{ fontSize: 15 * s }}>
                    {emoji}
                  </Text>
                ),
            )}
            {reactions.mine === reactions.theirs && (
              <Text style={[styles.both, { fontSize: 13 * s }]}>2</Text>
            )}
          </View>
        )}
        <View
          style={[
            styles.status,
            { gap: 10 * s, marginTop: 5 * s, marginHorizontal: 55 * s },
          ]}
        >
          <Text
            style={{
              flexShrink: 1,
              fontSize: 14 * s,
              color: onFailed ? "#d3183a" : "#585b70",
            }}
          >
            {status}
          </Text>
          {onCancelUpload && (
            <Pressable
              testID="cancel-upload"
              accessibilityRole="button"
              hitSlop={{ top: 12, bottom: 16, left: 6, right: 12 }}
              onPress={onCancelUpload}
              style={({ pressed }) => pressed && { opacity: 0.5 }}
            >
              <Text style={[styles.cancel, { fontSize: 14 * s }]}>
                Cancel upload
              </Text>
            </Pressable>
          )}
        </View>
      </Pressable>
    </View>
  );
}

/**
 * What holding a message, or a photo of several, offers. A reaction can be taken
 * back even when none can be added.
 */
function hintsFor(canReact = false, hasReacted = false) {
  const hold = "Touch and hold to";
  if (hasReacted) {
    const change = `${canReact ? "change or remove" : "remove"} your reaction`;
    return {
      deleteHint: `${hold} ${change}, or delete`,
      menuHint: `${hold} ${change}, save or delete`,
    };
  }
  return {
    deleteHint: `${hold} ${canReact ? "react or " : ""}delete`,
    menuHint: `${hold} ${canReact ? "react, " : ""}save or delete`,
  };
}

const styles = StyleSheet.create({
  day: { textAlign: "center", color: "#585b70", fontWeight: "500" },
  message: { marginBottom: 19 },
  photos: { flexDirection: "row", gap: photoGap },
  reactions: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#dedfe9",
    backgroundColor: "white",
  },
  both: { color: "#585b70", fontWeight: "600" },
  status: { flexDirection: "row", alignItems: "center" },
  cancel: { color: "#5149ee", fontWeight: "600" },
  pair: { width: "100%", alignItems: "center" },
});
