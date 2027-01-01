import { UploadRow } from "@/feed/UploadRow";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { isVideo, wordFor } from "@/video/asset";
import { LocalThumbnail } from "@/video/LocalMedia";
import { canCancel, canRetry, isStuck, type StoryBatch } from "./story-queue";

type Props = {
  batch: StoryBatch;
  onRetry: () => void;
  /** Gives up one photo, or all that are left. */
  onDiscard: (itemKey?: string) => void;
};

/** How far a batch is, and what to do about photos that failed. */
export function StoryUploadRow({ batch, onRetry, onDiscard }: Props) {
  const { photos, items, shared } = batch;
  if (photos.length === 1)
    return (
      <UploadRow
        upload={{
          ...items[0],
          isCreating: items[0].status === "publishing",
        }}
        kind="story"
        onRetry={onRetry}
        onDiscard={() => onDiscard()}
      />
    );
  const total = shared + items.length;
  const failed = items.filter(({ status }) => status === "failed").length;
  const waiting = items.length - failed;
  const [first] = items;
  const sent = items.reduce((sum, { progress }) => sum + progress, shared);
  const stuck = isStuck(batch);
  const isFinishing = !canCancel(batch);
  const { one, many } = wordFor(photos);
  return (
    <View style={styles.row} testID="batch-row">
      <LocalThumbnail photo={first.photo} style={styles.photo} />
      <View style={styles.content}>
        <Text accessibilityLiveRegion="polite" style={styles.title}>
          {stuck
            ? `Couldn’t share ${failed} of ${total} ${many}`
            : isFinishing
              ? "Finishing up…"
              : `Sharing ${shared + 1} of ${total}…`}
        </Text>
        {stuck ? (
          <Text style={styles.detail}>
            {first.error}
            {waiting > 0 &&
              ` ${waiting === 1 ? `The next ${one} is` : `The next ${waiting} ${many} are`} waiting for this one.`}
          </Text>
        ) : (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={`Sharing your ${many}`}
            accessibilityValue={{
              min: 0,
              max: 100,
              now: Math.round((sent / total) * 100),
            }}
            style={styles.track}
          >
            <View style={[styles.bar, { width: `${(sent / total) * 100}%` }]} />
          </View>
        )}
        <View style={styles.actions}>
          {stuck && (
            <>
              {canRetry(batch) && (
                <Action testID="batch-retry" label="Retry" onPress={onRetry} />
              )}
              {items.length > 1 && (
                <Action
                  testID="batch-skip"
                  label={`Skip this ${isVideo(first.photo) ? "video" : "photo"}`}
                  onPress={() => onDiscard(first.key)}
                />
              )}
            </>
          )}
          {!isFinishing && (
            <Action
              testID="batch-cancel"
              label={stuck ? "Discard all" : "Cancel"}
              hint={
                shared
                  ? `${many[0].toUpperCase()}${many.slice(1)} you already shared stay.`
                  : undefined
              }
              isQuiet
              onPress={() => onDiscard()}
            />
          )}
        </View>
      </View>
    </View>
  );
}

function Action({
  testID,
  label,
  hint,
  isQuiet,
  onPress,
}: {
  testID: string;
  label: string;
  hint?: string;
  isQuiet?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
    >
      <Text style={[styles.link, isQuiet && { color: "#606475" }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: 14,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#dedfe5",
  },
  photo: { width: 44, height: 44, borderRadius: 8 },
  content: { flex: 1, gap: 6 },
  title: { fontSize: 15, fontWeight: "600", color: "#15141e" },
  detail: { fontSize: 13, color: "#606475" },
  track: { height: 4, borderRadius: 2, backgroundColor: "#eeedff" },
  bar: { height: 4, borderRadius: 2, backgroundColor: "#5954ff" },
  // Below each other if they don't fit, as with large text.
  // As high without any, so that nothing below moves for just a moment.
  actions: {
    minHeight: 44,
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 22,
  },
  action: { minHeight: 44, justifyContent: "center" },
  link: { fontSize: 15, fontWeight: "600", color: "#5149ee" },
});
