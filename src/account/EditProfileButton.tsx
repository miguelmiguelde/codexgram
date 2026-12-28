import { useFeedSession } from "@/feed/FeedSession";
import { useIsFocused } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { EditProfile } from "./EditProfile";
import { useProfileScale } from "./ProfileView";

const ink = "#101017";

export function EditProfileButton() {
  const s = useProfileScale();
  const { me, saveProfile, recovered, takeRecovered } = useFeedSession();
  const [editing, setEditing] = useState(false);
  // Another profile screen may be mounted underneath.
  const focused = useIsFocused();
  const photo =
    focused && recovered?.purpose.kind === "avatar"
      ? recovered.photos[0]
      : undefined;
  function close() {
    setEditing(false);
    // What's waiting may be for a chat, which hasn't seen it yet.
    if (photo) takeRecovered();
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        testID="edit-profile"
        onPress={() => setEditing(true)}
        style={[
          styles.edit,
          {
            marginHorizontal: 11 * s,
            marginTop: 16 * s,
            minHeight: 40 * s,
            borderRadius: 13 * s,
          },
        ]}
      >
        <Text style={{ color: ink, fontSize: 17 * s, fontWeight: "700" }}>
          Edit Profile
        </Text>
      </Pressable>
      {(editing || photo) && me && (
        <EditProfile
          profile={{
            name: me.displayName,
            username: me.username,
            bio: me.bio,
            avatar: me.avatar,
          }}
          recovered={photo}
          onClose={close}
          onSave={async (value, picture) => {
            await saveProfile(value, picture);
            close();
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  edit: {
    backgroundColor: "#f4f4f6",
    borderWidth: 1,
    borderColor: "#d1d3dd",
    alignItems: "center",
    justifyContent: "center",
  },
});
