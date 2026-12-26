import type { Details } from "@/account/EditProfile";
import { useUser } from "@clerk/expo";
import { usePaginatedQuery as useStreamedQuery } from "convex-helpers/react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Alert } from "react-native";
import { api } from "../../convex/_generated/api";
import { FeedSheet } from "./FeedSheet";
import type { Person } from "./profiles";
import { usePhotoUpload } from "./use-photo-upload";
import { usePublishing } from "./use-publishing";

function useFeedState() {
  const { user } = useUser();
  const me = useQuery(api.profiles.me);
  const following = useQuery(api.profiles.following);
  // Merged streams need the convex-helpers hook to keep pages contiguous.
  const feed = useStreamedQuery(api.posts.feed, me ? {} : "skip", {
    initialNumItems: 10,
  });
  const tiles = usePaginatedQuery(
    api.posts.byAuthor,
    me ? { authorId: me.id } : "skip",
    { initialNumItems: 30 },
  );

  const viewer: Person = me ?? {
    username: user?.username || user?.firstName || "You",
    avatar: user?.imageUrl,
  };

  const updateProfile = useMutation(api.profiles.update);
  const { send, verify } = usePhotoUpload();
  async function saveProfile(
    { username, name, bio }: Details,
    photo?: ImagePicker.ImagePickerAsset,
  ) {
    const avatarMediaId = photo && (await send(photo, "avatar"));
    if (avatarMediaId) await verify(avatarMediaId);
    await updateProfile({ username, displayName: name, bio, avatarMediaId });
  }

  // Hiding affects only Home, for this session.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  function hidePost(id: string) {
    setHidden((current) => new Set(current).add(id));
  }

  const { uploads, publish, retry, discard } = usePublishing();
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
    publish(photo, text);
    setPhoto(undefined);
    // Home shows the upload's progress.
    router.navigate("/home");
    afterShare.current?.();
    afterShare.current = undefined;
  }

  return {
    me,
    viewer,
    following: following ?? [],
    feed,
    homePosts: feed.results.filter((post) => !hidden.has(post.id)),
    tiles,
    saveProfile,
    hidePost,
    createPost,
    uploads,
    retry,
    discard,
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
