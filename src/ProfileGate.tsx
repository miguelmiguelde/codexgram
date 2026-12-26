import { useAuth, useUser } from "@clerk/expo";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { api } from "../convex/_generated/api";
import { errorMessage } from "./errors";

/**
 * Covers the app until the member's profile is loaded, creating it on first
 * sign-in. The navigator stays mounted underneath so its state survives.
 */
export function ProfileGate() {
  const { isSignedIn } = useAuth();
  const me = useQuery(api.profiles.me);
  return isSignedIn && !me ? <Preparing /> : null;
}

function Preparing() {
  const { signOut } = useAuth();
  const { user } = useUser();
  const { isAuthenticated } = useConvexAuth();
  const ensure = useMutation(api.profiles.ensure);
  const [error, setError] = useState<string>();
  const [slow, setSlow] = useState(false);

  const prepare = useCallback(() => {
    ensure({
      username: user?.username || user?.firstName || undefined,
      displayName: user?.fullName || undefined,
      imageUrl: user?.imageUrl,
    }).catch((failure) => setError(errorMessage(failure)));
  }, [ensure, user]);

  useEffect(() => {
    if (isAuthenticated) prepare();
  }, [isAuthenticated, prepare]);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={styles.page}>
      {error || slow ? (
        <>
          <Text accessibilityRole="header" style={styles.title}>
            Couldn’t load your account
          </Text>
          <Text style={styles.detail}>
            {error ?? "Check your connection. We’ll keep trying."}
          </Text>
          {error && (
            <Pressable
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => {
                setError(undefined);
                prepare();
              }}
            >
              <Text style={styles.link}>Try again</Text>
            </Pressable>
          )}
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
