import type { Details } from "@/account/EditProfile";
import { useLoadUntil } from "@/use-load-until";
import { useUser } from "@clerk/expo";
import { preparePhoto } from "@/photos/prepare";
import {
  pickPhoto,
  recoverPhoto,
  type Photo,
  type PickerPurpose,
} from "@/photos/picker";
import { usePaginatedQuery as useStreamedQuery } from "convex-helpers/react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { router } from "expo-router";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { api } from "../../convex/_generated/api";
import { FeedSheet } from "./FeedSheet";
import type { Person } from "./profiles";
import { usePhotoUpload } from "./use-photo-upload";
import { usePublishing } from "./use-publishing";

function useFeedState() {
  const { user } = useUser();
  const me = useQuery(api.profiles.me);
  const following = usePaginatedQuery(
    api.profiles.following,
    me ? {} : "skip",
    { initialNumItems: 30 },
  );
  // Merged streams need the convex-helpers hook to keep pages contiguous.
  const feed = useStreamedQuery(api.posts.feed, me ? {} : "skip", {
    initialNumItems: 10,
  });
  // Hiding affects only Home, for this session.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const tiles = usePaginatedQuery(
    api.posts.byAuthor,
    me ? { authorId: me.id } : "skip",
    { initialNumItems: 30 },
  );

  const homePosts = feed.results.filter((post) => !hidden.has(post.id));
  // Pages can come back empty, or be hidden entirely. The list only asks once
  // for more, so this keeps going until something appears.
  const [wanted, setWanted] = useState(3);
  useLoadUntil(feed, homePosts.length < wanted, 10);

  const viewer: Person = me ?? {
    username: user?.username || user?.firstName || "You",
    avatar: user?.imageUrl,
  };

  const updateProfile = useMutation(api.profiles.update);
  const { send, verify } = usePhotoUpload();
  async function saveProfile(
    { username, name, bio }: Details,
    photo?: Photo,
  ) {
    const avatarMediaId =
      photo &&
      (await preparePhoto({
        verify,
        upload: () => send(photo, { purpose: "avatar" }),
      }));
    await updateProfile({ username, displayName: name, bio, avatarMediaId });
  }

  function hidePost(id: string) {
    setHidden((current) => new Set(current).add(id));
  }

  const { uploads, publish, retry, discard } = usePublishing();
  const [photo, setPhoto] = useState<Photo>();
  const afterShare = useRef<(() => void) | undefined>(undefined);
  const userId = user?.id ?? "";
  async function createPost(done?: () => void) {
    afterShare.current = done;
    const chosen = await pickPhoto({ kind: "post", userId });
    if (chosen) setPhoto(chosen);
  }

  const { recovered, takeRecovered } = useRecoveredPhoto(
    me && user?.id,
    setPhoto,
  );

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
    following: following.results,
    loadFollowing: () => {
      if (following.status === "CanLoadMore") following.loadMore(30);
    },
    recovered,
    takeRecovered,
    feed,
    homePosts,
    loadMorePosts: () => setWanted(homePosts.length + 3),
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

type Recovered = { purpose: PickerPurpose; photo: Photo };

/** Finishes choosing a photo that Android interrupted by closing the app. */
function useRecoveredPhoto(
  userId: string | null | undefined,
  onPost: (photo: Photo) => void,
) {
  const [recovered, setRecovered] = useState<Recovered>();
  useEffect(() => {
    if (!userId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function recover() {
      const found = await recoverPhoto(userId!);
      if (!current || !found) return;
      const { purpose, photo } = found;
      if (purpose.kind === "post") {
        onPost(photo);
        return;
      }
      setRecovered(found);
      if (purpose.kind === "chat")
        router.navigate({
          pathname: "/chat/[id]",
          params: { id: purpose.to },
        });
      else router.navigate("/account");
    }
    recover();
    // The screen can also be rebuilt without a restart. An ordinary choice has
    // finished by the time this runs, and leaves nothing to recover.
    const subscription = AppState.addEventListener("change", (state) => {
      clearTimeout(timer);
      if (state === "active") timer = setTimeout(recover, 2000);
    });
    return () => {
      current = false;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [userId, onPost]);
  return {
    recovered,
    /** Called by the screen that uses the photo, so it's only used once. */
    takeRecovered: () => setRecovered(undefined),
  };
}

const FeedContext = createContext<ReturnType<typeof useFeedState> | null>(null);
export function FeedSessionProvider({ children }: { children: ReactNode }) {
  const value = useFeedState();
  return (
    <FeedContext.Provider value={value}>
      {children}
      {value.me && value.photo && (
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
