import { MemberPhoto } from "@/photos/MemberPhoto";
import { LinearGradient } from "expo-linear-gradient";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { Person, Profile } from "./profiles";

const rings = [
  ["#6155ff", "#36c5ee"],
  ["#dc43df", "#ff667a", "#ffc75a"],
  ["#9076ff", "#49b6fa"],
  ["#ee5cb8", "#ffad62"],
  ["#4975ff", "#44d7ae"],
] as const;

export function Avatar({ profile, size }: { profile: Person; size: number }) {
  // Which picture failed, so that a new one is still tried.
  const [failed, setFailed] = useState<Person["avatar"]>();
  const shape = { width: size, height: size, borderRadius: size / 2 };
  const { avatar } = profile;
  if (!avatar || failed === avatar) {
    return (
      <View style={[shape, styles.initial]}>
        <Text
          style={{ color: "#5954ff", fontSize: size * 0.42, fontWeight: "700" }}
        >
          {profile.username[0].toUpperCase()}
        </Text>
      </View>
    );
  }
  return (
    <MemberPhoto
      source={avatar}
      style={shape}
      contentFit="cover"
      onError={() => setFailed(avatar)}
    />
  );
}

type Props = {
  profiles: readonly Profile[];
  onSelect: (profile: Profile) => void;
  onEndReached: () => void;
};

export function ProfileRow({ profiles, onSelect, onEndReached }: Props) {
  return (
    <FlatList
      horizontal
      testID="following-row"
      data={profiles}
      onEndReached={onEndReached}
      keyExtractor={(profile) => profile.id}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.content}
      style={styles.row}
      ListHeaderComponent={
        <View
          style={styles.item}
          accessible
          accessibilityRole="button"
          accessibilityState={{ disabled: true }}
          accessibilityLabel="Your story"
        >
          <View style={styles.storyCircle}>
            <SymbolView
              name={{ ios: "plus", android: "add", web: "add" }}
              size={25}
              weight="semibold"
              tintColor="#3479c9"
            />
          </View>
          <Text style={[styles.name, styles.storyLabel]} numberOfLines={1}>
            Your story
          </Text>
        </View>
      }
      renderItem={({ item, index }) => (
        <Pressable
          testID={`profile-${item.id}`}
          accessibilityRole="button"
          accessibilityLabel={`View ${item.username}’s profile`}
          onPress={() => onSelect(item)}
          style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}
        >
          <LinearGradient
            colors={rings[index % rings.length]}
            start={{ x: 1, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={styles.ring}
          >
            <View style={styles.inset}>
              <Avatar profile={item} size={52} />
            </View>
          </LinearGradient>
          <Text style={styles.name} numberOfLines={1}>
            {item.username}
          </Text>
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    borderBottomColor: "#dedfe5",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  content: { paddingHorizontal: 12, paddingVertical: 13, gap: 4 },
  item: { width: 70, alignItems: "center", gap: 5 },
  storyCircle: {
    width: 56,
    height: 56,
    marginVertical: 2,
    borderRadius: 28,
    backgroundColor: "#eaf3ff",
    alignItems: "center",
    justifyContent: "center",
  },
  storyLabel: { color: "#606475" },
  ring: { padding: 2, borderRadius: 30 },
  inset: { padding: 2, borderRadius: 28, backgroundColor: "white" },
  name: { color: "#15141e", fontSize: 12, fontWeight: "500", maxWidth: "100%" },
  initial: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#eeedff",
  },
});
