import { maya, useConversation } from "@/chat/Conversation";
import { Avatar } from "@/feed/ProfileRow";
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export default function Messages() {
  const { messages } = useConversation();
  const latest = messages[0];
  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.page}>
      <Text accessibilityRole="header" style={styles.title}>
        Messages
      </Text>
      <Pressable
        accessibilityRole="button"
        testID="chat-maya"
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.65 }]}
        onPress={() => router.push("/chat")}
      >
        <Avatar profile={maya} size={54} />
        <View style={{ flex: 1, gap: 4 }}>
          <View style={styles.line}>
            <Text style={styles.name}>{maya.username}</Text>
            <Text style={styles.time}>{latest.time}</Text>
          </View>
          <Text numberOfLines={1} style={styles.preview}>
            {latest.outgoing && "You: "}
            {latest.text}
          </Text>
        </View>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "white" },
  title: {
    fontSize: 30,
    fontWeight: "800",
    color: "#101017",
    padding: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#dedfe5",
  },
  row: { flexDirection: "row", alignItems: "center", padding: 18, gap: 14 },
  line: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  name: { fontSize: 18, fontWeight: "700", color: "#101017" },
  time: { fontSize: 14, color: "#606375" },
  preview: { fontSize: 16, color: "#606375" },
});
