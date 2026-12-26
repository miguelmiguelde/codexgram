import { useQuery } from "convex/react";
import { useState } from "react";
import {
  Pressable,
  useWindowDimensions,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { FollowButton, useFollows } from "@/feed/Follows";
import { Avatar } from "@/feed/ProfileRow";
import type { Profile } from "@/feed/profiles";
import { api } from "../../convex/_generated/api";

export function Suggestions({
  onSelect,
}: {
  onSelect: (person: Profile) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { width } = useWindowDimensions();
  const size = Math.min(88, Math.max(64, (width - 48) / 5));
  const { changed } = useFollows();
  const people = (useQuery(api.profiles.suggestions) ?? []).filter(
    (person) => !person.following || changed.has(person.id),
  );
  if (!people.length) return null;
  return (
    <View style={styles.section}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 8,
        }}
      >
        <Text accessibilityRole="header" style={styles.title}>
          Suggested for You
        </Text>
        {people.length > 5 && (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setExpanded(!expanded)}
          >
            <Text
              style={{
                marginRight: 16,
                color: "#5149ee",
                fontSize: 13,
                fontWeight: "600",
              }}
            >
              {expanded ? "Show less" : "See all  ›"}
            </Text>
          </Pressable>
        )}
      </View>
      <ScrollView
        horizontal={!expanded}
        key={String(expanded)}
        scrollEnabled={!expanded}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[
          styles.row,
          expanded && { flexDirection: "row", flexWrap: "wrap", rowGap: 12 },
        ]}
      >
        {(expanded ? people : people.slice(0, 5)).map((p) => {
          return (
            <View key={p.id} style={[styles.item, { width: size }]}>
              <Pressable
                testID={`suggestion-${p.id}`}
                accessibilityRole="button"
                accessibilityLabel={`View ${p.username}’s profile`}
                onPress={() => onSelect(p)}
                style={styles.profile}
              >
                <View
                  style={{
                    borderRadius: 50,
                    borderWidth: 1,
                    padding: 1.5,
                    borderColor: "#c6c3ff",
                  }}
                >
                  <Avatar profile={p} size={Math.min(60, size - 8)} />
                </View>
                <Text style={styles.username} numberOfLines={1}>
                  {p.username}
                </Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={{ fontSize: 10, color: "#686a7c" }}
                >
                  {p.displayName}
                </Text>
              </Pressable>
              <FollowButton profile={p} style={{ width: "94%" }} />
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
const styles = StyleSheet.create({
  section: { marginHorizontal: -8, marginBottom: 5 },
  title: {
    color: "#15141e",
    fontWeight: "700",
    fontSize: 16,
    marginLeft: 16,
  },
  row: { paddingHorizontal: 12, gap: 6, paddingBottom: 8 },
  item: { alignItems: "center", gap: 4 },
  profile: { alignItems: "center", gap: 2, width: "100%" },
  username: { fontSize: 11, fontWeight: "600", color: "#15141e" },
});
