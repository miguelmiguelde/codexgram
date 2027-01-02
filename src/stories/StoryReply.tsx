import { SymbolView } from "expo-symbols";
import { useEffect, useRef, type ReactNode } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";

type Props = {
  username: string;
  value: string;
  isWriting: boolean;
  /** Android closes the keyboard for a dialog, which doesn't end the writing. */
  isBehindDialog: boolean;
  onChange: (text: string) => void;
  onWriting: (isWriting: boolean) => void;
  onSend: (text: string) => void;
  /** Next to the field while nothing is being written. */
  children?: ReactNode;
};

/** Writes to someone about the story of theirs that's open. Only they get it. */
export function StoryReply({
  username,
  value,
  isWriting,
  isBehindDialog,
  onChange,
  onWriting,
  onSend,
  children,
}: Props) {
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  /** A second tap can come before the field is empty. */
  const isSent = useRef(false);
  const text = value.trim();

  useEffect(() => {
    // Android's back button closes the keyboard, but leaves the field focused.
    // Then nothing would say that the story can go on.
    if (Platform.OS !== "android" || isBehindDialog) return;
    const subscription = Keyboard.addListener("keyboardDidHide", () =>
      input.current?.blur(),
    );
    return () => subscription.remove();
  }, [isBehindDialog]);

  function send() {
    if (!text || isSent.current) return;
    isSent.current = true;
    onSend(text);
    Keyboard.dismiss();
  }

  return (
    <>
      <TextInput
        ref={input}
        testID="story-reply"
        accessibilityLabel={`Reply to ${username}’s story`}
        accessibilityHint="Sent as a private message"
        placeholder="Reply…"
        placeholderTextColor="#ffffffd0"
        keyboardAppearance="dark"
        selectionColor="#aaa5ff"
        multiline
        maxLength={2000}
        value={value}
        onChangeText={(next) => {
          isSent.current = false;
          onChange(next);
        }}
        onFocus={() => onWriting(true)}
        onBlur={() => onWriting(false)}
        style={styles.input}
      />
      {isWriting || text ? (
        <View style={!text && styles.disabled}>
          <Pressable
            testID="story-reply-send"
            accessibilityRole="button"
            accessibilityLabel="Send reply"
            accessibilityState={{ disabled: !text }}
            disabled={!text}
            onPress={send}
            style={({ pressed }) => [styles.send, pressed && { opacity: 0.7 }]}
          >
            <SymbolView
              name={{
                ios: "arrow.up",
                android: "arrow_upward",
                web: "arrow_upward",
              }}
              size={22}
              weight="semibold"
              tintColor="white"
            />
          </Pressable>
        </View>
      ) : (
        children
      )}
    </>
  );
}

const styles = StyleSheet.create({
  input: {
    flex: 1,
    minHeight: 44,
    // A few lines, so that it also fits above the keyboard of a small screen.
    maxHeight: 108,
    paddingHorizontal: 17,
    paddingTop: 11,
    paddingBottom: 11,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "#ffffff80",
    backgroundColor: "#222226d9",
    color: "white",
    fontSize: 16,
  },
  disabled: { opacity: 0.5 },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#5149ff",
  },
});
