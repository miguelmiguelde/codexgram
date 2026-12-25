import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EditProfile } from "@/account/EditProfile";
import { useFeedSession } from "@/feed/FeedSession";
import { gallery, sampleBio } from "@/account/gallery";
import { FeedSheet } from "@/feed/FeedSheet";

const ink = "#101017";
const muted = "#55596b";

export default function AccountScreen() {
  const { width } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const s = Math.min(width, 600) / 426;
  const { profile, setProfile, tiles, setTiles } = useFeedSession().account;
  const [editing, setEditing] = useState(false);
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset>();

  async function createPost() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.9,
      });
      if (!result.canceled) setPhoto(result.assets[0]);
    } catch {
      Alert.alert("Couldn’t open your photos", "Please try again.");
    }
  }

  return (
    <View style={styles.page}>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingTop: Math.max(45 * s, top - 20),
          paddingBottom: 100,
        }}
      >
        <View
          style={[
            styles.row,
            { paddingLeft: 17 * s, paddingRight: 5 * s, height: 45 * s },
          ]}
        >
          <Image
            source={require("../../../assets/images/account/aperture.png")}
            style={{ width: 32 * s, height: 32 * s }}
          />
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={[
              styles.bold,
              { fontSize: 22 * s, marginLeft: 7 * s, flex: 1 },
            ]}
          >
            {profile.username}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            style={styles.button}
            onPress={() => router.push("/settings")}
          >
            <SymbolView
              name={{ ios: "gearshape", android: "settings", web: "settings" }}
              size={29 * s}
              tintColor={ink}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create post"
            style={styles.button}
            onPress={createPost}
          >
            <Image
              source={require("../../../assets/images/home/create.png")}
              style={{ width: 26 * s, height: 26 * s }}
            />
          </Pressable>
        </View>
        <View style={{ paddingHorizontal: 17 * s }}>
          <View
            style={[styles.row, { marginTop: 12 * s, marginBottom: 8 * s }]}
          >
            <Image
              source={
                profile.avatar ??
                require("../../../assets/images/account/avatar.png")
              }
              style={{ width: 116 * s, height: 116 * s, borderRadius: 58 * s }}
            />
            <View
              style={[
                styles.row,
                {
                  flex: 1,
                  justifyContent: "space-between",
                  marginLeft: 36 * s,
                  marginBottom: 8 * s,
                },
              ]}
            >
              {[
                ["Posts", String(48 + tiles.length - gallery.length)],
                ["Followers", "1,248"],
                ["Following", "389"],
              ].map(([label, count]) => (
                <View
                  key={label}
                  accessible
                  style={{ alignItems: "center", flexShrink: 1 }}
                >
                  <Text
                    style={[
                      styles.bold,
                      { fontSize: 20 * s, lineHeight: 24 * s },
                    ]}
                  >
                    {count}
                  </Text>
                  <Text
                    style={{
                      color: muted,
                      fontSize: 15.5 * s,
                      lineHeight: 20 * s,
                      fontWeight: "600",
                    }}
                  >
                    {label}
                  </Text>
                </View>
              ))}
            </View>
          </View>
          <Text style={[styles.bold, { fontSize: 22 * s, lineHeight: 26 * s }]}>
            {profile.name}
          </Text>
          <Text
            style={{
              fontSize: 16.5 * s,
              lineHeight: 20 * s,
              fontWeight: "600",
              color: muted,
            }}
          >
            @{profile.username}
          </Text>
          {!!profile.bio && (
            <Text
              style={{
                color: ink,
                fontSize: 15.5 * s,
                lineHeight: 21 * s,
                marginTop: 4 * s,
              }}
            >
              {profile.bio === sampleBio
                ? sampleBio.replace("☕ ", "☕\n")
                : profile.bio}
            </Text>
          )}
        </View>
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
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            paddingHorizontal: 5 * s,
            gap: 3.5 * s,
            marginTop: 24.5 * s,
          }}
        >
          {tiles.map((tile, index) => (
            <Pressable
              key={tile.id}
              testID={"profile-tile-" + tile.id}
              accessibilityRole="imagebutton"
              accessibilityLabel={tile.caption || "View photo"}
              onPress={() =>
                router.push({
                  pathname: "/post/[id]",
                  params: { id: tile.id, source: "profile" },
                })
              }
              style={{
                width: (index % 3 === 1 ? 132.5 : 138) * s,
                height: (index < 3 ? 113 : 103) * s,
                borderRadius: 5 * s,
                overflow: "hidden",
              }}
            >
              <Image
                source={tile.thumbnail ?? tile.photo}
                style={StyleSheet.absoluteFill}
              />
            </Pressable>
          ))}
        </View>
      </ScrollView>
      {editing && (
        <EditProfile
          profile={profile}
          onClose={() => setEditing(false)}
          onSave={(value) => {
            setProfile(value);
            setEditing(false);
          }}
        />
      )}
      {photo && (
        <FeedSheet
          sheet={{ type: "create", photo }}
          onClose={() => setPhoto(undefined)}
          onSubmit={(caption) => {
            const tile = {
              id: "profile-" + Date.now(),
              photo: photo.uri,
              ratio: photo.width / photo.height || 1,
              likes: 0,
              caption,
            };
            setTiles((current) => [tile, ...current]);
            setPhoto(undefined);
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: "white",
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
  },
  row: { flexDirection: "row", alignItems: "center" },
  bold: { color: ink, fontWeight: "800" },
  button: {
    width: 49,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  edit: {
    backgroundColor: "#f4f4f6",
    borderWidth: 1,
    borderColor: "#d1d3dd",
    alignItems: "center",
    justifyContent: "center",
  },
});
