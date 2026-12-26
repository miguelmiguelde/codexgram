import "@/secure-random";
import { OnlineStatus } from "@/chat/OnlineStatus";
import { OutboxProvider } from "@/chat/Outbox";
import { FeedSessionProvider } from "@/feed/FeedSession";
import { FollowsProvider } from "@/feed/Follows";
import { LikesProvider } from "@/feed/Likes";
import { ProfileGate } from "@/ProfileGate";
import { useClerkForConvex } from "@/use-clerk-for-convex";
import { ClerkProvider, useAuth } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { Stack } from "expo-router";
import { ActivityIndicator, Platform, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

const publishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
const convexUrl = process.env.EXPO_PUBLIC_CONVEX_URL;
const convex =
  convexUrl &&
  new ConvexReactClient(convexUrl, { unsavedChangesWarning: false });

export default function RootLayout() {
  if (!publishableKey) {
    throw new Error(
      "Set EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY before starting Codexgram.",
    );
  }
  if (!convex) {
    throw new Error("Set EXPO_PUBLIC_CONVEX_URL before starting Codexgram.");
  }

  return (
    <ClerkProvider publishableKey={publishableKey} tokenCache={tokenCache}>
      <ConvexProviderWithClerk client={convex} useAuth={useClerkForConvex}>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <SessionRoutes />
        </GestureHandlerRootView>
      </ConvexProviderWithClerk>
    </ClerkProvider>
  );
}

function SessionRoutes() {
  const { isLoaded, isSignedIn, sessionId } = useAuth();

  if (!isLoaded) {
    return (
      <View
        style={{ flex: 1, backgroundColor: "white", justifyContent: "center" }}
      >
        <ActivityIndicator color="#4935ff" />
      </View>
    );
  }

  return (
    <LikesProvider key={sessionId}>
      <FollowsProvider>
        <FeedSessionProvider>
          <OutboxProvider>
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Protected guard={!isSignedIn}>
                <Stack.Screen name="index" />
              </Stack.Protected>
              <Stack.Protected guard={isSignedIn}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="chat/[id]" />
                <Stack.Screen
                  name="new-message"
                  options={{
                    headerShown: true,
                    title: "New message",
                    headerBackTitle: "Messages",
                  }}
                />
                <Stack.Screen name="profile/[id]" />
                <Stack.Screen
                  name="settings"
                  options={{
                    headerShown: true,
                    title: "Settings",
                    headerBackTitle: "Profile",
                  }}
                />
                {/* Not a modal: iOS would show a profile opened from here as
                    a sheet, without the swipe back. It still slides up. */}
                <Stack.Screen
                  name="post/[id]"
                  options={{
                    animation:
                      Platform.OS === "ios" ? "slide_from_bottom" : undefined,
                    gestureEnabled: false,
                  }}
                />
                <Stack.Screen
                  name="media"
                  options={{
                    presentation: "transparentModal",
                    animation: "fade",
                    gestureEnabled: false,
                  }}
                />
                <Stack.Screen
                  name="chat-photo"
                  options={{
                    presentation: "transparentModal",
                    animation: "fade",
                    gestureEnabled: false,
                  }}
                />
              </Stack.Protected>
              <Stack.Screen name="sso-callback" />
            </Stack>
            <ProfileGate />
            <OnlineStatus />
          </OutboxProvider>
        </FeedSessionProvider>
      </FollowsProvider>
    </LikesProvider>
  );
}
