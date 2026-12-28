import { StyleSheet, Text, View } from "react-native";

/** Shown instead of the app when the build's settings can't work. */
export function ConfigProblem({ message }: { message: string }) {
  return (
    <View style={styles.page}>
      <Text accessibilityRole="header" style={styles.title}>
        Codexgram isn’t set up
      </Text>
      <Text style={styles.detail}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: "white",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 16,
  },
  title: { fontSize: 20, fontWeight: "700", color: "#15141e" },
  detail: { fontSize: 16, color: "#606475", textAlign: "center" },
});
