import { useShare } from "@/share/Share";
import { Image } from "expo-image";
import { Pressable, StyleSheet } from "react-native";
import type { Post } from "./posts";
import { usePostSave } from "./Saves";

type Props = {
  post: Post;
  /** On the Post screen, which can be open above the same post in Home. */
  detail?: boolean;
  size: number;
  padding?: number;
};

/**
 * A backend from before these existed doesn't say whether a post is saved, and
 * would refuse both.
 */
const isKnown = ({ saved }: { saved?: boolean }) => saved !== undefined;

/** Sends a post to someone in a message. */
export function ShareButton({ post, detail, size, padding }: Props) {
  const share = useShare();
  if (!isKnown(post)) return null;
  return (
    <Pressable
      testID={`${detail ? "detail-" : ""}share-${post.id}`}
      accessibilityRole="button"
      accessibilityLabel="Share"
      accessibilityHint="Sends this post in a message"
      hitSlop={hitSlop}
      onPress={() => share(post)}
      style={({ pressed }) => [
        styles.button,
        { paddingHorizontal: padding },
        pressed && styles.pressed,
      ]}
    >
      <Image
        source={require("../../assets/images/icons/share.svg")}
        style={{ width: size, height: size }}
      />
    </Pressable>
  );
}

/** Keeps a post under Saved on the member's own profile. Goes to the far right. */
export function SaveButton({ post, detail, size, padding }: Props) {
  const { saved, toggleSave } = usePostSave(post);
  if (!isKnown(post)) return null;
  return (
    <Pressable
      testID={`${detail ? "detail-" : ""}save-${post.id}`}
      accessibilityRole="button"
      accessibilityLabel={saved ? "Remove from saved" : "Save"}
      accessibilityState={{ selected: saved }}
      hitSlop={hitSlop}
      onPress={toggleSave}
      style={({ pressed }) => [
        styles.button,
        styles.right,
        { paddingHorizontal: padding },
        pressed && styles.pressed,
      ]}
    >
      <Image
        source={
          saved
            ? require("../../assets/images/icons/bookmark-filled.svg")
            : require("../../assets/images/icons/bookmark.svg")
        }
        style={{ width: size, height: size }}
      />
    </Pressable>
  );
}

// Up to 44 across.
const hitSlop = { left: 9, right: 9 };

const styles = StyleSheet.create({
  button: { minHeight: 44, justifyContent: "center", flexShrink: 0 },
  right: { marginLeft: "auto" },
  pressed: { opacity: 0.6 },
});
