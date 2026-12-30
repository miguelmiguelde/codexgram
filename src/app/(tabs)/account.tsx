import { EditProfileButton } from "@/account/EditProfileButton";
import { ProfileView, useProfileScale } from "@/account/ProfileView";
import { SettingsButton } from "@/account/SettingsButton";
import { useFeedSession } from "@/feed/FeedSession";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Pressable, StyleSheet } from "react-native";

export default function AccountScreen() {
  const s = useProfileScale();
  const { me, viewer, tiles, createPost } = useFeedSession();

  return (
    <ProfileView
      person={viewer}
      profile={me}
      tiles={tiles}
      leading={
        <Image
          source={require("../../../assets/images/account/aperture.png")}
          style={{ width: 32 * s, height: 32 * s }}
        />
      }
      actions={
        <>
          <SettingsButton />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create post"
            style={styles.button}
            onPress={() => createPost()}
          >
            <Image
              source={require("../../../assets/images/home/create.png")}
              style={{ width: 26 * s, height: 26 * s }}
            />
          </Pressable>
        </>
      }
      button={<EditProfileButton />}
      onOpenPost={(id) =>
        me &&
        router.push({
          pathname: "/post/[id]",
          params: { id, source: me.id },
        })
      }
    />
  );
}

const styles = StyleSheet.create({
  button: {
    width: 49,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
