import { useFeedSession } from "@/feed/FeedSession";
import { Avatar } from "@/feed/ProfileRow";
import type { Post } from "@/feed/posts";
import type { Person } from "@/feed/profiles";
import { api } from "../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { VideoBadge } from "@/video/controls";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { spokenLength } from "@/video/length";
import { useLoadOnDemand } from "@/use-load-until";
import { usePaginatedQuery } from "convex/react";
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { Icon } from "@/Icon";
import { InterestPills } from "./InterestPills";
import { ProfileTabs, type ProfileTab } from "./ProfileTabs";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const ink = "#101017";
const muted = "#55596b";

/** Sizes on profile screens follow the 426-point design canvas. */
export function useProfileScale() {
  const { width } = useWindowDimensions();
  return Math.min(width, 600) / 426;
}

type Props = {
  person: Person;
  profile?: FunctionReturnType<typeof api.profiles.get>;
  tiles: {
    results: Post[];
    status: string;
    loadMore: (count: number) => void;
  };
  leading: ReactNode;
  /** Starts the header fully below the status bar. */
  clearStatusBar?: boolean;
  actions?: ReactNode;
  button: ReactNode;
  onOpenPost: (id: string) => void;
};

const empty = {
  posts: { icon: "grid", text: "No posts yet" },
  videos: { icon: "video", text: "No videos yet" },
  saved: { icon: "bookmark", text: "No saved posts yet" },
} as const;

/** The posts the member saved. Loaded once they're first wanted. */
function useSavedPosts(wanted: boolean) {
  const [opened, setOpened] = useState(wanted);
  if (wanted && !opened) setOpened(true);
  const saved = usePaginatedQuery(
    api.saves.list,
    wanted || opened ? {} : "skip",
    { initialNumItems: 30 },
  );
  // Posts that were deleted are left out, so a page may hold few or none.
  const loadMore = useLoadOnDemand(saved, saved.results.length, {
    atLeast: 12,
    count: 30,
  });
  return { ...saved, loadMore };
}

/** Their videos, also those behind many photos. Loaded once first wanted. */
function useVideos(authorId: string | undefined, wanted: boolean) {
  const [opened, setOpened] = useState(wanted);
  if (wanted && !opened) setOpened(true);
  return usePaginatedQuery(
    api.videos.byAuthor,
    authorId && (wanted || opened) ? { authorId } : "skip",
    { initialNumItems: 30 },
  );
}

/** The profile layout shared by the Profile tab and other members' profiles. */
export function ProfileView({
  person,
  profile,
  tiles,
  leading,
  clearStatusBar,
  actions,
  button,
  onOpenPost,
}: Props) {
  const { top } = useSafeAreaInsets();
  const s = useProfileScale();
  const [tab, setTab] = useState<ProfileTab>("posts");
  const { me } = useFeedSession();
  // A backend from before saved posts doesn't say that it has them.
  const hasSaved = !!profile?.own && !!me?.sharesPosts;
  const isSaved = hasSaved && tab === "saved";
  const saved = useSavedPosts(isSaved);
  const isVideos = tab === "videos";
  // One from before videos has none.
  const videos = useVideos(profile?.id, isVideos && !!me?.hasVideos);
  const list = isVideos ? videos : tiles;
  const shown = isSaved ? saved.results : list.results;
  const isLoading = isSaved
    ? saved.status !== "Exhausted"
    : list.status === "LoadingFirstPage" && (!isVideos || !!me?.hasVideos);
  return (
    <View style={styles.page}>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={100}
        onScroll={({ nativeEvent: e }) => {
          const left =
            e.contentSize.height -
            e.contentOffset.y -
            e.layoutMeasurement.height;
          if (isSaved && left < 600) saved.loadMore();
          if (!isSaved && left < 600 && list.status === "CanLoadMore")
            list.loadMore(30);
        }}
        contentContainerStyle={{
          paddingTop: Math.max(45 * s, clearStatusBar ? top : top - 20),
          paddingBottom: 100,
        }}
      >
        <View
          style={[
            styles.row,
            { paddingLeft: 17 * s, paddingRight: 5 * s, height: 45 * s },
          ]}
        >
          {leading}
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={[
              styles.bold,
              { fontSize: 22 * s, marginLeft: 7 * s, flex: 1 },
            ]}
          >
            {person.username}
          </Text>
          {actions}
        </View>
        <View style={{ paddingHorizontal: 17 * s }}>
          <View
            style={[styles.row, { marginTop: 12 * s, marginBottom: 8 * s }]}
          >
            <Avatar profile={person} size={116 * s} />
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
                ["Posts", profile?.posts ?? 0],
                ["Followers", profile?.followers ?? 0],
                ["Following", profile?.followed ?? 0],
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
                    {count.toLocaleString("en-US")}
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
            {profile?.displayName}
          </Text>
          <Text
            style={{
              fontSize: 16.5 * s,
              lineHeight: 20 * s,
              fontWeight: "600",
              color: muted,
            }}
          >
            @{person.username}
          </Text>
          {!!profile?.bio && (
            <Text
              style={{
                color: ink,
                fontSize: 15.5 * s,
                lineHeight: 21 * s,
                marginTop: 4 * s,
              }}
            >
              {profile.bio}
            </Text>
          )}
          {/* A backend from before interests leaves them out. */}
          {!!profile?.interests?.length && (
            <InterestPills interests={profile.interests} scale={s} />
          )}
        </View>
        {button}
        <ProfileTabs
          selected={tab}
          hasSaved={hasSaved}
          onSelect={setTab}
          scale={s}
        />
        {!shown.length &&
          (isLoading ? (
            <ActivityIndicator color="#4935ff" style={{ marginTop: 48 * s }} />
          ) : (
            <View
              testID={"no-" + tab}
              style={{ alignItems: "center", gap: 10 * s, marginTop: 44 * s }}
            >
              <Icon
                name={empty[tab].icon}
                size={42 * s}
                color="#9a9eb3"
              />
              <Text style={{ color: muted, fontSize: 17 * s, fontWeight: "600" }}>
                {empty[tab].text}
              </Text>
            </View>
          ))}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            paddingHorizontal: 5 * s,
            gap: 3.5 * s,
            marginTop: 5 * s,
          }}
        >
          {shown.map((tile, index) => (
            <Pressable
              key={tile.id}
              testID={"profile-tile-" + tile.id}
              accessibilityRole="imagebutton"
              accessibilityLabel={
                tile.video
                  ? `Video, ${spokenLength(tile.video.duration)}${tile.caption && `, ${tile.caption}`}`
                  : tile.caption || "View photo"
              }
              onPress={() =>
                // By itself, because the others around it are by other people.
                isSaved
                  ? router.push({
                      pathname: "/post/[id]",
                      params: { id: tile.id },
                    })
                  : onOpenPost(tile.id)
              }
              style={{
                width: (index % 3 === 1 ? 132.5 : 138) * s,
                height: (index < 3 ? 113 : 103) * s,
                borderRadius: 5 * s,
                overflow: "hidden",
              }}
            >
              <MemberPhoto
                source={tile.thumbnail}
                style={StyleSheet.absoluteFill}
              />
              {tile.video && <VideoBadge duration={tile.video.duration} />}
            </Pressable>
          ))}
        </View>
      </ScrollView>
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
});
