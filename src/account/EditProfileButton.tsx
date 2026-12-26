import { useFeedSession } from "@/feed/FeedSession";
import { useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { EditProfile } from "./EditProfile";
import { useProfileScale } from "./ProfileView";

const ink = "#101017";

export function EditProfileButton() {
  const s = useProfileScale();
  const { me, saveProfile } = useFeedSession();
  const [editing, setEditing] = useState(false);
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
      {editing && me && (
        <EditProfile
          profile={{
            name: me.displayName,
            username: me.username,
            bio: me.bio,
            avatar: me.avatar,
          }}
          onClose={() => setEditing(false)}
          onSave={async (value, photo) => {
            await saveProfile(value, photo);
            setEditing(false);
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
