import { Image } from "expo-image";
import type { ImagePickerAsset } from "expo-image-picker";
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
  { type: "create"; photo: ImagePickerAsset } | { type: "activity" };

type Props = {
  sheet: Sheet;
  onClose: () => void;
  onSubmit?: (text: string) => void;
};

export function FeedSheet({ sheet, onClose, onSubmit }: Props) {
  const [value, setValue] = useState("");
  const { bottom } = useSafeAreaInsets();
  const creating = sheet.type === "create";

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable
          onPress={onClose}
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Dismiss"
        />
        <View style={[styles.sheet, { paddingBottom: bottom + 16 }]}>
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
                <Image
                  source={sheet.photo.uri}
                  contentFit="contain"
                  style={{ height: 200 }}
                />
                <Text>Only visible on this device for this session.</Text>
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
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0005" },
  sheet: {
    backgroundColor: "white",
    padding: 20,
    gap: 20,
    maxHeight: "75%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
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
