import { Image } from "expo-image";
import type { Photo } from "@/photos/picker";
import { isVideo } from "@/video/asset";
import { LocalVideo, useCover } from "@/video/LocalMedia";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export type Sheet =
  { type: "create"; photo: Photo } | { type: "activity" };

type Props = {
  sheet: Sheet;
  onClose: () => void;
  onSubmit?: (text: string) => void;
};

function Cover() {
  useCover();
  return null;
}

export function FeedSheet({ sheet, onClose, onSubmit }: Props) {
  const [value, setValue] = useState("");
  const { bottom } = useSafeAreaInsets();
  const creating = sheet.type === "create";

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        // Not "height": that sizes the sheet from its first layout, which Android
        // may do without the system bars. With a low keyboard, as above a
        // hardware one, it then switches between two heights forever.
        behavior="padding"
      >
        <Pressable
          onPress={onClose}
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Dismiss"
        />
        <View style={[styles.sheet, { paddingBottom: bottom + 16 }]}>
          {/* Android measures the keyboard from above its navigation bar, so
              a low one lifts the sheet by that bar. This is behind it then. */}
          {Platform.OS === "android" && (
            <View style={[styles.below, { height: bottom, bottom: -bottom }]} />
          )}
          <View style={styles.row}>
            <Text style={styles.title}>
              {creating ? "New post" : "Activity"}
            </Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              hitSlop={10}
            >
              <Text style={styles.link}>Close</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ gap: 18 }}>
            {sheet.type === "activity" && <Text>No new activity.</Text>}
            {creating && (
              <>
                <Cover />
                {isVideo(sheet.photo) ? (
                  <LocalVideo
                    photo={sheet.photo}
                    testID="post-video"
                    accessibilityLabel="The video you chose"
                    style={styles.video}
                  />
                ) : (
                  <Image
                    testID="post-photo"
                    accessible
                    accessibilityLabel="The photo you chose"
                    source={sheet.photo.uri}
                    contentFit="contain"
                    style={{ height: 200 }}
                  />
                )}
              </>
            )}
          </ScrollView>
          {sheet.type !== "activity" && (
            <View style={styles.row}>
              <TextInput
                style={styles.input}
                value={value}
                onChangeText={setValue}
                maxLength={500}
                placeholder="Write a caption…"
                placeholderTextColor="#666879"
              />
              <Pressable
                testID="share-post"
                onPress={() => onSubmit?.(value.trim())}
                accessibilityRole="button"
                hitSlop={8}
              >
                <Text style={styles.link}>Share</Text>
              </Pressable>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  video: {
    height: 260,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "black",
  },
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0005" },
  sheet: {
    backgroundColor: "white",
    padding: 20,
    gap: 20,
    maxHeight: "75%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  below: {
    position: "absolute",
    left: 0,
    right: 0,
    backgroundColor: "white",
  },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { fontSize: 22, fontWeight: "700", flex: 1 },
  link: { color: "#5149ee", fontWeight: "600", fontSize: 16 },
  input: {
    flex: 1,
    backgroundColor: "#f3f3f6",
    padding: 14,
    borderRadius: 20,
    fontSize: 16,
    color: "black",
  },
});
