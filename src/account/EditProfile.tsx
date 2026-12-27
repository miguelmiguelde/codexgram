import { showError } from "@/show-error";
import { pickPhoto, type Photo } from "@/photos/picker";
import { useSessionState } from "@/session/ConvexSession";
import { useConvexConnectionState, useQuery } from "convex/react";
import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar } from "@/feed/ProfileRow";
import { usernameProblem } from "./names";
import { api } from "../../convex/_generated/api";

export type Details = {
  name: string;
  username: string;
  bio: string;
  avatar?: string;
};

type Props = {
  profile: Details;
  /** One chosen just before Android closed the app. */
  recovered?: Photo;
  onSave: (profile: Details, photo?: Photo) => Promise<void>;
  onClose: () => void;
};

const fields = [
  {
    key: "username",
    label: "Username",
    icon: { ios: "at", android: "alternate_email", web: "alternate_email" },
    hint: "Your unique name on Codexgram.",
  },
  {
    key: "name",
    label: "Display name",
    icon: { ios: "person", android: "person", web: "person" },
    hint: "The name people see on your profile.",
  },
  {
    key: "bio",
    label: "Bio",
    icon: {
      ios: "text.alignleft",
      android: "format_align_left",
      web: "format_align_left",
    },
    hint: "Tell people a little about yourself.",
  },
] as const;
const ink = "#11111e";
const muted = "#525770";
const accent = "#4e53f5";
const green = "#008a25";
const red = "#bb203b";
const bioLimit = 150;

