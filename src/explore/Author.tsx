import { Pressable, StyleSheet, Text, View } from "react-native";
import { Avatar } from "@/feed/ProfileRow";
import type { Profile } from "@/feed/profiles";

type Props = {
  profile: Profile;
  onSelect: (profile: Profile) => void;
  compact?: boolean;
  testID?: string;
  /** What tapping does, if not opening the profile. */
  label?: string;
};

export function Author({
  profile,
  onSelect,
  compact,
  testID,
  label = `View ${profile.username}’s profile`,
}: Props) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={() => onSelect(profile)}
      style={({ pressed }) => [
        styles.row,
        compact && styles.compact,
        pressed && { opacity: 0.6 },
      ]}
    >
      <Avatar profile={profile} size={compact ? 21 : 44} />
      <View style={{ flex: 1 }}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit={compact}
          minimumFontScale={0.83}
          style={[
            styles.username,
            compact && {
              fontSize: 11.5,
              color: "white",
              textShadowColor: "#0008",
              textShadowRadius: 3,
            },
          ]}
        >
          {profile.username}
        </Text>
        {!compact && profile.displayName && (
          <Text numberOfLines={1} style={styles.name}>
            {profile.displayName}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64 },
  compact: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    gap: 4,
    paddingHorizontal: 7,
    minHeight: 38,
  },
  username: { fontWeight: "700", color: "#15141e", fontSize: 17 },
  name: { color: "#606475", fontSize: 15, marginTop: 2 },
});
