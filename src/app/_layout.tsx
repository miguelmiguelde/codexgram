import "@/secure-random";
import { OnlineStatus } from "@/chat/OnlineStatus";
import { OutboxProvider } from "@/chat/Outbox";
import { config, configProblem } from "@/config";
import { ConfigProblem } from "@/ConfigProblem";
import { FeedSessionProvider } from "@/feed/FeedSession";
import { FollowsProvider } from "@/feed/Follows";
import { LikesProvider } from "@/feed/Likes";
import { SavesProvider } from "@/feed/Saves";
import { NoticeProvider } from "@/Notice";
import { PushNotifications } from "@/notifications/PushNotifications";
import { ProfileGate } from "@/ProfileGate";
import { ConvexSession } from "@/session/ConvexSession";
import { ShareProvider } from "@/share/Share";
import { ReplyWatch } from "@/stories/ReplyWatch";
import { StoriesProvider } from "@/stories/Stories";
import { ClerkProvider, useAuth } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { Stack } from "expo-router";
import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

export default function RootLayout() {
  if (!config) return <ConfigProblem message={configProblem} />;
  return (
    <ClerkProvider publishableKey={config.clerkKey} tokenCache={tokenCache}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ConvexSession>
          <SessionRoutes />
        </ConvexSession>
      </GestureHandlerRootView>
    </ClerkProvider>
  );
}

/** Mounted again for each session, so no state carries over between members. */
function SessionRoutes() {
  const { isSignedIn } = useAuth();
  return (
    <NoticeProvider>
      <SavesProvider>
        <LikesProvider>
          <FollowsProvider>
            <FeedSessionProvider>
              <StoriesProvider>
                <OutboxProvider>
                  <ShareProvider>
                    <Stack screenOptions={{ headerShown: false }}>
                      <Stack.Protected guard={!isSignedIn}>
                        <Stack.Screen name="index" />
                      </Stack.Protected>
                      <Stack.Protected guard={!!isSignedIn}>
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
                            animation:
                              Platform.OS === "ios"
                                ? "slide_from_bottom"
                                : undefined,
                            gestureEnabled: false,
                          }}
                        />
                        {/* Not a modal: iOS would show a profile opened from here as
                          a sheet, without the swipe back. It still slides up. */}
                        <Stack.Screen
                          name="post/[id]"
                          options={{
                            animation:
                              Platform.OS === "ios"
                                ? "slide_from_bottom"
                                : undefined,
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
                          name="story/[id]"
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
                  </ShareProvider>
                  <ProfileGate />
                  <OnlineStatus />
                  <ReplyWatch />
                  <PushNotifications />
                </OutboxProvider>
              </StoriesProvider>
            </FeedSessionProvider>
          </FollowsProvider>
        </LikesProvider>
      </SavesProvider>
    </NoticeProvider>
  );
}
