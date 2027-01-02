import type { Changes } from "@/account/EditProfile";
import { useLoadOnDemand } from "@/use-load-until";
import { useUser } from "@clerk/expo";
import { preparePhoto } from "@/photos/prepare";
import {
  pickMedia,
  pickPhoto,
  recordVideo,
  takePhoto,
  type Photo,
} from "@/photos/picker";
import { ActionMenu, type Menu } from "@/chat/ActionMenu";
import { dropCopy } from "@/video/local";
import { useRecoveredPhoto } from "@/photos/use-recovered-photo";
import { usePaginatedQuery as useStreamedQuery } from "convex-helpers/react";
import {
  useConvex,
  useMutation,
  usePaginatedQuery,
  useQuery,
} from "convex/react";
import { router } from "expo-router";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
  const loadMorePosts = useLoadOnDemand(feed, homePosts.length, {
    atLeast: 3,
    count: 10,
  });

  const viewer: Person = me ?? {
    username: user?.username || user?.firstName || "You",
    avatar: user?.imageUrl,
  };

  const convex = useConvex();
  const updateProfile = useMutation(api.profiles.update);
  const { send, verify } = usePhotoUpload();
  /** Saves only what was changed, so newer values of the rest stay. */
  async function saveProfile(
    { username, name, bio, interests }: Changes,
    photo?: Photo,
  ) {
    const avatarMediaId =
      photo &&
      (await preparePhoto({
        verify,
        upload: () => send(photo, { purpose: "avatar" }),
      }));
    // Read only now, as the photo may have taken a while.
    const latest = await convex.query(api.profiles.me);
    // An older backend needs all three, so it's given the latest of the rest.
    const rest =
      latest && !latest.savesChanges
        ? {
            username: latest.username,
            displayName: latest.displayName,
            bio: latest.bio,
          }
        : {};
    await updateProfile({
      ...rest,
      ...(username !== undefined && { username }),
      ...(name !== undefined && { displayName: name }),
      ...(bio !== undefined && { bio }),
      ...(avatarMediaId && { avatarMediaId }),
      // One that doesn't know interests would refuse any.
      ...(interests && { interests: [...interests] }),
    });
  }

  function hidePost(id: string) {
    setHidden((current) => new Set(current).add(id));
  }

  const { uploads, publish, retry, discard } = usePublishing();
  const [photo, setPhoto] = useState<Photo>();
  const afterShare = useRef<(() => void) | undefined>(undefined);
  const userId = user?.id ?? "";
  const [menu, setMenu] = useState<Menu>();
  async function choose(from: () => Promise<Photo | undefined>) {
    const chosen = await from();
    if (chosen) setPhoto(chosen);
  }
  function createPost(done?: () => void) {
    afterShare.current = done;
    const purpose = { kind: "post", userId } as const;
    // A backend from before videos only takes photos.
    const hasVideos = !!me?.hasVideos;
    // The same choices as for a story.
    setMenu({
      title: "New post",
      actions: [
        {
          testID: "post-camera",
          label: "Take a photo",
          onPress: () => choose(() => takePhoto(purpose)),
        },
        ...(hasVideos
          ? [
              {
                testID: "post-record",
                label: "Record a video",
                onPress: () => choose(() => recordVideo(purpose)),
              },
            ]
          : []),
        {
          testID: "post-gallery",
          label: "Choose from gallery",
          onPress: () =>
            choose(
              hasVideos
                ? async () => (await pickMedia(purpose, 1)).at(0)
                : () => pickPhoto(purpose),
            ),
        },
      ],
    });
  }

  const { recovered, takeRecovered, holdRecovery } = useRecoveredPhoto(
    me && user?.id,
    setPhoto,
  );
  useEffect(() => (photo ? holdRecovery() : undefined), [photo, holdRecovery]);
  /** The new post was shared or given up. */
  function endPost() {
    setPhoto(undefined);
    if (recovered?.purpose.kind === "post") takeRecovered();
  }

  function share(text: string) {
    if (!photo) return;
    publish(photo, text);
    endPost();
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
    holdRecovery,
    feed,
    homePosts,
    loadMorePosts,
    tiles,
    saveProfile,
    hidePost,
    createPost,
    uploads,
    retry,
    discard,
    menu,
    closeMenu: () => setMenu(undefined),
    photo,
    share,
    close() {
      if (photo) dropCopy(photo);
      endPost();
    },
  };
}

const FeedContext = createContext<ReturnType<typeof useFeedState> | null>(null);
export function FeedSessionProvider({ children }: { children: ReactNode }) {
  const value = useFeedState();
  return (
    <FeedContext.Provider value={value}>
      {children}
      <ActionMenu menu={value.menu} onClose={value.closeMenu} />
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
