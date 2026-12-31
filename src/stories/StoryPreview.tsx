import type { Photo } from "@/photos/picker";
import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import {
  AccessibilityInfo,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { maxStories } from "../../convex/model/photos";
import { RoundButton } from "./RoundButton";

type Props = {
  /** In the order they'll be shared. */
  chosen: readonly Photo[];
  /** How many stories the member can still add. */
  room: number;
  onCancel: () => void;
  onShare: (photos: readonly Photo[]) => void;
};

// Any larger, and there would be hardly any room for the photo.
const largest = 2;

/** The chosen photos as others will see them, before they're shared. */
export function StoryPreview({ chosen, room, onCancel, onShare }: Props) {
  const { top, bottom, left, right } = useSafeAreaInsets();
  const [photos, setPhotos] = useState(chosen);
  const [selected, setSelected] = useState(0);
  const count = photos.length;
  const isSeveral = count > 1;
  // It can change after they were chosen, as other stories are added or end.
  const extra = Math.max(0, count - room);
  function removeSelected() {
    setPhotos(photos.filter((_, i) => i !== selected));
    setSelected(Math.min(selected, count - 2));
    AccessibilityInfo.announceForAccessibility(
      `Photo removed, ${count - 1} left`,
    );
  }
  return (
    <Modal animationType="slide" onRequestClose={onCancel}>
      <StatusBar style="light" />
      <View
        style={[
          styles.page,
          {
            paddingTop: top + 10,
            paddingBottom: bottom + 14,
            paddingLeft: left + 14,
            paddingRight: right + 14,
          },
        ]}
      >
        <View style={styles.header}>
          <RoundButton
            testID="story-cancel"
            label={`Cancel, don’t share ${isSeveral ? "these photos" : "this photo"}`}
            icon="close"
            onPress={onCancel}
          />
          {isSeveral && (
            <>
              <Text
                testID="story-position"
                maxFontSizeMultiplier={largest}
                style={styles.position}
              >
                {selected + 1} of {count}
              </Text>
              <RoundButton
                testID="story-remove"
                label={`Remove photo ${selected + 1}`}
                icon="trash"
                onPress={removeSelected}
              />
            </>
          )}
        </View>
        <Image
          testID="story-chosen"
          accessible
          accessibilityLabel={
            isSeveral
              ? `Photo ${selected + 1} of ${count} you chose for your story`
              : "The photo you chose for your story"
          }
          source={photos[selected].uri}
          contentFit="contain"
          style={styles.photo}
        />
        {isSeveral && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.strip}
            contentContainerStyle={styles.thumbnails}
          >
            {photos.map(({ uri }, i) => (
              <Pressable
                key={uri}
                testID={`story-thumbnail-${i}`}
                accessibilityRole="button"
                accessibilityLabel={`Show photo ${i + 1} of ${count}`}
                accessibilityState={{ selected: i === selected }}
                onPress={() => setSelected(i)}
                style={[
                  styles.thumbnail,
                  i === selected && { borderColor: "white" },
                ]}
              >
                <Image
                  source={uri}
                  contentFit="cover"
                  style={styles.thumbnailPhoto}
                />
              </Pressable>
            ))}
          </ScrollView>
        )}
        <Pressable
          testID="story-share"
          accessibilityRole="button"
          accessibilityState={{ disabled: extra > 0 }}
          disabled={extra > 0}
          onPress={() => onShare(photos)}
          style={({ pressed }) => [
            styles.share,
            pressed && { opacity: 0.7 },
            extra > 0 && { opacity: 0.45 },
          ]}
        >
          <Text maxFontSizeMultiplier={largest} style={styles.label}>
            {isSeveral
              ? `Share ${count} photos to your story`
              : "Share to your story"}
          </Text>
        </Pressable>
        <Text
          testID="story-hint"
          maxFontSizeMultiplier={largest}
          accessibilityLiveRegion="polite"
          style={styles.hint}
        >
          {!extra
            ? `Your followers can see ${isSeveral ? "them" : "it"} for 24 hours.`
            : room
              ? `You can have ${maxStories} stories at a time, so there’s room for ${room} more. Remove ${extra === 1 ? "a photo" : `${extra} photos`} to share the rest.`
              : `You can have ${maxStories} stories at a time. Delete one, or wait until the oldest is a day old.`}
        </Text>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "black" },
  header: { flexDirection: "row", alignItems: "center", gap: 10 },
  position: {
    flex: 1,
    color: "white",
    fontSize: 16,
    fontWeight: "600",
    textAlign: "center",
  },
  photo: { flex: 1, marginVertical: 12 },
  strip: { flexGrow: 0, marginBottom: 14 },
  // In the middle while they fit.
  thumbnails: { flexGrow: 1, justifyContent: "center", gap: 8 },
  thumbnail: {
    borderWidth: 2,
    borderColor: "transparent",
    borderRadius: 10,
    padding: 2,
  },
  thumbnailPhoto: { width: 48, height: 48, borderRadius: 6 },
  share: {
    width: "100%",
    maxWidth: 420,
    minHeight: 50,
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: "#5954ff",
  },
  label: {
    color: "white",
    fontSize: 17,
    fontWeight: "700",
    textAlign: "center",
  },
  hint: {
    color: "#c5c6d0",
    fontSize: 14,
    textAlign: "center",
    marginTop: 10,
  },
});
