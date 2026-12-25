import { useUser } from "@clerk/expo";
import { Image } from "expo-image";
import { Suggestions } from "@/explore/Suggestions";
import { PhotoCard } from "@/explore/PhotoCard";
import { SymbolView } from "expo-symbols";
import { useFeedSession } from "@/feed/FeedSession";
import { useState, useRef } from "react";
import {
  FlatList,
  ScrollView,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Author } from "@/explore/Author";
import { searchPeople, topics, type Topic } from "@/explore/discovery";
import { ProfileSheet } from "@/feed/ProfileSheet";
import type { Profile } from "@/feed/profiles";

export default function Explore() {
  const { createPost, explorePosts: previews } = useFeedSession();
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [topic, setTopic] = useState<Topic>("All");
  const { user } = useUser();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);

  function openProfile(person: Profile) {
    Keyboard.dismiss();
    setProfile(person);
  }

  function cancelSearch() {
    Keyboard.dismiss();
    setSearching(false);
    setQuery("");
  }

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.page}>
      <View style={styles.header}>
        {!searching && (
          <View style={[styles.row, { gap: 6 }]}>
            <Image
              accessible
              accessibilityLabel="Codexgram"
              source={require("../../../assets/images/home/brand.png")}
              style={{ width: 178, height: 33, marginRight: "auto" }}
              contentFit="contain"
            />
            <Pressable
              accessibilityLabel="Search"
              accessibilityRole="button"
              style={styles.action}
              onPress={() => input.current?.focus()}
            >
              <SymbolView
                name={{
                  ios: "magnifyingglass",
                  android: "search",
                  web: "search",
                }}
                size={20}
                tintColor="#15141e"
              />
            </Pressable>
            <Pressable
              accessibilityLabel="Create post"
              accessibilityRole="button"
              style={[styles.action, { backgroundColor: "#eeedff" }]}
              onPress={() => createPost(() => setTopic("All"))}
            >
              <SymbolView
                name={{ ios: "plus", android: "add", web: "add" }}
                size={23}
                tintColor="#5954ff"
              />
            </Pressable>
          </View>
        )}
        <View style={styles.row}>
          <View style={[styles.search, searching && styles.active]}>
            <SymbolView
              name={{
                ios: "magnifyingglass",
                android: "search",
                web: "search",
              }}
              size={19}
              tintColor="#606475"
            />
            <TextInput
              ref={input}
              accessibilityLabel="Search people"
              testID="explore-search"
              style={styles.input}
              value={query}
              placeholder="Search usernames or display names"
              placeholderTextColor="#606475"
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              onFocus={() => setSearching(true)}
              onChangeText={(text) => {
                setSearching(true);
                setQuery(text);
              }}
            />
            {!!query && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                hitSlop={10}
                onPress={() => setQuery("")}
              >
                <SymbolView
                  name={{
                    ios: "xmark.circle.fill",
                    android: "cancel",
                    web: "cancel",
                  }}
                  size={19}
                  tintColor="#606475"
                />
              </Pressable>
            )}
          </View>
          {searching && (
            <Pressable
              testID="cancel-search"
              accessibilityRole="button"
              onPress={cancelSearch}
              hitSlop={6}
            >
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
          )}
        </View>
      </View>
      {searching ? (
        <FlatList
          key="people"
          data={searchPeople(user?.publicMetadata.following, query)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.results}
          ListHeaderComponent={<Text style={styles.heading}>People</Text>}
          renderItem={({ item }) => (
            <Author
              testID={`person-${item.id}`}
              profile={item}
              onSelect={openProfile}
            />
          )}
          ListEmptyComponent={
            <Text accessibilityLiveRegion="polite" style={styles.empty}>
              No people found. Try another name.
            </Text>
          }
        />
      ) : (
        <FlatList
          key="posts"
          data={
            topic === "All"
              ? previews
              : previews.filter((p) => p.topics.includes(topic))
          }
          numColumns={3}
          columnWrapperStyle={{ gap: 6 }}
          contentContainerStyle={styles.grid}
          ListHeaderComponent={
            <>
              <Suggestions onSelect={openProfile} />
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6, paddingHorizontal: 4 }}
              >
                {topics.map((t) => (
                  <Pressable
                    key={t}
                    testID={`topic-${t}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: t === topic }}
                    onPress={() => setTopic(t)}
                    style={[
                      styles.chip,
                      t === topic && { backgroundColor: "#5954ff" },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "600",
                        color: t === topic ? "white" : "#545667",
                      }}
                    >
                      {t}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </>
          }
          renderItem={({ item }) => (
            <PhotoCard item={item} onSelect={openProfile} />
          )}
        />
      )}
      {profile && (
        <ProfileSheet profile={profile} onClose={() => setProfile(null)} />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "white" },
  header: { paddingHorizontal: 16, paddingTop: 5, paddingBottom: 11, gap: 8 },
  action: {
    width: 36,
    height: 36,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 18,
    backgroundColor: "#f6f6fa",
  },
  chip: {
    minWidth: 39,
    paddingHorizontal: 8,
    minHeight: 26,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f3f4f8",
  },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  search: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 24,
    paddingHorizontal: 14,
    minHeight: 38,
    borderWidth: 1,
    borderColor: "#f3f4f8",
    backgroundColor: "#f3f4f8",
  },
  active: { borderColor: "#5954ff" },
  input: { flex: 1, fontSize: 14, color: "#15141e", paddingVertical: 7 },
  cancel: { color: "#5149ee", fontWeight: "600", fontSize: 16 },
  grid: { paddingHorizontal: 8, rowGap: 11, paddingBottom: 84 },
  results: { paddingHorizontal: 18, paddingBottom: 16 },
  heading: {
    fontSize: 19,
    fontWeight: "700",
    color: "#15141e",
    marginBottom: 6,
  },
  empty: { fontSize: 16, color: "#606475", marginTop: 24, textAlign: "center" },
});
