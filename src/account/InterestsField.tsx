import { Icon } from "@/Icon";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { maxInterests } from "../../convex/model/interests";
import {
  commit,
  edit,
  remove,
  withTyped,
  type InterestsDraft,
} from "./interests-draft";

type Props = {
  draft: InterestsDraft;
  onChange: (change: (draft: InterestsDraft) => InterestsDraft) => void;
  disabled: boolean;
  /** The size of the screen it's on, against its design. */
  scale: number;
};

export function InterestsField({ draft, onChange, disabled, scale: s }: Props) {
  const { interests, text, editing } = draft;
  const { problem } = withTyped(draft);
  const [focused, setFocused] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (editing !== undefined) input.current?.focus();
  }, [editing]);
  // There's no room for another, and nothing left in the field to correct.
  const full =
    interests.length >= maxInterests && editing === undefined && !text;
  const small = { fontSize: 14.5 * s, lineHeight: 19 * s };
  return (
    <View style={{ marginBottom: 38 * s }}>
      <Text
        style={{
          fontSize: 18.5 * s,
          lineHeight: 24 * s,
          fontWeight: "700",
          color: ink,
        }}
      >
        Interests
      </Text>
      {!!interests.length && (
        <View style={[styles.list, { gap: 8 * s, marginTop: 8 * s }]}>
          {interests.map((interest, index) => {
            const active = index === editing;
            const color = active ? "white" : accent;
            return (
              <View
                key={interest}
                style={[styles.pill, active && { backgroundColor: accent }]}
              >
                <Pressable
                  testID={"edit-interest-" + interest}
                  accessibilityRole="button"
                  accessibilityLabel={"Edit interest " + interest}
                  accessibilityState={{ disabled, selected: active }}
                  disabled={disabled}
                  hitSlop={{ top: 4, bottom: 4 }}
                  onPress={() => onChange((current) => edit(current, index))}
                  style={styles.word}
                >
                  <Text
                    numberOfLines={1}
                    style={{ color, fontSize: 16 * s, fontWeight: "600" }}
                  >
                    #{interest}
                  </Text>
                </Pressable>
                <Pressable
                  testID={"remove-interest-" + interest}
                  accessibilityRole="button"
                  accessibilityLabel={"Remove interest " + interest}
                  accessibilityState={{ disabled }}
                  disabled={disabled}
                  hitSlop={{ top: 4, bottom: 4, right: 4 }}
                  onPress={() => onChange((current) => remove(current, index))}
                  style={styles.remove}
                >
                  <Icon name="close" size={14} color={color} />
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
      {/* Above the field, as the keyboard covers what's below it. */}
      <View style={[styles.hint, { marginTop: 5 * s }]}>
        <Text
          accessibilityLiveRegion="polite"
          style={[small, { flex: 1, color: problem ? red : muted }]}
        >
          {problem ??
            (interests.length
              ? "Tap an interest to change it."
              : "Things you like, such as photography or coffee.")}
        </Text>
        <Text
          accessibilityLabel={`${interests.length} of ${maxInterests} interests`}
          style={[small, { color: muted }]}
        >
          {interests.length} / {maxInterests}
        </Text>
      </View>
      {!full && (
        <View
          style={[
            styles.box,
            {
              marginTop: 8 * s,
              minHeight: 46 * s,
              borderColor: focused ? accent : "#d4d8e3",
            },
          ]}
        >
          <View style={[styles.hash, { width: 57 * s, minHeight: 25 * s }]}>
            <Text style={{ fontSize: 21 * s, color: "#44495f" }}>#</Text>
          </View>
          <TextInput
            ref={input}
            testID="edit-interests"
            accessibilityLabel={
              editing === undefined
                ? "Add an interest"
                : "Change interest " + interests[editing]
            }
            editable={!disabled}
            value={text}
            onChangeText={(value) =>
              onChange((current) => ({ ...current, text: value }))
            }
            onSubmitEditing={() => onChange(commit)}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              onChange(commit);
            }}
            // No `maxLength`, which would cut a pasted list short without a word.
            autoCapitalize="none"
            autoCorrect={false}
            submitBehavior="submit"
            returnKeyType="done"
            style={{
              flex: 1,
              height: 44 * s,
              paddingHorizontal: 16 * s,
              paddingVertical: 0,
              fontSize: 20 * s,
              color: ink,
            }}
          />
          {!!text && (
            <Pressable
              testID="add-interest"
              accessibilityRole="button"
              accessibilityState={{ disabled: disabled || !!problem }}
              disabled={disabled || !!problem}
              onPress={() => onChange(commit)}
              style={[styles.add, !!problem && { opacity: 0.45 }]}
            >
              <Text
                style={{ color: accent, fontSize: 17 * s, fontWeight: "700" }}
              >
                {editing === undefined ? "Add" : "Update"}
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const ink = "#11111e";
const muted = "#525770";
const accent = "#4e53f5";
const red = "#bb203b";

const styles = StyleSheet.create({
  list: { flexDirection: "row", flexWrap: "wrap" },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: "100%",
    borderRadius: 99,
    backgroundColor: "#eeedff",
  },
  word: {
    flexShrink: 1,
    minHeight: 36,
    justifyContent: "center",
    paddingLeft: 14,
    paddingRight: 4,
  },
  remove: {
    width: 34,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
    paddingRight: 4,
  },
  box: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 13,
    backgroundColor: "#f7f8fa",
  },
  hash: {
    alignItems: "center",
    justifyContent: "center",
    borderRightWidth: 1,
    borderRightColor: "#d4d8e3",
  },
  add: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  hint: { flexDirection: "row", gap: 12 },
});
