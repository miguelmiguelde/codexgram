import { Icon } from "@/Icon";
import type { ComponentProps } from "react";
import { Pressable, StyleSheet } from "react-native";

type Props = {
  testID: string;
  label: string;
  icon: ComponentProps<typeof Icon>["name"];
  onPress: () => void;
};

/** On top of a photo. */
export function RoundButton({ testID, label, icon, onPress }: Props) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && { opacity: 0.7 }]}
    >
      <Icon name={icon} size={22} color="white" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#222226bc",
  },
});
