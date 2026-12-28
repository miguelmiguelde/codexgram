import { useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { useReplies, type Comment, type Thread } from "./Comments";

type Props = {
  thread: Thread;
  renderRow: (row: Comment) => React.ReactNode;
};

/** A comment and its replies. Rows stay direct children, so they can be found. */
export function CommentThread({ thread, renderRow }: Props) {
  const [expanded, setExpanded] = useState(false);
  const { replies, hasEarlier, loading, loadMore } = useReplies(
    thread,
    expanded,
  );
  return (
    <>
      {renderRow(thread)}
      {hasEarlier && (
        <EarlierButton
          testID={`earlier-replies-${thread.id}`}
          label="View earlier replies"
          loading={loading}
          onPress={() => (expanded ? loadMore() : setExpanded(true))}
          reply
        />
      )}
      {replies.map(renderRow)}
    </>
  );
}

export function EarlierButton({
  testID,
  label,
  loading,
  onPress,
  reply,
}: {
  testID: string;
  label: string;
  loading?: boolean;
  onPress: () => void;
  reply?: boolean;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ busy: !!loading }}
      disabled={loading}
      hitSlop={5}
      onPress={onPress}
      style={[styles.button, reply && { marginLeft: 58 }]}
    >
      <Text style={styles.label}>{loading ? "Loading…" : label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { alignSelf: "flex-start", paddingVertical: 9, paddingRight: 12 },
  label: { fontSize: 14, fontWeight: "600", color: "#5149ee" },
});
