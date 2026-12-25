import { maya, useConversation, type Message } from "@/chat/Conversation";
import { Avatar } from "@/feed/ProfileRow";
import { useFeedSession } from "@/feed/FeedSession";
import type { Profile } from "@/feed/profiles";
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useRef, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

const indigo = "#5652ff";

function Bubble({
  message,
  scale: s,
  viewer,
}: {
  message: Message;
  scale: number;
  viewer: Profile;
}) {
  const { outgoing, text, time } = message;
  const size = 44 * s;
  return (
    <View
      style={[
        styles.message,
        { alignItems: outgoing ? "flex-end" : "flex-start" },
      ]}
    >
      <View
        style={[
          styles.pair,
          { flexDirection: outgoing ? "row-reverse" : "row", gap: 7 * s },
        ]}
      >
        <Avatar profile={outgoing ? viewer : maya} size={size} />
        <View
          style={{
            maxWidth: outgoing ? "66%" : "72%",
            backgroundColor: outgoing ? indigo : "#ececf1",
            borderRadius: 20 * s,
            paddingHorizontal: outgoing ? 17 * s : 15 * s,
            paddingVertical: 10 * s,
          }}
        >
          <Text
            style={{
              fontSize: 18 * s,
              lineHeight: 22 * s,
              letterSpacing: -0.2 * s,
              color: outgoing ? "white" : "#101014",
            }}
          >
            {text}
          </Text>
        </View>
      </View>
      <Text
        style={{
          fontSize: 14 * s,
          color: "#585b70",
          marginTop: 5 * s,
          marginHorizontal: 55 * s,
        }}
      >
        {time}
      </Text>
    </View>
  );
}

export default function Chat() {
  const { viewer } = useFeedSession();
  const { messages, send } = useConversation();
  const { width } = useWindowDimensions();
  const s = Math.max(0.87, Math.min(width / 426, 1.12));
  const list = useRef<FlatList<Message>>(null);
  const [draft, setDraft] = useState("");
  const disabled = !draft.trim();
  function submit() {
    if (disabled) return;
    send(draft);
    setDraft("");
    list.current?.scrollToOffset({ offset: 0, animated: true });
  }
  return (
    <SafeAreaView style={styles.page}>
      <KeyboardAvoidingView
        style={styles.page}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View
          style={[styles.header, { marginHorizontal: 13 * s, height: 68 * s }]}
        >
          <Pressable
            testID="chat-back"
            accessibilityLabel="Back to messages"
            accessibilityRole="button"
            hitSlop={8}
            style={styles.back}
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/messages")
            }
          >
            <SymbolView
              name={{
                ios: "chevron.left",
                android: "arrow_back_ios_new",
                web: "arrow_back_ios_new",
              }}
              size={25 * s}
              weight="medium"
              tintColor="#101017"
            />
          </Pressable>
          <Avatar profile={maya} size={52 * s} />
          <Text
            accessibilityRole="header"
            style={{
              fontSize: 24 * s,
              fontWeight: "700",
              color: "#101017",
              marginLeft: 11 * s,
            }}
          >
            {maya.username}
          </Text>
        </View>
        <FlatList
          ref={list}
          testID="chat-history"
          inverted
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <Bubble viewer={viewer} message={item} scale={s} />
          )}
          ListFooterComponent={
            <Text
              style={[
                styles.day,
                { fontSize: 19 * s, paddingVertical: 17 * s },
              ]}
            >
              Today · Local preview
            </Text>
          }
          contentContainerStyle={{
            paddingHorizontal: 13 * s,
            flexGrow: 1,
            justifyContent: "flex-start",
          }}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1 }}
        />
        <View
          style={[
            styles.composer,
            { paddingHorizontal: 13 * s, paddingVertical: 11 * s },
          ]}
        >
          <TextInput
            testID="chat-input"
            accessibilityLabel={"Message " + maya.username}
            multiline
            maxLength={2000}
            placeholder={"Message " + maya.username + "…"}
            placeholderTextColor="#595d70"
            value={draft}
            onChangeText={setDraft}
            style={[
              styles.input,
              {
                fontSize: 18 * s,
                minHeight: 46 * s,
                paddingHorizontal: 17 * s,
              },
            ]}
          />
          <Pressable
            testID="chat-send"
            accessibilityLabel="Send message"
            accessibilityRole="button"
            disabled={disabled}
            onPress={submit}
            hitSlop={5}
            style={({ pressed }) => [
              styles.send,
              {
                width: Math.max(44, 46 * s),
                height: Math.max(44, 46 * s),
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <SymbolView
              name={{ ios: "paperplane.fill", android: "send", web: "send" }}
              size={23 * s}
              tintColor="white"
              style={
                Platform.OS === "ios"
                  ? { transform: [{ rotate: "45deg" }] }
                  : undefined
              }
            />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "white" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#d8dbe6",
  },
  back: {
    width: 44,
    marginLeft: -9,
    marginRight: 10,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  day: { textAlign: "center", color: "#585b70", fontWeight: "500" },
  message: { marginBottom: 19 },
  pair: { width: "100%", alignItems: "center" },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#d8dbe6",
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#dedfe9",
    borderRadius: 24,
    backgroundColor: "#f5f5f8",
    color: "#101017",
    paddingTop: 10,
    paddingBottom: 10,
    maxHeight: 118,
  },
  send: {
    borderRadius: 30,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: indigo,
  },
});
