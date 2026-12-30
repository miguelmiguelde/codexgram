import { Icon } from "@/Icon";
import { Pressable, StyleSheet, View } from "react-native";

const tabs = [
  { key: "posts", label: "Posts", icon: "grid" },
  { key: "videos", label: "Videos", icon: "video" },
] as const;

export type ProfileTab = (typeof tabs)[number]["key"];

type Props = {
  selected: ProfileTab;
  onSelect: (tab: ProfileTab) => void;
  scale: number;
};

/** Chooses what the grid on a profile shows. */
export function ProfileTabs({ selected, onSelect, scale: s }: Props) {
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, { marginTop: 14 * s }]}
    >
      {tabs.map(({ key, label, icon }) => {
        const active = key === selected;
        return (
          <Pressable
            key={key}
            testID={"profile-tab-" + key}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(key)}
            style={({ pressed }) => [
              styles.tab,
              { minHeight: Math.max(44, 48 * s) },
              active && { borderBottomColor: accent },
              pressed && { opacity: 0.6 },
            ]}
          >
            <Icon name={icon} size={25 * s} color={active ? accent : muted} />
          </Pressable>
        );
      })}
    </View>
  );
}

const accent = "#4e53f5";
const muted = "#686d80";

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#e1e3ea",
  },
  tab: {
    flex: 1,
    minWidth: 44,
    alignItems: "center",
    justifyContent: "center",
    // Over the line below the bar.
    marginBottom: -1,
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
});
