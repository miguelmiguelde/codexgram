import { ActionMenu, type Menu } from "@/chat/ActionMenu";
import { useFeedSession } from "@/feed/FeedSession";
import type { Person, Profile } from "@/feed/profiles";
import { usePhotoUpload } from "@/feed/use-photo-upload";
import { useNotice } from "@/Notice";
import {
  pickMedia,
  pickPhotos,
  recordVideo,
  takePhoto,
  type Photo,
} from "@/photos/picker";
import { dropCopy } from "@/video/local";
import { Alert } from "@/alert";
import { useUser } from "@clerk/expo";
import { useMutation, useQuery } from "convex/react";
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { api } from "../../convex/_generated/api";
import { maxPhotos, maxStories } from "../../convex/model/photos";
import { followServerTime, useServerTime } from "./server-time";
import { StoryQueue } from "./story-queue";
import { StoryPreview } from "./StoryPreview";

/** What the row above the feed shows. */
export type StripStories = {
  /** False for a backend from before stories, and until it has answered. */
  isSupported: boolean;
  viewer: Person & { id?: Profile["id"] };
  /** How many the member has themselves. */
  own: number;
  people: readonly { profile: Profile; unseen: boolean }[];
  open: (authorId: Profile["id"]) => void;
  add: () => void;
};

