import { EditProfileButton } from "@/account/EditProfileButton";
import { ProfileView, useProfileScale } from "@/account/ProfileView";
import { SettingsButton } from "@/account/SettingsButton";
import { openChat } from "@/chat/open-chat";
import { FollowButton } from "@/feed/Follows";
import { routeId } from "@/route-id";
import { usePaginatedQuery, useQuery } from "convex/react";
import { router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SymbolView } from "expo-symbols";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../../convex/_generated/api";

export default function ProfileScreen() {
  const id = routeId(useLocalSearchParams().id);
  const s = useProfileScale();
  const profile = useQuery(api.profiles.get, id ? { id } : "skip");
  const tiles = usePaginatedQuery(
    api.posts.byAuthor,
    profile ? { authorId: profile.id } : "skip",
    { initialNumItems: 30 },
  );

  const back = (
    <Pressable
      testID="profile-back"
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={8}
      style={styles.back}
      onPress={() =>
        router.canGoBack() ? router.back() : router.replace("/home")
      }
    >
      <SymbolView
        name={{
          ios: "chevron.left",
          android: "arrow_back_ios_new",
          web: "arrow_back_ios_new",
        }}
        size={24}
        weight="medium"
        tintColor="#101017"
      />
    </Pressable>
  );

  if (!profile)
    return (
      <SafeAreaView style={styles.page}>
        <StatusBar style="dark" />
        {back}
        <View style={styles.status}>
          {id && profile === undefined ? (
            <ActivityIndicator color="#4935ff" />
          ) : (
            <Text style={styles.text}>This account is unavailable.</Text>
          )}
        </View>
      </SafeAreaView>
    );

  return (
    <View style={styles.page}>
      <StatusBar style="dark" />
      <ProfileView
        key={profile.id}
        person={profile}
        profile={profile}
        tiles={tiles}
        leading={back}
        clearStatusBar
        actions={profile.own && <SettingsButton />}
        button={
          profile.own ? (
            <EditProfileButton />
          ) : (
            <View
              style={{
                flexDirection: "row",
                gap: 8 * s,
                marginHorizontal: 11 * s,
                marginTop: 16 * s,
              }}
            >
              <FollowButton large profile={profile} style={{ flex: 1 }} />
              {profile.canMessage && (
                <Pressable
                  testID="profile-message"
                  accessibilityRole="button"
                  accessibilityLabel={`Message ${profile.username}`}
                  onPress={() => openChat(profile)}
                  style={({ pressed }) => [
                    styles.message,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Text style={styles.messageLabel}>Message</Text>
                </Pressable>
              )}
            </View>
          )
        }
        onOpenPost={(postId) =>
          router.push({
            pathname: "/post/[id]",
            params: { id: postId, source: profile.id },
          })
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "white" },
  back: {
    width: 32,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  status: { flex: 1, alignItems: "center", justifyContent: "center" },
  message: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: "#5954ff",
    alignItems: "center",
    justifyContent: "center",
  },
  messageLabel: { color: "white", fontWeight: "700", fontSize: 16 },
  text: { fontSize: 16, color: "#606475" },
});
