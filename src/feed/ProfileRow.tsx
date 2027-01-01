import { Icon } from "@/Icon";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { LinearGradient } from "expo-linear-gradient";
import { useState, type ReactNode } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { StripStories } from "@/stories/Stories";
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
          // It's part of the picture, whose size is fixed.
          allowFontScaling={false}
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
  stories: StripStories;
  onSelect: (profile: Profile) => void;
  onEndReached: () => void;
};

/** Stories of followed members first, then everyone else the member follows. */
export function ProfileRow({
  profiles,
  stories,
  onSelect,
  onEndReached,
}: Props) {
  const { people, open } = stories;
  const withStories = new Set(people.map(({ profile }) => profile.id));
  const rest = profiles.filter(({ id }) => !withStories.has(id));
  return (
    <FlatList
      horizontal
      testID="following-row"
      data={[...people, ...rest.map((profile) => ({ profile, unseen: null }))]}
      onEndReached={onEndReached}
      keyExtractor={({ profile }) => profile.id}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.content}
      style={styles.row}
      ListHeaderComponent={<YourStory stories={stories} />}
      renderItem={({ item: { profile, unseen }, index }) => (
        <Pressable
          testID={`profile-${profile.id}`}
          accessibilityRole="button"
          accessibilityLabel={
            unseen === null
              ? `View ${profile.username}’s profile`
              : `${profile.username}’s story, ${unseen ? "new" : "already seen"}`
          }
          onPress={() =>
            unseen === null ? onSelect(profile) : open(profile.id)
          }
          style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}
        >
          <Ring
            colors={
              unseen === null
                ? none
                : unseen
                  ? rings[index % rings.length]
                  : seen
            }
          >
            <Avatar profile={profile} size={52} />
          </Ring>
          <Text
            style={styles.name}
            numberOfLines={1}
            maxFontSizeMultiplier={largest}
          >
            {profile.username}
          </Text>
        </Pressable>
      )}
    />
  );
}

/** Opens the member's own stories, with a button to add another. */
function YourStory({ stories }: { stories: StripStories }) {
  const { isSupported, own, viewer, open, add } = stories;
  if (!viewer.id || !own)
    return (
      <Pressable
        testID="add-story"
        style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityState={{ disabled: !isSupported }}
        accessibilityLabel="Your story, add a photo"
        disabled={!isSupported}
        onPress={add}
      >
        <View style={styles.storyCircle}>
          <Icon name="plus" size={25} color="#3479c9" />
        </View>
        <Text
          style={[styles.name, styles.storyLabel]}
          numberOfLines={1}
          maxFontSizeMultiplier={largest}
        >
          Your story
        </Text>
      </Pressable>
    );
  const { id } = viewer;
  return (
    <View style={styles.wide}>
      <Pressable
        testID="own-story"
        accessibilityRole="button"
        accessibilityLabel={`Your story, ${own} ${own === 1 ? "photo or video" : "photos or videos"}`}
        onPress={() => open(id)}
        style={({ pressed }) => [styles.own, pressed && { opacity: 0.7 }]}
      >
        <Ring colors={rings[0]}>
          <Avatar profile={viewer} size={52} />
        </Ring>
        <Text
          style={styles.name}
          numberOfLines={1}
          maxFontSizeMultiplier={largest}
        >
          Your story
        </Text>
      </Pressable>
      <Pressable
        testID="add-story"
        accessibilityRole="button"
        accessibilityLabel="Add to your story"
        onPress={add}
        style={styles.add}
      >
        <View style={styles.badge}>
          <Icon name="plus" size={14} color="white" />
        </View>
      </Pressable>
    </View>
  );
}

// Names have little room below the pictures. Larger, only a letter would fit.
const largest = 1.5;
const none = ["transparent", "transparent"] as const;
const seen = ["#c9cbd6", "#c9cbd6"] as const;

function Ring({
  colors,
  children,
}: {
  colors: readonly [string, string, ...string[]];
  children: ReactNode;
}) {
  return (
    <LinearGradient
      colors={colors}
      start={{ x: 1, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={styles.ring}
    >
      <View style={styles.inset}>{children}</View>
    </LinearGradient>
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
  // With room for the button beside the picture, which opens the stories.
  wide: { width: 80 },
  own: { alignItems: "center", gap: 5, width: 70 },
  // Bigger than what it shows, to be easy to hit. Not over the middle.
  add: {
    position: "absolute",
    top: 32,
    left: 44,
    width: 36,
    height: 44,
    paddingTop: 7,
  },
  badge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: "white",
    backgroundColor: "#5954ff",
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
