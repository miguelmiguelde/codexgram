import { useAuth, useUser } from "@clerk/expo";
import { useConvexAuth, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { api } from "../convex/_generated/api";
import { SetUpProfile } from "./account/SetUpProfile";
import { useSessionState } from "./session/ConvexSession";

/**
 * Covers the app until the member's profile is loaded, or created on first
 * sign-in. The navigator stays mounted underneath so its state survives.
 */
export function ProfileGate() {
  const { isSignedIn } = useAuth();
  const { user } = useUser();
  const { isAuthenticated } = useConvexAuth();
  const me = useQuery(api.profiles.me);
  const setup = useQuery(
    api.profiles.setup,
    isAuthenticated && me === null ? {} : "skip",
  );
  if (!isSignedIn || me) return null;
  return setup && user ? (
    <SetUpProfile
      username={user.username || user.firstName}
      displayName={user.fullName}
      picture={setup.picture}
    />
  ) : (
    <Preparing />
  );
}

function Preparing() {
  const { signOut } = useAuth();
  const { problem, retry } = useSessionState();
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [attempt]);

  return (
    <View style={styles.page}>
      {problem === "failed" || slow ? (
        <>
          <Text accessibilityRole="header" style={styles.title}>
            Couldn’t load your account
          </Text>
          <Text style={styles.detail}>
            {problem === "failed"
              ? "Your sign-in wasn’t accepted. Try again, or sign out and back in."
              : "Check your connection. We’ll keep trying."}
          </Text>
          <Pressable
            testID="retry-account"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => {
              setSlow(false);
              setAttempt((count) => count + 1);
              retry();
            }}
          >
            <Text style={styles.link}>Try again</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => signOut().catch(() => {})}
          >
            <Text style={styles.link}>Sign out</Text>
          </Pressable>
        </>
      ) : (
        <ActivityIndicator color="#4935ff" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "white",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 16,
  },
  title: { fontSize: 20, fontWeight: "700", color: "#15141e" },
  detail: { fontSize: 16, color: "#606475", textAlign: "center" },
  link: { fontSize: 16, fontWeight: "600", color: "#5149ee" },
});
