import { Avatar } from "@/feed/ProfileRow";
import type { Person } from "@/feed/profiles";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChatPhoto, type BubblePhoto } from "./ChatPhoto";
import { clock } from "./time";

export type BubbleMessage = {
  key: string;
  outgoing: boolean;
  /** With a photo this is the caption, which may be empty. */
  text: string;
  photo?: BubblePhoto;
  createdAt: number;
  sending?: boolean;
  /** Offers to retry or delete a message that wasn't sent. */
  onFailed?: () => void;
  onOpenPhoto?: () => void;
};

type Props = {
  message: BubbleMessage;
  sender: Person;
  scale: number;
  /** Shown above the first message of each day. */
  day?: string;
};

export function Bubble({ message, sender, scale: s, day }: Props) {
  const { outgoing, text, photo, createdAt, sending, onFailed } = message;
  const status = onFailed
    ? "Not sent. Tap for options."
    : sending
      ? photo?.progress !== undefined && photo.progress < 1
        ? "Uploading photo…"
        : "Sending…"
      : clock(createdAt);
  const content = [photo && "Photo", text].filter(Boolean).join(", ");
  const label = `${outgoing ? "You" : sender.username}: ${content}, ${status}`;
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
        onPress={onFailed}
        // A photo is its own button, with the same label.
        accessible={!photo}
        accessibilityRole={onFailed ? "button" : "text"}
        accessibilityLabel={label}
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
              opacity: onFailed || (sending && !photo) ? 0.6 : 1,
            }}
          >
            {photo && (
              <ChatPhoto
                photo={photo}
                width={236 * s}
                accessibilityLabel={label}
                onPress={() => (onFailed ?? message.onOpenPhoto)?.()}
              />
            )}
            {!!text && (
              <Text
                style={{
                  // A long caption wraps instead of widening the photo.
                  maxWidth: photo && 236 * s,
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
        <Text
          style={{
            fontSize: 14 * s,
            color: onFailed ? "#d3183a" : "#585b70",
            marginTop: 5 * s,
            marginHorizontal: 55 * s,
          }}
        >
          {status}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  day: { textAlign: "center", color: "#585b70", fontWeight: "500" },
  message: { marginBottom: 19 },
  pair: { width: "100%", alignItems: "center" },
});
