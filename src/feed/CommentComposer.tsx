import { SymbolView } from "expo-symbols";
import { type Ref, useImperativeHandle, useRef, useState } from "react";
import {
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Avatar } from "./ProfileRow";
import { showError } from "@/show-error";
import type { Person } from "./profiles";
import type { Comment } from "./Comments";

type Mode = { type: "edit" | "reply"; row: Comment };
export type ComposerHandle = {
  focused: () => boolean;
  target: () => string | undefined;
  start: (mode: Mode) => void;
  cancelIfTarget: (id: string) => void;
};
type Props = {
  viewer: Person;
  ref: Ref<ComposerHandle>;
  onSend: (text: string, mode?: Mode) => Promise<void>;
};
export function CommentComposer({ viewer, ref, onSend }: Props) {
  const [value, setValue] = useState("");
  const [mode, setMode] = useState<Mode>();
  const [busy, setBusy] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const draft = useRef("");
  function reset() {
    setMode(undefined);
    setValue(draft.current);
    draft.current = "";
    Keyboard.dismiss();
  }
  useImperativeHandle(ref, () => ({
    focused: () => !!input.current?.isFocused(),
    target: () => mode?.row.id,
    start(next) {
      if (!mode) draft.current = value;
      setMode(next);
      setValue(
        next.type === "edit"
          ? next.row.text
          : next.row.parentId
            ? "@" + next.row.author.username + " "
            : "",
      );
      requestAnimationFrame(() => input.current?.focus());
    },
    cancelIfTarget(id) {
      if (mode?.row.id === id) reset();
    },
  }));
  const target = mode?.type === "reply" ? mode.row.author : undefined;
  const disabled =
    busy ||
    !value.trim() ||
    (!!target &&
      !!mode?.row.parentId &&
      value.trim() === "@" + target.username);
  async function submit() {
    if (disabled) return;
    setBusy(true);
    try {
      await onSend(value.trim(), mode);
      reset();
    } catch (error) {
      // The text stays in the box so it can be sent again.
      showError("Couldn’t save your comment", error);
    }
    setBusy(false);
  }
  return (
    <View style={styles.bar}>
      {mode && (
        <View style={styles.mode}>
          <Text numberOfLines={1} style={styles.label}>
            {mode.type === "edit"
              ? "Editing " + (mode.row.parentId ? "reply" : "comment")
              : "Replying to " + target?.username}
          </Text>
          <Pressable
            testID="cancel-comment"
            accessibilityRole="button"
            hitSlop={8}
            onPress={reset}
          >
            <Text style={{ color: "#5149ee", fontWeight: "600" }}>Cancel</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.row}>
        <Avatar profile={viewer} size={40} />
        <TextInput
          ref={input}
          testID="comment-input"
          accessibilityLabel="Comment text"
          placeholder={
            mode?.type === "reply" ? "Write a reply…" : "Add a comment…"
          }
          placeholderTextColor="#666b80"
          style={styles.input}
          multiline
          maxLength={500}
          editable={!busy}
          value={value}
          onChangeText={setValue}
        />
        <Pressable
          accessibilityRole="button"
          testID="send-comment"
          accessibilityLabel={
            mode?.type === "edit"
              ? "Save changes"
              : mode
                ? "Send reply"
                : "Send comment"
          }
          disabled={disabled}
          style={({ pressed }) => [styles.send, (pressed || busy) && { opacity: 0.7 }]}
          onPress={submit}
        >
          <SymbolView
            name={{
              ios: "arrow.up",
              android: "arrow_upward",
              web: "arrow_upward",
            }}
            size={23}
            weight="semibold"
            tintColor="white"
          />
        </Pressable>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#d2d5e0",
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: "white",
  },
  row: { flexDirection: "row", gap: 10, alignItems: "center" },
  mode: { flexDirection: "row", gap: 10, marginBottom: 10 },
  label: { flex: 1, color: "#606475", fontWeight: "500" },
  input: {
    flex: 1,
    fontSize: 16,
    color: "#15141e",
    backgroundColor: "#f8f8fb",
    borderWidth: 1,
    borderColor: "#d8dbe6",
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    minHeight: 42,
    maxHeight: 108,
  },
  send: {
    height: 42,
    width: 42,
    borderRadius: 21,
    backgroundColor: "#5149ff",
    alignItems: "center",
    justifyContent: "center",
  },
});
