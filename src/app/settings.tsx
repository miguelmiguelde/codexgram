import { ProfileEditor } from "@/account/ProfileEditor";
import { Alert } from "@/alert";
import { Icon } from "@/Icon";
import { NotificationsRow } from "@/notifications/NotificationsRow";
import { useAuth } from "@clerk/expo";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export default function SettingsScreen() {
  const { signOut } = useAuth();
  const { width } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const s = Math.min(width, 500) / 426;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  function close() {
    if (router.canGoBack()) router.back();
    else router.replace("/account");
  }

  async function handleSignOut() {
    setBusy(true);
    try {
      await signOut();
      // ConvexSession clears what they leave on this phone.
    } catch {
      Alert.alert("Couldn’t sign out", "Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <View
      style={[styles.screen, { paddingTop: top }]}
      onAccessibilityEscape={close}
    >
      <StatusBar style="dark" />
      <View style={styles.page}>
        <View style={styles.header}>
          <Pressable
            testID="close-settings"
            accessibilityRole="button"
            accessibilityLabel="Close settings"
            onPress={close}
            style={({ pressed }) => [styles.close, pressed && { opacity: 0.6 }]}
          >
            <Icon name="close" size={26 * s} color={ink} />
          </Pressable>
          <Text
            accessibilityRole="header"
            style={[styles.title, { fontSize: 22 * s }]}
          >
            Settings
          </Text>
          {/* As wide as the button, so the title is in the middle. */}
          <View style={styles.close} />
        </View>
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: 20 * s,
            paddingTop: 20 * s,
            paddingBottom: bottom + 20,
          }}
        >
          <Pressable
            testID="settings-edit-profile"
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => setEditing(true)}
            style={({ pressed }) => [
              styles.row,
              {
                minHeight: Math.max(44, 56 * s),
                opacity: busy ? 0.45 : pressed ? 0.7 : 1,
              },
            ]}
          >
            <Icon name="edit" size={23 * s} color={accent} />
            <Text style={[styles.label, { fontSize: 18 * s }]}>
              Edit Profile
            </Text>
            <Icon name="chevron" size={18 * s} color="#7b8096" />
          </Pressable>
          <NotificationsRow
            scale={s}
            color={accent}
            disabled={busy}
            style={[
              styles.row,
              { minHeight: Math.max(44, 56 * s), marginTop: 14 * s },
            ]}
            labelStyle={[styles.label, { fontSize: 18 * s }]}
          />
          <Pressable
            testID="sign-out"
            accessibilityRole="button"
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={handleSignOut}
            style={({ pressed }) => [
              styles.row,
              {
                minHeight: Math.max(44, 56 * s),
                marginTop: 14 * s,
                opacity: busy ? 0.45 : pressed ? 0.7 : 1,
              },
            ]}
          >
            <Icon name="logout" size={23 * s} color={red} />
            <Text style={[styles.label, { fontSize: 18 * s, color: red }]}>
              {busy ? "Signing out…" : "Sign out"}
            </Text>
          </Pressable>
        </ScrollView>
      </View>
      <ProfileEditor editing={editing} onClose={() => setEditing(false)} />
    </View>
  );
}

const ink = "#11111e";
const accent = "#4e53f5";
const red = "#bb203b";

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "white" },
  page: { flex: 1, width: "100%", maxWidth: 500, alignSelf: "center" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 58,
    marginHorizontal: 10,
    borderBottomColor: "#d4d8e3",
    borderBottomWidth: 1,
  },
  close: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    flexShrink: 1,
    color: ink,
    fontWeight: "800",
    textAlign: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#d4d8e3",
    borderRadius: 13,
    backgroundColor: "#f7f8fa",
  },
  label: { flex: 1, color: ink, fontWeight: "600" },
});
