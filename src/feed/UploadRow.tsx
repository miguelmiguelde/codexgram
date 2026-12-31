import { Image } from "expo-image";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Upload } from "./publish-queue";

type Props = {
  upload: Pick<Upload, "photo" | "progress" | "error">;
  /** What it becomes. */
  kind?: "post" | "story";
  onRetry: () => void;
  onDiscard: () => void;
};

export function UploadRow({
  upload,
  kind = "post",
  onRetry,
  onDiscard,
}: Props) {
  const { photo, progress, error } = upload;
  return (
    <View style={styles.row} testID="upload-row">
      <Image source={photo.uri} style={styles.photo} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text accessibilityLiveRegion="polite" style={styles.title}>
          {error
            ? `Couldn’t share your ${kind}`
            : progress < 1
              ? "Uploading…"
              : "Finishing up…"}
        </Text>
        {error ? (
          <Text style={styles.detail}>{error}</Text>
        ) : (
          <View style={styles.track}>
            <View style={[styles.bar, { width: `${progress * 100}%` }]} />
          </View>
        )}
      </View>
      {error && (
        <>
          <Pressable
            testID="retry-upload"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onRetry}
          >
            <Text style={styles.link}>Retry</Text>
          </Pressable>
          <Pressable
            testID="discard-upload"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onDiscard}
          >
            <Text style={[styles.link, { color: "#606475" }]}>Discard</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#dedfe5",
  },
  photo: { width: 44, height: 44, borderRadius: 8 },
  title: { fontSize: 15, fontWeight: "600", color: "#15141e" },
  detail: { fontSize: 13, color: "#606475" },
  track: { height: 4, borderRadius: 2, backgroundColor: "#eeedff" },
  bar: { height: 4, borderRadius: 2, backgroundColor: "#5954ff" },
  link: { fontSize: 15, fontWeight: "600", color: "#5149ee" },
});
