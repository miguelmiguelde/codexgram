import { gallery, sampleBio, type Tile } from "@/account/gallery";
import type { Details } from "@/account/EditProfile";
import { previews, type Preview } from "@/explore/discovery";
import { viewerId } from "./Comments";
import { Alert } from "react-native";

import * as ImagePicker from "expo-image-picker";
import { FeedSheet } from "./FeedSheet";
import { samplePosts, type Post } from "./posts";
import { useUser } from "@clerk/expo";
import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { followedProfiles, type Profile } from "./profiles";

function useFeedState() {
  const { user } = useUser();
  const [added, setAdded] = useState<Profile[]>([]);
  const metadata = user?.publicMetadata.following;
  const existing = followedProfiles(metadata ?? []);
  const matches = (a: Profile, b: Profile) =>
    a.id === b.id || a.username.toLowerCase() === b.username.toLowerCase();
  const isAdded = (p: Profile) => added.some((a) => matches(a, p));
  const isFollowing = (p: Profile) => existing.some((a) => matches(a, p));

  function toggle(person: Profile) {
    setAdded((current) =>
      current.some((a) => matches(a, person))
        ? current.filter((a) => !matches(a, person))
        : [person, ...current],
    );
  }

  // Keep the sample row when there is no server list, prioritizing new follows.
  const base = metadata === undefined ? followedProfiles(undefined) : existing;
  const newFollows = added.filter((p) => !isFollowing(p));
  const profiles = [
    ...newFollows,
    ...base.filter((p) => isFollowing(p) || !isAdded(p)),
  ];
  const [editedProfile, setProfile] = useState<Details>();
  // Split accents from their letters so "José" becomes "Jose" instead of "Jos".
  const username =
    user?.username ||
    user?.firstName?.normalize("NFD").replace(/[^\w.]+/g, "") ||
    (user ? "You" : "maya.chen");
  const profile = editedProfile ?? {
    name: user ? user.fullName || username : "Maya Chen",
    username,
    avatar: user?.imageUrl || undefined,
    bio: sampleBio,
  };
  const [published, setPublished] = useState<Tile[]>([]);
  const tiles = [...published, ...gallery];
  const viewer = {
    id: viewerId,
    username: profile.username,
    displayName: profile.name,
    avatar: profile.avatar ?? require("../../assets/images/account/avatar.png"),
    bio: profile.bio,
    posts: tiles,
  };
  const localPosts: Post[] = published.map((post) => ({
    ...post,
    author: viewer.username,
    avatar: viewer.avatar,
    time: "Just now",
    liked: false,
  }));
  const explorePosts: Preview[] = [
    ...published.map((post) => ({ ...post, author: viewer, topics: [] })),
    ...previews,
  ];
  // Hiding affects only Home. Details and the viewer still resolve the original ID.
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const posts = [...localPosts, ...samplePosts];
  const homePosts = posts.filter((post) => !hidden.has(post.id));
  function hidePost(id: string) {
    setHidden((current) => new Set(current).add(id));
  }
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset>();
  const afterShare = useRef<(() => void) | undefined>(undefined);
  async function createPost(done?: () => void) {
    afterShare.current = done;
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

  function share(text: string) {
    if (!photo) return;
    const { uri, width, height } = photo;
    const post: Tile = {
      id: String(Date.now()),
      photo: uri,
      ratio: width / height || 1,
      caption: text,
      likes: 0,
    };
    setPublished((current) => [post, ...current]);
    setPhoto(undefined);
    afterShare.current?.();
    afterShare.current = undefined;
  }
  return {
    account: { profile, setProfile, tiles },
    viewer,
    followingCount:
      (metadata === undefined ? 389 : existing.length) + newFollows.length,
    profiles,
    isAdded,
    isFollowing,
    toggle,
    posts,
    homePosts,
    explorePosts,
    hidePost,
    createPost,
    photo,
    share,
    close: () => setPhoto(undefined),
  };
}

const FeedContext = createContext<ReturnType<typeof useFeedState> | null>(null);
export function FeedSessionProvider({ children }: { children: ReactNode }) {
  const value = useFeedState();
  return (
    <FeedContext.Provider value={value}>
      {children}
      {value.photo && (
        <FeedSheet
          sheet={{ type: "create", photo: value.photo }}
          onClose={value.close}
          onSubmit={value.share}
        />
      )}
    </FeedContext.Provider>
  );
}
export function useFeedSession() {
  const value = useContext(FeedContext);
  if (!value) throw new Error("Missing FeedSessionProvider");
  return value;
}
