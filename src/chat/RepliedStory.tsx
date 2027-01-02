import { Icon } from "@/Icon";
import { MemberPhoto } from "@/photos/MemberPhoto";
import type { RepliedStory } from "@/stories/replied-story";
import { StyleSheet, Text, View } from "react-native";

type Props = {
  /** Null once it's over or deleted, or can't be seen. */
  story: RepliedStory | null;
  /** Whose story it is. */
  title: string;
  outgoing: boolean;
  scale: number;
};

/** Above the text of a reply. It's read out as a part of the bubble. */
export function RepliedStoryCard({ story, title, outgoing, scale: s }: Props) {
  const color = outgoing ? "white" : "#101014";
  const photo = { width: 44 * s, height: 62 * s };
  return (
    <View
      testID={story ? `replied-story-${story.id}` : "story-unavailable"}
      style={[
        styles.card,
        {
          backgroundColor: outgoing ? "#0000002e" : "#0000000f",
          margin: 6 * s,
          marginBottom: 0,
          borderRadius: 14 * s,
          gap: 10 * s,
        },
      ]}
    >
      <View style={[styles.about, { paddingLeft: 12 * s, gap: 2 * s }]}>
        <Text
          numberOfLines={1}
          style={{ color, fontWeight: "700", fontSize: 15 * s }}
        >
          {title}
        </Text>
        <Text style={{ color, fontSize: 14 * s }}>
          {story ? (story.isVideo ? "Video" : "Photo") : "Story unavailable"}
        </Text>
      </View>
      {story ? (
        <MemberPhoto
          testID="replied-story-photo"
          source={story.photo}
          // Not kept on the phone, as it's only there for a day.
          cachePolicy="memory"
          contentFit="cover"
          style={[photo, { backgroundColor: "#d9dbe5" }]}
        />
      ) : (
        <View style={[styles.icon, { ...photo, width: 38 * s }]}>
          <Icon name="eye" size={20 * s} color={color} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", overflow: "hidden" },
  about: { flexShrink: 1, flexGrow: 1 },
  icon: { alignItems: "center", justifyContent: "center" },
});
