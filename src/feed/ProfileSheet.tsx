import { Image } from "expo-image";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Avatar } from "./ProfileRow";
import type { Profile } from "./profiles";

export function ProfileSheet({
  profile,
  onClose,
}: {
  profile: Profile;
  onClose: () => void;
}) {
  return (
    <Modal
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      allowSwipeDismissal
    >
      <View style={styles.header}>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={styles.username}
        >
          {profile.username}
        </Text>
        <Pressable
          testID="close-profile"
          accessibilityRole="button"
          onPress={onClose}
          hitSlop={12}
        >
          <Text style={styles.close}>Close</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <Avatar profile={profile} size={104} />
        {profile.displayName && (
          <Text style={styles.name}>{profile.displayName}</Text>
        )}
        <Text style={styles.handle}>@{profile.username}</Text>
        {profile.bio && <Text style={styles.bio}>{profile.bio}</Text>}
        {profile.posts?.map((post) => (
          <Image
            key={post.id}
            source={post.photo}
            accessible
            accessibilityLabel={post.caption}
            style={{
              width: "100%",
              aspectRatio: post.ratio,
              borderRadius: 14,
              marginTop: 16,
            }}
          />
        ))}
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    padding: 20,
    gap: 12,
    backgroundColor: "white",
  },
  username: { flex: 1, fontSize: 20, fontWeight: "700", color: "#15141e" },
  close: { fontSize: 16, fontWeight: "600", color: "#5149ee" },
  content: {
    padding: 20,
    gap: 8,
    alignItems: "center",
    flexGrow: 1,
    backgroundColor: "white",
  },
  name: { fontSize: 22, fontWeight: "700", color: "#15141e" },
  handle: { color: "#606475", fontSize: 16 },
  bio: { color: "#15141e", fontSize: 16, textAlign: "center" },
});
