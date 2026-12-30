import { StyleSheet, Text, View } from "react-native";

type Props = { interests: readonly string[]; scale: number };

/** A member's interests, below their bio. */
export function InterestPills({ interests, scale: s }: Props) {
  return (
    <View
      testID="interests"
      accessible
      accessibilityLabel={"Interests: " + interests.join(", ")}
      style={[styles.list, { gap: 7 * s, marginTop: 10 * s }]}
    >
      {interests.map((interest) => (
        <View
          key={interest}
          style={[
            styles.pill,
            { paddingHorizontal: 12 * s, paddingVertical: 5 * s },
          ]}
        >
          <Text
            numberOfLines={1}
            style={[styles.label, { fontSize: 14.5 * s, lineHeight: 19 * s }]}
          >
            #{interest}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flexDirection: "row", flexWrap: "wrap" },
  pill: { maxWidth: "100%", borderRadius: 99, backgroundColor: "#eeedff" },
  label: { color: "#4e53f5", fontWeight: "600" },
});