export function EditProfile({ profile, recovered, onSave, onClose }: Props) {
  const { width } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const s = Math.min(width, 500) / 426;
  const [draft, setDraft] = useState(profile);
  const [chosen, setPhoto] = useState<Photo>();
  const photo = chosen ?? recovered;
  const { userId } = useSessionState();
  const online = useConvexConnectionState().isWebSocketConnected;
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<keyof Details>();
  const name = draft.name.trim();
  const username = draft.username.trim().replace(/^@/, "");
  const available = useQuery(
    api.profiles.usernameAvailable,
    usernameProblem(username) ? "skip" : { username },
  );
  const error = usernameProblem(username, available);
  const valid =
    !!name && !!available && !busy && online && draft.bio.length <= bioLimit;

  // Saving can’t be taken back, so nothing changes or closes until it ends.
  async function save() {
    Keyboard.dismiss();
    setBusy(true);
    try {
      await onSave({ ...draft, name, username, bio: draft.bio.trim() }, photo);
    } catch (failure) {
      showError("Couldn’t save your profile", failure);
      setBusy(false);
    }
  }

  async function choosePhoto() {
    Keyboard.dismiss();
    if (!userId) return;
    const picked = await pickPhoto({ kind: "avatar", userId });
    if (picked) setPhoto(picked);
  }

  return (
    <Modal animationType="slide" onRequestClose={() => {
        if (!busy) onClose();
      }}>
      {/* On iOS the scroll view makes room for the keyboard itself. */}
      <KeyboardAvoidingView
        behavior="padding"
        enabled={Platform.OS === "android"}
        style={styles.page}
      >
        <View
          style={[
            styles.header,
            { marginTop: Math.max(top - 22, 43 * s), height: 63 * s },
          ]}
        >
          <Pressable
            testID="cancel-edit"
            accessibilityLabel="Cancel editing"
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            style={[styles.back, busy && { opacity: 0.35 }]}
            onPress={onClose}
          >
            <SymbolView
              name={{
                ios: "arrow.left",
                android: "arrow_back",
                web: "arrow_back",
              }}
              size={28 * s}
              tintColor={ink}
            />
          </Pressable>
          <Text
            accessibilityRole="header"
            style={{ fontSize: 22 * s, fontWeight: "800", color: ink }}
          >
            Edit Profile
          </Text>
          <Image
            source={require("../../assets/images/account/aperture.png")}
            style={{ width: 30 * s, height: 30 * s, marginHorizontal: 7 }}
          />
        </View>
        <ScrollView
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: 20 * s,
            paddingBottom: bottom + 20,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change photo"
            testID="change-photo"
            disabled={busy}
            onPress={choosePhoto}
            style={{
              alignSelf: "center",
              alignItems: "center",
              marginTop: 25 * s,
              marginBottom: 27 * s,
            }}
          >
            <View>
              <Avatar
                key={photo?.uri}
                profile={{
                  username: profile.username,
                  avatar: photo?.uri ?? profile.avatar,
                }}
                size={171 * s}
              />
              <View style={[styles.camera, { width: 51 * s, height: 51 * s }]}>
                <SymbolView
                  name={{
                    ios: "camera",
                    android: "photo_camera",
                    web: "photo_camera",
                  }}
                  size={28 * s}
                  tintColor="white"
                />
              </View>
            </View>
            <Text
              style={{
                marginTop: 8 * s,
                fontSize: 18.5 * s,
                lineHeight: 25 * s,
                fontWeight: "700",
                color: accent,
              }}
            >
              Change photo
            </Text>
          </Pressable>
          {fields.map(({ key, label, icon, hint }) => {
            const bio = key === "bio";
            const missingName = key === "name" && !name;
            return (
              <View key={key} style={{ marginBottom: (bio ? 38 : 22) * s }}>
                <Text
                  style={{
                    fontSize: 18.5 * s,
                    lineHeight: 24 * s,
                    fontWeight: "700",
                    color: ink,
                  }}
                >
                  {label}
                </Text>
                <View
                  style={[
                    styles.box,
                    {
                      marginTop: 7 * s,
                      minHeight: (bio ? 89 : 46) * s,
                      borderColor: focus === key ? accent : "#d4d8e3",
                      alignItems: bio ? "flex-start" : "center",
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.icon,
                      {
                        width: 57 * s,
                        height: (bio ? 30 : 25) * s,
                        marginTop: bio ? 10 * s : 0,
                      },
                    ]}
                  >
                    <SymbolView name={icon} size={24 * s} tintColor="#44495f" />
                  </View>
                  <TextInput
                    accessibilityLabel={label}
                    testID={`edit-${key}`}
                    editable={!busy}
                    value={draft[key]}
                    onChangeText={(value) =>
                      setDraft((current) => ({ ...current, [key]: value }))
                    }
                    onFocus={() => setFocus(key)}
                    onBlur={() => setFocus(undefined)}
                    maxLength={bio ? bioLimit : 32}
                    multiline={bio}
                    autoCorrect={bio}
                    autoCapitalize={
                      key === "username" ? "none" : bio ? "sentences" : "words"
                    }
                    style={{
                      flex: 1,
                      color: ink,
                      fontSize: (bio ? 18.5 : 20) * s,
                      paddingHorizontal: 16 * s,
                      paddingVertical: bio ? 8 * s : 0,
                      ...(bio
                        ? {
                            lineHeight: 25 * s,
                            textAlignVertical: "top",
                            height: 87 * s,
                          }
                        : { height: 44 * s }),
                    }}
                  />
                  {key === "username" && available && (
                    <View style={{ marginRight: 13 * s }}>
                      <SymbolView
                        name={{
                          ios: "checkmark",
                          android: "check",
                          web: "check",
                        }}
                        size={21 * s}
                        weight="bold"
                        tintColor={green}
                      />
                    </View>
                  )}
                </View>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    marginTop: 4 * s,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14.5 * s,
                      lineHeight: 19 * s,
                      color: missingName ? red : muted,
                      flex: 1,
                    }}
                  >
                    {missingName ? "Enter a display name." : hint}
                  </Text>
                  {bio && (
                    <Text
                      style={{
                        fontSize: 14.5 * s,
                        lineHeight: 19 * s,
                        color: muted,
                      }}
                    >
                      {draft.bio.length} / {bioLimit}
                    </Text>
                  )}
                </View>
                {key === "username" && (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={{
                      fontSize: 15 * s,
                      fontWeight: "600",
                      lineHeight: 20 * s,
                      marginTop: 3 * s,
                      color: error ? red : available ? green : muted,
                    }}
                  >
                    {error || (available ? "Available" : "Checking…")}
                  </Text>
                )}
              </View>
            );
          })}
          {!online && (
            <Text
              accessibilityLiveRegion="polite"
              style={{
                fontSize: 14.5 * s,
                color: muted,
                textAlign: "center",
                marginBottom: 10 * s,
              }}
            >
              {busy
                ? "You’re offline. This will finish once you’re connected."
                : "Connect to the internet to save."}
            </Text>
          )}
          <Pressable
            testID="save-profile"
            accessibilityRole="button"
            disabled={!valid}
            onPress={save}
            style={({ pressed }) => [
              styles.save,
              { minHeight: 50 * s, opacity: !valid ? 0.45 : pressed ? 0.8 : 1 },
            ]}
          >
            <Text
              style={{ fontSize: 20 * s, fontWeight: "700", color: "white" }}
            >
              {busy ? "Saving…" : "Save"}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    width: "100%",
    maxWidth: 500,
    alignSelf: "center",
    backgroundColor: "white",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginHorizontal: 10,
    borderBottomColor: "#d4d8e3",
    borderBottomWidth: 1,
  },
  back: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  camera: {
    position: "absolute",
    bottom: 2,
    right: 3,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: accent,
    borderRadius: 40,
    borderWidth: 3,
    borderColor: "white",
  },
  box: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: 13,
    backgroundColor: "#f7f8fa",
  },
  icon: {
    alignItems: "center",
    justifyContent: "center",
    borderRightWidth: 1,
    borderRightColor: "#d4d8e3",
  },
  save: {
    marginHorizontal: -2,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    backgroundColor: "#4b50ef",
    boxShadow: "0 6px 12px rgba(75,80,239,0.16)",
  },
});
