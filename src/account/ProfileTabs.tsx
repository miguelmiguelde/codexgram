import { Icon } from "@/Icon";
import { Pressable, StyleSheet, View } from "react-native";

const tabs = [
  { key: "posts", label: "Posts", icon: "grid" },
  { key: "videos", label: "Videos", icon: "video" },
  { key: "saved", label: "Saved", icon: "bookmark" },
] as const;

export type ProfileTab = (typeof tabs)[number]["key"];

type Props = {
  selected: ProfileTab;
  /** Saved is private, so only the member's own profile has it. */
  hasSaved: boolean;
  onSelect: (tab: ProfileTab) => void;
  scale: number;
};

/** Chooses what the grid on a profile shows. */
export function ProfileTabs({ selected, hasSaved, onSelect, scale: s }: Props) {
  const shown = tabs.filter(({ key }) => key !== "saved" || hasSaved);
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, { marginTop: 14 * s }]}
    >
      {shown.map(({ key, label, icon }) => {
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
