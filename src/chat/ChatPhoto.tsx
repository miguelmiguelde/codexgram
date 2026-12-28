import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useMemberPhoto } from "@/photos/MemberPhoto";

export type BubblePhoto = {
  ratio: number;
  /** The file on this phone, for a photo sent from it. */
  uri?: string;
  /** Called when that file can't be shown any more. */
  onMissing?: () => void;
  /** The delivered message to load the photo from. */
  messageId?: string;
  /** Which of its photos this is. It keeps this when others are deleted. */
  position: number;
  /** Set while uploading. */
  progress?: number;
};

type Props = {
  photo: BubblePhoto;
  width: number;
  /** Follows from the photo's shape if it's left out. */
  height?: number;
  accessibilityLabel: string;
  accessibilityHint?: string;
  onPress: () => void;
  onLongPress?: () => void;
};

/** A photo inside a chat bubble. */
export function ChatPhoto({
  photo,
  width,
  height,
  accessibilityLabel,
  accessibilityHint,
  onPress,
  onLongPress,
}: Props) {
  const { ratio, uri, onMissing, messageId, position, progress } = photo;
  const remote = useMemberPhoto(
    uri || !messageId
      ? undefined
      : `/chat-photos/${messageId}/thumbnail/${position}`,
  );
  return (
    <Pressable
      testID={`chat-photo-${messageId ?? "sending"}${position ? `-${position}` : ""}`}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={remote.failed ? remote.retry : onPress}
      onLongPress={onLongPress}
      // Very tall and very wide photos are cropped here, not full screen.
      style={{
        width,
        height: height ?? width / Math.min(Math.max(ratio, 0.7), 1.8),
        overflow: "hidden",
      }}
    >
      {!remote.failed && (
        <Image
          source={uri ?? remote.source}
          onError={uri ? onMissing : remote.onError}
          // Phones ignore the response's no-store, so never on disk.
          cachePolicy="memory"
          transition={uri ? 0 : 120}
          style={StyleSheet.absoluteFill}
        />
      )}
      {remote.failed && (
        <View style={styles.overlay}>
          <SymbolView
            name={{
              ios: "arrow.clockwise",
              android: "refresh",
              web: "refresh",
            }}
            size={24}
            tintColor="#585b70"
          />
          <Text style={styles.failed}>Tap to load photo</Text>
        </View>
      )}
      {progress !== undefined && (
        <View style={[styles.overlay, styles.dim]}>
          <View testID="photo-progress" style={styles.track}>
            <View style={[styles.bar, { width: `${progress * 100}%` }]} />
          </View>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#dedfe9",
  },
  dim: { backgroundColor: "#0006" },
  failed: { fontSize: 14, color: "#585b70" },
  track: {
    width: "60%",
    height: 5,
    borderRadius: 3,
    overflow: "hidden",
    backgroundColor: "#fff6",
  },
  bar: { height: 5, backgroundColor: "white" },
});