function useStoriesState() {
  const { user } = useUser();
  const userId = user?.id ?? "";
  const { me, viewer, recovered, takeRecovered, holdRecovery } =
    useFeedSession();
  const isSupported = !!me?.hasStories;
  const strip = useQuery(api.stories.strip, isSupported ? {} : "skip");
  useEffect(() => {
    if (isSupported) return followServerTime();
  }, [isSupported]);
  // A backend from before these were told still says what has ended itself.
  const ownEnds = strip?.ownEnds ?? [];
  const time = useServerTime([
    ...ownEnds,
    ...(strip?.people ?? []).flatMap(({ endsAt, unseenEndsAt }) => [
      endsAt ?? Infinity,
      unseenEndsAt ?? Infinity,
    ]),
  ]);
  // One that may be over is left out while it can't be told: it comes back if
  // it isn't. Except for the moment that asking takes, or the row would blink
  // whenever the phone has slept. Setting the clock back brings none back, only
  // the server does.
  const isOn = (end = Infinity) =>
    end === Infinity || ((time.isSure || !time.isLost) && end > time.latest);
  const people = (strip?.people ?? [])
    .filter(({ endsAt }) => isOn(endsAt))
    .map(({ profile, unseen, unseenEndsAt }) => ({
      profile,
      unseen: unseen && isOn(unseenEndsAt ?? undefined),
    }));

  const { send, verify } = usePhotoUpload();
  const publish = useMutation(api.stories.publish);
  const abandon = useMutation(api.media.abandon);
  const notify = useNotice();
  const [queue] = useState(() => {
    // Tells this member's stories apart, on all their phones.
    const session = randomUUID();
    return new StoryQueue({
      upload: (photo, onProgress, signal) =>
        send(photo, { purpose: "post" }, onProgress, signal),
      verify,
      publish: (mediaId, key) =>
        publish({ mediaId, clientId: `${session} ${key}` }),
      abandon: (mediaIds) => abandon({ mediaIds }),
      onDone: (count) =>
        notify(count === 1 ? "Story shared" : `${count} stories shared`),
      onGone: dropCopy,
    });
  });
  const uploads = useSyncExternalStore(queue.subscribe, queue.getBatches);
  const countOwn = (isLeft: (end: number) => boolean) =>
    strip?.ownEnds ? ownEnds.filter(isLeft).length : (strip?.own ?? 0);
  const own = countOwn(isOn);
  /** How many more there's room for. The server has the last word. */
  const room = Math.max(
    0,
    uploads.reduce(
      (left, { items }) => left - items.length,
      maxStories - countOwn((end) => end > time.latest),
    ),
  );

  const [menu, setMenu] = useState<Menu>();
  const [chosen, setChosen] = useState<readonly Photo[]>();
  useEffect(
    () => (chosen ? holdRecovery() : undefined),
    [chosen, holdRecovery],
  );
  // One that Android interrupted. It stays stored until it's shared or not.
  const left = recovered?.purpose.kind === "story" ? recovered : undefined;
  const purpose = { kind: "story", userId } as const;
  // One from before videos only takes photos.
  const hasVideos = !!me?.hasVideos;
  async function fromCamera(take: typeof takePhoto | typeof recordVideo) {
    const photo = await take(purpose);
    if (photo) setChosen([photo]);
  }
  async function fromGallery(limit: number) {
    const pick = hasVideos ? pickMedia : pickPhotos;
    const photos = (await pick(purpose, limit)).slice(0, limit);
    if (photos.length) setChosen(photos);
  }
  function endPreview() {
    if (chosen) setChosen(undefined);
    else takeRecovered();
  }

  /** Whose stories follow each other, as they were when one was opened. */
  const [order, setOrder] = useState<readonly string[]>([]);

  return {
    isSupported,
    viewer: { ...viewer, id: me?.id },
    own,
    people,
    open(authorId: Profile["id"]) {
      setOrder(people.map(({ profile }) => profile.id));
      router.navigate({ pathname: "/story/[id]", params: { id: authorId } });
    },
    add() {
      if (!room)
        return Alert.alert(
          `You can have ${maxStories} stories at a time`,
          "Delete one, or wait until the oldest is a day old.",
        );
      const limit = Math.min(maxPhotos, room);
      setMenu({
        title: "Add to your story",
        actions: [
          {
            testID: "story-camera",
            label: "Take a photo",
            onPress: () => fromCamera(takePhoto),
          },
          ...(hasVideos
            ? [
                {
                  testID: "story-record",
                  label: "Record a video",
                  onPress: () => fromCamera(recordVideo),
                },
              ]
            : []),
          {
            testID: "story-gallery",
            label:
              limit < maxPhotos
                ? `Choose from gallery (up to ${limit})`
                : "Choose from gallery",
            onPress: () => fromGallery(limit),
          },
        ],
      });
    },
    /** Whether any can end, also while they're hidden. */
    canEnd: !!strip && (strip.own > 0 || strip.people.length > 0),
    order,
    uploads,
    retry: queue.retry,
    discard: queue.discard,
    menu,
    closeMenu: () => setMenu(undefined),
    room,
    preview: !isSupported
      ? undefined
      : chosen
        ? { id: "chosen", photos: chosen }
        : left,
    cancel() {
      (chosen ?? left?.photos)?.forEach(dropCopy);
      endPreview();
    },
    share(photos: readonly Photo[]) {
      // Those that were removed from the preview.
      for (const photo of chosen ?? left?.photos ?? [])
        if (!photos.includes(photo)) dropCopy(photo);
      queue.publish(photos);
      endPreview();
      // It shows the upload's progress.
      router.navigate("/home");
    },
  };
}

const StoriesContext = createContext<ReturnType<typeof useStoriesState> | null>(
  null,
);

/** Stories, and adding one from any screen. */
export function StoriesProvider({ children }: { children: ReactNode }) {
  const value = useStoriesState();
  const { menu, closeMenu, preview, room, cancel, share } = value;
  return (
    <StoriesContext.Provider value={value}>
      {children}
      <ActionMenu menu={menu} onClose={closeMenu} />
      {preview && (
        <StoryPreview
          key={preview.id}
          chosen={preview.photos}
          room={room}
          onCancel={cancel}
          onShare={share}
        />
      )}
    </StoriesContext.Provider>
  );
}

export function useStories() {
  const value = useContext(StoriesContext);
  if (!value) throw new Error("Missing StoriesProvider");
  return value;
}
