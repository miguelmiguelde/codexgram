import { ChatProvider } from "@/chat/Conversation";
import { CommentsProvider } from "@/feed/Comments";
import { FeedSessionProvider } from "@/feed/FeedSession";
import { LikesProvider } from "@/feed/Likes";
import { ClerkProvider, useAuth } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { Stack } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

const publishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;

export default function RootLayout() {
  if (!publishableKey) {
    throw new Error(
      "Set EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY before starting Codexgram.",
    );
  }

  return (
    <ClerkProvider publishableKey={publishableKey} tokenCache={tokenCache}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SessionRoutes />
      </GestureHandlerRootView>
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
      <FeedSessionProvider>
        <CommentsProvider>
          <ChatProvider>
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Protected guard={!isSignedIn}>
                <Stack.Screen name="index" />
              </Stack.Protected>
              <Stack.Protected guard={isSignedIn}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="chat" />
                <Stack.Screen
                  name="settings"
                  options={{
                    headerShown: true,
                    title: "Settings",
                    headerBackTitle: "Profile",
                  }}
                />
                <Stack.Screen
                  name="post/[id]"
                  options={{ presentation: "fullScreenModal" }}
                />
                <Stack.Screen
                  name="media"
                  options={{
                    presentation: "transparentModal",
                    animation: "fade",
                    gestureEnabled: false,
                  }}
                />
              </Stack.Protected>
              <Stack.Screen name="sso-callback" />
            </Stack>
          </ChatProvider>
        </CommentsProvider>
      </FeedSessionProvider>
    </LikesProvider>
  );
}
