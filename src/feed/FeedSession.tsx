import { useGallery } from "@/account/gallery";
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
  const profiles = [
    ...added.filter((p) => !isFollowing(p)),
    ...base.filter((p) => isFollowing(p) || !isAdded(p)),
  ];
  const account = useGallery();
  const [posts, setPosts] = useState(samplePosts);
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
    const author = user?.username || user?.firstName || "You";
    const { uri, width, height } = photo;
    const post: Post = {
      id: String(Date.now()),
      author,
      avatar: user?.imageUrl || require("../../assets/images/home/profile.png"),
      time: "Just now",
      photo: uri,
      ratio: width / height || 1,
      caption: text,
      likes: 0,
      liked: false,
    };
    setPosts((current) => [post, ...current]);

    setPhoto(undefined);
    afterShare.current?.();
    afterShare.current = undefined;
  }
  return {
    account,
    profiles,
    isAdded,
    isFollowing,
    toggle,
    posts,
    setPosts,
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
