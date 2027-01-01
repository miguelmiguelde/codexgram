import { Icon } from "@/Icon";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet } from "react-native";

type Props = {
  testID: string;
  label: string;
  icon: ComponentProps<typeof Icon>["name"];
  /** Only for one that's on or off. */
  isSelected?: boolean;
  /** Shown instead of the icon. */
  children?: ReactNode;
  onPress: () => void;
};

/** On top of a photo. */
export function RoundButton({
  testID,
  label,
  icon,
  isSelected,
  children,
  onPress,
}: Props) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={
        isSelected === undefined ? undefined : { selected: isSelected }
      }
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && { opacity: 0.7 }]}
    >
      {children || <Icon name={icon} size={22} color="white" />}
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
