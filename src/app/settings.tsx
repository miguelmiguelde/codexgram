import { useAuth, useUser } from "@clerk/expo";
import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export default function SettingsScreen() {
  const { user } = useUser();
  const { signOut } = useAuth();
  const [busy, setBusy] = useState(false);

  async function handleSignOut() {
    setBusy(true);
    try {
      await signOut();
      // Chat photos shouldn't stay on a phone after its member leaves.
      Image.clearMemoryCache();
      Image.clearDiskCache();
    } catch {
      Alert.alert("Couldn’t sign out", "Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style="dark" />
      <Text accessibilityRole="header" style={styles.heading}>
        {user?.firstName
          ? `Welcome, ${user.firstName}`
          : "Welcome to Codexgram"}
      </Text>
      <Text style={styles.email}>
        {user?.primaryEmailAddress?.emailAddress}
      </Text>
      <Pressable
        accessibilityRole="button"
        testID="sign-out"
        disabled={busy}
        onPress={handleSignOut}
        style={styles.button}
      >
        <Text style={styles.label}>{busy ? "Signing out…" : "Sign out"}</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "white",
    justifyContent: "center",
    padding: 24,
    gap: 12,
  },
  heading: { color: "black", fontSize: 34, fontWeight: "800" },
  email: { color: "#565665", fontSize: 17 },
  button: {
    marginTop: 18,
    backgroundColor: "black",
    padding: 16,
    borderRadius: 17,
  },
  label: {
    color: "white",
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
  },
});
