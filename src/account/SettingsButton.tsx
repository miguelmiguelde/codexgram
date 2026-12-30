import { Icon } from "@/Icon";
import { router } from "expo-router";
import { Pressable, StyleSheet } from "react-native";
import { useProfileScale } from "./ProfileView";

export function SettingsButton() {
  const s = useProfileScale();
  return (
    <Pressable
      testID="open-settings"
      accessibilityRole="button"
      accessibilityLabel="Settings"
      style={({ pressed }) => [styles.button, pressed && { opacity: 0.6 }]}
      // Not `push`, so a double tap doesn't open it twice.
      onPress={() => router.navigate("/settings")}
    >
      <Icon name="settings" size={29 * s} color="#101017" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 49,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
