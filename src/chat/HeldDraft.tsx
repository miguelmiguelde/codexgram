import { Alert } from "@/alert";
import { SymbolView } from "expo-symbols";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { Unsent } from "@/photos/picker-purpose";

type Props = {
  message: Unsent;
  scale: number;
  onRestore: () => void;
  onDelete: () => void;
};

/**
 * An unsent message that was set aside because another one is being written. It
 * only comes back when the member asks for it.
 */
export function HeldDraft({ message, scale: s, onRestore, onDelete }: Props) {
  const { text, photos } = message;
  const count = photos.length;
  const summary = [
    count > 0 && `${count} ${count === 1 ? "photo" : "photos"}`,
    text.trim() && `“${text.trim()}”`,
  ]
    .filter(Boolean)
    .join(" · ");

  const confirmDelete = () =>
    Alert.alert("Delete this unsent message?", summary, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: onDelete },
    ]);

  return (
    <View
      testID="held-draft"
      style={[styles.row, { paddingHorizontal: 13 * s }]}
    >
      <View style={styles.about}>
        <Text style={[styles.title, { fontSize: 14 * s }]}>
          Another unsent message
        </Text>
        <Text
          testID="held-summary"
          numberOfLines={1}
          style={[styles.summary, { fontSize: 14 * s }]}
        >
          {summary}
        </Text>
      </View>
      <Pressable
        testID="held-restore"
        accessibilityRole="button"
        accessibilityLabel="Restore the other unsent message"
        accessibilityHint="What you’re writing now is set aside instead"
        onPress={onRestore}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <Text style={[styles.restore, { fontSize: 15 * s }]}>Restore</Text>
      </Pressable>
      <Pressable
        testID="held-delete"
        accessibilityRole="button"
        accessibilityLabel="Delete the other unsent message"
        onPress={confirmDelete}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <SymbolView
          name={{ ios: "xmark", android: "close", web: "close" }}
          size={Platform.OS === "ios" ? 14 : 19}
          tintColor="#595d70"
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#d8dbe6",
    backgroundColor: "#f5f5f8",
  },
  about: { flex: 1, paddingVertical: 7 },
  title: { fontWeight: "600", color: "#101017" },
  summary: { color: "#606475" },
  button: {
    minWidth: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.5 },
  restore: { fontWeight: "600", color: "#5652ff", paddingHorizontal: 8 },
});
