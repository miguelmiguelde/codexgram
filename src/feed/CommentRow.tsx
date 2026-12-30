import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar } from "./ProfileRow";
import type { Comment } from "./Comments";
import { useCommentLike } from "./Likes";
import { openProfile } from "./open-profile";
import { timeAgo } from "./time-ago";

type Props = {
  row: Comment;
  now: number;
  onReply: () => void;
  onOptions: (y: number) => void;
};

export function CommentRow({ row, now, onReply, onOptions }: Props) {
  const more = useRef<React.ComponentRef<typeof View>>(null);
  const { author } = row;
  const kind = row.parentId ? "reply" : "comment";
  if (!row.text) return <Text style={styles.deleted}>Comment deleted</Text>;
  return (
    <View
      testID={"entry-" + row.id}
      style={[styles.row, !!row.parentId && styles.reply]}
    >
      <Pressable
        testID={"comment-avatar-" + row.id}
        accessibilityRole="button"
        accessibilityLabel={`View ${author.username}’s profile`}
        onPress={() => openProfile(author)}
        style={{ alignSelf: "flex-start" }}
      >
        <Avatar profile={author} size={row.parentId ? 34 : 46} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <View style={styles.byline}>
          <Text
            testID={"comment-author-" + row.id}
            accessibilityRole="button"
            numberOfLines={1}
            onPress={() => openProfile(author)}
            style={styles.name}
          >
            {author.username}
          </Text>
          <Text style={styles.time}>{timeAgo(row.createdAt, now)}</Text>
        </View>
        <Text style={styles.body}>{row.text}</Text>
        <View style={styles.actions}>
          <Pressable
            testID={"reply-" + row.id}
            accessibilityRole="button"
            accessibilityLabel={"Reply to " + author.username}
            onPress={onReply}
            style={styles.action}
            hitSlop={5}
          >
            <Text style={styles.label}>Reply</Text>
          </Pressable>
          {hasLikes(row) && <CommentLike row={row} />}
        </View>
      </View>
      {author.own && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={"More options for your " + kind}
          testID={"options-" + row.id}
          style={styles.more}
          hitSlop={6}
          ref={more}
          onPress={() =>
            more.current?.measure((_x, _y, _width, height, _pageX, pageY) =>
              onOptions(pageY + height / 2),
            )
          }
        >
          <Image
            source={require("../../assets/images/home/more.png")}
            style={{ width: 21, height: 6 }}
            contentFit="contain"
          />
        </Pressable>
      )}
    </View>
  );
}

/** A backend from before comment likes leaves these out, whatever the types say. */
const hasLikes = ({ likes, liked }: Partial<Comment>) =>
  likes !== undefined && liked !== undefined;

function CommentLike({ row }: { row: Comment }) {
  const { liked, likes, toggleLike } = useCommentLike(row);
  const whose = `${row.author.username}’s ${row.parentId ? "reply" : "comment"}`;
  return (
    <Pressable
      testID={"like-comment-" + row.id}
      accessibilityRole="button"
      accessibilityLabel={`${liked ? "Unlike" : "Like"} ${whose}`}
      accessibilityState={{ selected: liked }}
      accessibilityValue={{ text: likes === 1 ? "1 like" : `${likes} likes` }}
      onPress={toggleLike}
      style={({ pressed }) => [styles.like, pressed && { opacity: 0.7 }]}
      hitSlop={{ top: 6, bottom: 6, right: 12 }}
    >
      {liked ? (
        <Image
          source={require("../../assets/images/explore/heart-filled.svg")}
          style={{ width: 17, height: 17 }}
        />
      ) : Platform.OS === "ios" ? (
        <SymbolView name="heart" size={17} tintColor="#606475" />
      ) : (
        // The same heart as Android's symbol. That one is drawn as text, which
        // grows with the system's text size and gets cut off.
        <Image
          source={require("../../assets/images/explore/heart-outline.svg")}
          style={{ width: 17, height: 17 }}
        />
      )}
      <Text style={[styles.label, styles.likes]}>{likes}</Text>
    </Pressable>
  );
}

type MenuProps = {
  y: number;
  row: Comment;
  dismiss: () => void;
  onEdit: () => void;
  onDelete: () => void;
};

export function CommentMenu({ y, row, dismiss, onEdit, onDelete }: MenuProps) {
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState(0);
  const [menuHeight, setMenuHeight] = useState(0);
  const bottom = height - insets.bottom - 8;
  const preferred =
    y + 16 + menuHeight <= bottom ? y + 16 : y - 16 - menuHeight;
  const top = Math.max(
    insets.top + 8,
    Math.min(preferred, bottom - menuHeight),
  );
  const kind = row.parentId ? "reply" : "comment";
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        dismiss();
        return true;
      },
    );
    return () => subscription.remove();
  }, [dismiss]);
  return (
    <View
      style={StyleSheet.absoluteFill}
      accessibilityViewIsModal
      onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
    >
      <Pressable
        accessibilityLabel="Dismiss menu"
        style={StyleSheet.absoluteFill}
        onPress={dismiss}
      />
      <View
        onLayout={({ nativeEvent }) => setMenuHeight(nativeEvent.layout.height)}
        style={[styles.menu, { top, opacity: height && menuHeight ? 1 : 0 }]}
      >
        <Pressable
          accessibilityRole="button"
          testID="edit-comment"
          style={styles.option}
          onPress={() => {
            dismiss();
            onEdit();
          }}
        >
          <SymbolView
            name={{ ios: "pencil", android: "edit", web: "edit" }}
            size={18}
            tintColor="#15141e"
          />
          <Text style={styles.body}>Edit {kind}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          testID="delete-comment"
          style={styles.option}
          onPress={() => {
            dismiss();
            onDelete();
          }}
        >
          <SymbolView
            name={{ ios: "trash", android: "delete", web: "delete" }}
            size={18}
            tintColor="#e5193c"
          />
          <Text style={[styles.body, { color: "#e5193c" }]}>Delete {kind}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 12, paddingTop: 13 },
  reply: { marginLeft: 58, gap: 10 },
  byline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  name: { fontSize: 16, fontWeight: "700", color: "#15141e", flexShrink: 1 },
  time: { fontSize: 13, color: "#686d80", fontWeight: "500" },
  body: { fontSize: 16, lineHeight: 22, color: "#15141e", marginTop: 2 },
  deleted: { color: "#606475", fontSize: 15, marginTop: 16, marginLeft: 58 },
  label: { fontSize: 14, fontWeight: "600", color: "#606475" },
  actions: { flexDirection: "row", alignItems: "center" },
  like: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  // Equal-width digits, so a changing count doesn't move.
  likes: { fontVariant: ["tabular-nums"] },
  action: { alignSelf: "flex-start", paddingVertical: 7, paddingRight: 12 },
  more: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -7,
    marginRight: -5,
  },
  menu: {
    position: "absolute",
    right: 16,
    backgroundColor: "white",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 3,
    boxShadow: "0 3px 16px #14142b30",
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 46,
  },
});
