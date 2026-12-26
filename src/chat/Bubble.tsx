import { Avatar } from "@/feed/ProfileRow";
import type { Person } from "@/feed/profiles";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { clock } from "./time";

export type BubbleMessage = {
  key: string;
  outgoing: boolean;
  text: string;
  createdAt: number;
  sending?: boolean;
  /** Offers to retry or delete a message that wasn't sent. */
  onFailed?: () => void;
};

type Props = {
  message: BubbleMessage;
  sender: Person;
  scale: number;
  /** Shown above the first message of each day. */
  day?: string;
};

export function Bubble({ message, sender, scale: s, day }: Props) {
  const { outgoing, text, createdAt, sending, onFailed } = message;
  const status = onFailed
    ? "Not sent. Tap for options."
    : sending
      ? "Sending…"
      : clock(createdAt);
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
        accessibilityRole={onFailed ? "button" : "text"}
        accessibilityLabel={`${outgoing ? "You" : sender.username}: ${text}, ${status}`}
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
              paddingHorizontal: outgoing ? 17 * s : 15 * s,
              paddingVertical: 10 * s,
              opacity: sending || onFailed ? 0.6 : 1,
            }}
          >
            <Text
              style={{
                fontSize: 18 * s,
                lineHeight: 22 * s,
                letterSpacing: -0.2 * s,
                color: outgoing ? "white" : "#101014",
              }}
            >
              {text}
            </Text>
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
