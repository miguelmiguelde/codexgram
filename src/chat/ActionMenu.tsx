import { useRef, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ReactionChoice } from "./reactions";

export type Menu = {
  title: string;
  /** Shown above the actions, next to each other. */
  reactions?: ReactionChoice[];
  actions: {
    testID: string;
    label: string;
    destructive?: boolean;
    onPress: () => void;
  }[];
};

/**
 * Any number of choices, where Android's own dialog has room for three. Closed
 * with Cancel, a tap next to it, or Back, which chooses nothing.
 */
export function ActionMenu({
  menu,
  onClose,
}: {
  /** Undefined while it's closed. */
  menu?: Menu;
  onClose: () => void;
}) {
  const { bottom } = useSafeAreaInsets();
  // Still shown while it slides away.
  const [shown, setShown] = useState(menu);
  if (menu && menu !== shown) setShown(menu);
  /** The last one that was answered. A second tap doesn't count. */
  const answered = useRef<Menu>(undefined);
  const chosen = useRef<() => void>(undefined);
  function run() {
    const action = chosen.current;
    chosen.current = undefined;
    action?.();
  }
  function close(action?: () => void) {
    if (!menu || answered.current === menu) return;
    answered.current = menu;
    chosen.current = action;
    onClose();
    // iOS loses a dialog that opens before this is gone. See `onDismiss`, which
    // only iOS has.
    if (Platform.OS !== "ios") run();
  }

  return (
    <Modal
      transparent
      animationType="slide"
      visible={!!menu}
      onRequestClose={() => close()}
      onDismiss={run}
    >
      <View
        style={styles.overlay}
        accessibilityViewIsModal
        onAccessibilityEscape={() => close()}
      >
        <Pressable
          testID="menu-outside"
          onPress={() => close()}
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Close menu"
        />
        <View style={[styles.sheet, { paddingBottom: bottom + 12 }]}>
          <Text accessibilityRole="header" style={styles.title}>
            {shown?.title}
          </Text>
          <ScrollView style={styles.actions} bounces={false}>
            {!!shown?.reactions?.length && (
              <View style={styles.reactions}>
                {shown.reactions.map(
                  ({ testID, emoji, label, isSelected, onPress }) => (
                    <Pressable
                      key={testID}
                      testID={testID}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => close(onPress)}
                      style={({ pressed }) => [
                        styles.reaction,
                        isSelected && styles.selected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text maxFontSizeMultiplier={1.2} style={styles.emoji}>
                        {emoji}
                      </Text>
                    </Pressable>
                  ),
                )}
              </View>
            )}
            {shown?.actions.map(({ testID, label, destructive, onPress }) => (
              <Row
                key={testID}
                testID={testID}
                label={label}
                color={destructive ? "#d3183a" : "#101014"}
                onPress={() => close(onPress)}
              />
            ))}
            <Row
              testID="menu-cancel"
              label="Cancel"
              color="#5149ee"
              onPress={() => close()}
            />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function Row({
  testID,
  label,
  color,
  onPress,
}: {
  testID: string;
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text style={[styles.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0005" },
  // Like the other sheets. See FeedSheet.
  sheet: {
    backgroundColor: "white",
    paddingTop: 20,
    maxHeight: "75%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  title: {
    paddingHorizontal: 20,
    paddingBottom: 8,
    fontSize: 22,
    fontWeight: "700",
    color: "#101014",
  },
  actions: { flexGrow: 0 },
  // Seven fit next to each other on the narrowest phones, and stay together on a
  // wide screen.
  reactions: {
    width: "100%",
    maxWidth: 474,
    flexDirection: "row",
    paddingHorizontal: 6,
    paddingBottom: 8,
  },
  reaction: {
    flex: 1,
    maxWidth: 66,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 26,
  },
  selected: { backgroundColor: "#dddcff" },
  emoji: { fontSize: 29 },
  row: { minHeight: 52, justifyContent: "center", paddingHorizontal: 20 },
  pressed: { backgroundColor: "#f3f3f6" },
  label: { fontSize: 17, fontWeight: "600" },
});
