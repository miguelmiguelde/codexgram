// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import StoryScreen from "@/app/story/[id]";
import { LikesProvider } from "@/feed/Likes";
import { ProfileRow } from "@/feed/ProfileRow";
import { NoticeProvider } from "@/Notice";
import type { Photo } from "@/photos/picker";
import { StoriesProvider, useStories } from "@/stories/Stories";
import { setSoundOff } from "@/video/sound";
import { players, playing } from "./expo-video";
import { StoryUploadRow } from "@/stories/StoryUploadRow";

const ana = "a".repeat(20);
const ben = "b".repeat(20);
const cat = "c".repeat(20);
const names: Record<string, string> = {
  [ana]: "ana",
  [ben]: "ben",
  [cat]: "cat",
};
const profile = (id: string) => ({
  id,
  username: names[id],
  displayName: "",
  bio: "",
  own: id === ana,
  following: id !== ana,
});
type Story = {
  id: string;
  seen: boolean;
  createdAt: number;
  expiresAt: number;
  views?: number;
  liked?: boolean;
  video?: { path: string; duration: number };
};
/** What the server has: Ana is the member. */
let server: Record<string, Story[]>;
/** What the server's check of an upload does. */
let checking: () => Promise<unknown>;
let isSupported: boolean;
let hasVideos: boolean;
let isOld: boolean;
/** How far the server's clock is ahead of the phone's. */
let ahead: number;
let viewed: { results: object[]; status: string };
let recovered: object | undefined;
let routeId: string;
let isReadOut: boolean;
/** Photos that don't load. */
let broken: Set<string>;
/** Photos that are still on their way. */
let slow: Set<string>;
const markSeen = vi.fn();
const remove = vi.fn();
const setLike = vi.fn();
const publish = vi.fn();
const upload = vi.fn();
const alert = vi.fn();
const announce = vi.fn();
const pickPhotos = vi.fn();
const pickMedia = vi.fn();
const recordVideo = vi.fn();
const abandon = vi.fn();
const takePhoto = vi.fn();
const takeRecovered = vi.fn();
const holdRecovery = vi.fn(() => () => {});
const retryPhoto = vi.fn();
const router = vi.hoisted(() => ({
  back: vi.fn(),
  canGoBack: vi.fn(() => true),
  navigate: vi.fn(),
  replace: vi.fn(),
}));
const app = vi.hoisted(() => ({
  currentState: "active",
  focused: true,
  listeners: new Set<(state: string) => void>(),
}));
/** Android opens what was chosen at once, not after the menu slid away. */
const platform = vi.hoisted(() => ({ OS: "android" }));

const readerListeners = new Set<(isOn: boolean) => void>();

const lastEnd = (stories: Story[]) =>
  stories.length
    ? Math.max(...stories.map(({ expiresAt }) => expiresAt))
    : null;
const answers: Record<string, (args: never) => unknown> = {
  "stories:strip": () => {
    const others = Object.keys(server).filter(
      (id) => id !== ana && server[id].length,
    );
    const people = others.map((id) => ({
      profile: profile(id),
      unseen: server[id].some(({ seen }) => !seen),
      endsAt: lastEnd(server[id])!,
      unseenEndsAt: lastEnd(server[id].filter(({ seen }) => !seen)),
    }));
    const own = server[ana] ?? [];
    const ownEnds = own.map(({ expiresAt }) => expiresAt);
    // From before phones were told when they end.
    if (isOld)
      return {
        own: own.length,
        people: people.map(({ profile, unseen }) => ({ profile, unseen })),
      };
    return { own: own.length, ownEnds, people };
  },
  "stories:byAuthor": ({ authorId }: { authorId: string }) =>
    server[authorId]?.length
      ? {
          author: profile(authorId),
          stories: server[authorId].map(({ expiresAt, ...story }) => ({
            ...story,
            ...(!isOld && { expiresAt }),
            photo: `/story-photos/${story.id}/full`,
          })),
        }
      : null,
};
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip"
      ? undefined
      : answers[getFunctionName(query)](args as never),
  usePaginatedQuery: () => ({ ...viewed, loadMore: () => {} }),
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    ({
      "stories:view": markSeen,
      "stories:remove": remove,
      "stories:setLike": setLike,
      "stories:publish": publish,
      "media:abandon": abandon,
    })[getFunctionName(mutation)],
}));
vi.mock("react-native", async () => {
  const native = (await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
    announce: (text) => announce(text),
    isReadOut: () => isReadOut,
    platform,
    appState: {
      get currentState() {
        return app.currentState;
      },
      addEventListener: (_: string, listener: (state: string) => void) => {
        app.listeners.add(listener);
        return { remove: () => void app.listeners.delete(listener) };
      },
    },
  });
  type List = Parameters<typeof native.FlatList>[0];
  type Extras = Record<"ListHeaderComponent" | "ListEmptyComponent", ReactNode>;
  return {
    ...native,
    AccessibilityInfo: {
      ...native.AccessibilityInfo,
      addEventListener: (_: string, listener: (isOn: boolean) => void) => {
        readerListeners.add(listener);
        return { remove: () => void readerListeners.delete(listener) };
      },
    },
    StyleSheet: { create: (styles: object) => styles, absoluteFill: {} },
    FlatList: ({
      ListHeaderComponent,
      ListEmptyComponent,
      ...props
    }: List & Extras) => (
      <>
        {ListHeaderComponent}
        <native.FlatList {...props} />
        {!props.data.length && ListEmptyComponent}
      </>
    ),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  const fade = { duration: () => fade };
  return {
    default: { View },
    FadeIn: fade,
    FadeOut: fade,
    Easing: {},
    ReduceMotion: {},
    cancelAnimation: () => {},
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => false,
    useSharedValue: () => ({ get: () => 0, set: () => {} }),
    withTiming: () => 0,
  };
});
vi.mock("react-native-worklets", () => ({ scheduleOnRN: () => {} }));
vi.mock("expo-router", () => ({
  router,
  useLocalSearchParams: () => ({ id: routeId }),
  useIsFocused: () => app.focused,
}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-linear-gradient", () => ({
  LinearGradient: ({
    colors,
    children,
  }: {
    colors: string[];
    children: ReactNode;
  }) => <div data-colors={colors.join()}>{children}</div>,
}));
vi.mock("expo-image", async () => {
  const { useEffect } = await import("react");
  type Props = {
    testID?: string;
    source?: unknown;
    accessibilityLabel?: string;
    onLoad?: () => void;
    onError?: () => void;
  };
  function Image({
    testID,
    source,
    accessibilityLabel,
    onLoad,
    onError,
  }: Props) {
    const name = String(source);
    useEffect(() => {
      if (testID !== "story-photo" || slow.has(name)) return;
      if (broken.has(name)) onError?.();
      else onLoad?.();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [name]);
    return (
      <div
        data-testid={testID}
        data-source={name}
        aria-label={accessibilityLabel}
      />
    );
  }
  return { Image };
});
vi.mock("@/session/ConvexSession", () => {
  // The same each time, as in the app.
  const session = {
    photoToken: { peek: () => "token", get: async () => "token" },
  };
  return { useSessionState: () => session };
});
vi.mock("@/config", () => ({
  config: { convexSiteUrl: "https://test.convex.site" },
}));
vi.mock("@/photos/MemberPhoto", async () => {
  const { useState } = await import("react");
  return {
    MemberPhoto: ({ source }: { source: string }) => (
      <div data-testid="ahead" data-source={source} />
    ),
    useMemberPhoto: (path: string) => {
      const [failed, setFailed] = useState(false);
      return {
        source: path.split("/")[2],
        failed,
        onError: () => setFailed(true),
        retry: () => {
          retryPhoto();
          broken.clear();
          setFailed(false);
        },
      };
    },
  };
});
let ids = 0;
vi.mock("expo-crypto", () => ({ randomUUID: () => `phone${++ids}` }));
vi.mock("@clerk/expo", () => ({ useUser: () => ({ user: { id: "u1" } }) }));
vi.mock("@/photos/picker", () => ({
  pickPhotos: (...args: unknown[]) => pickPhotos(...args),
  pickMedia: (...args: unknown[]) =>
    (hasVideos ? pickMedia : pickPhotos)(...args),
  recordVideo: (...args: unknown[]) => recordVideo(...args),
  takePhoto: (...args: unknown[]) => takePhoto(...args),
}));
vi.mock("@/feed/use-photo-upload", () => ({
  usePhotoUpload: () => ({ send: upload, verify: () => checking() }),
}));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({
    me: { id: ana, hasStories: isSupported || undefined, hasVideos },
    viewer: { username: "ana" },
    recovered,
    takeRecovered,
    holdRecovery,
  }),
}));

/** Home's part of it. */
function Row() {
  const stories = useStories();
  return (
    <>
      <ProfileRow
        profiles={[ben, cat].map(profile) as never}
        stories={stories}
        onSelect={({ id }) => router.navigate(`profile ${id}`)}
        onEndReached={() => {}}
      />
      {stories.uploads.map((one) => (
        <StoryUploadRow
          key={one.key}
          batch={one}
          onRetry={() => stories.retry(one.key)}
          onDiscard={(item) => stories.discard(one.key, item)}
        />
      ))}
    </>
  );
}

let root: { render: (node: ReactNode) => void; unmount: () => void };
let screen: ReactNode;
const render = (node: ReactNode = screen) =>
  act(async () => {
    screen = node;
    root.render(
      <NoticeProvider>
        {/* A new one each time, so what the server says now is asked for. */}
        <LikesProvider>
          <StoriesProvider>{node}</StoriesProvider>
        </LikesProvider>
      </NoticeProvider>,
    );
  });
const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const tap = (testID: string) => act(async () => find(testID)!.click());
const press = (testID: string, type: "mousedown" | "mouseup") =>
  act(
    async () =>
      void find(testID)!.dispatchEvent(new Event(type, { bubbles: true })),
  );
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** The app leaves the screen, or comes back. */
const turn = (state: string) =>
  act(async () => {
    app.currentState = state;
    for (const listener of app.listeners) listener(state);
  });
const label = (testID: string) => find(testID)!.getAttribute("aria-label");
const shown = () => find("story-photo")?.dataset.source;
const answer = (title: string, button: string) =>
  act(async () => {
    const [heading, , buttons] = alert.mock.lastCall!;
    expect(heading).toBe(title);
    buttons.find(({ text }: { text: string }) => text === button).onPress?.();
  });
const day = 24 * 60 * 60 * 1000;
const story = (id: string, seen = false, views?: number): Story => ({
  id,
  seen,
  createdAt: Date.now() - 1000 + Number(id.slice(1)),
  expiresAt: Date.now() - 1000 + Number(id.slice(1)) + day,
  ...(views !== undefined && { views }),
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  server = {};
  isSupported = true;
  checking = async () => null;
  hasVideos = true;
  isOld = false;
  ahead = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      headers: new Headers({
        Date: new Date(Date.now() + ahead).toUTCString(),
      }),
    })),
  );
  viewed = { results: [], status: "Exhausted" };
  recovered = undefined;
  isReadOut = false;
  broken = new Set();
  slow = new Set();
  ids = 0;
  app.currentState = "active";
  app.focused = true;
  platform.OS = "android";
  vi.clearAllMocks();
  router.canGoBack.mockReturnValue(true);
  markSeen.mockReset().mockResolvedValue(null);
  remove.mockReset().mockResolvedValue(null);
  setLike.mockReset().mockResolvedValue(null);
  publish.mockReset().mockResolvedValue(null);
  upload.mockReset().mockResolvedValue("media1");
  pickPhotos.mockReset();
  pickMedia.mockReset();
  recordVideo.mockReset();
  setSoundOff(true);
  abandon.mockReset().mockResolvedValue(null);
  takePhoto.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the row on Home", () => {
  const ring = (testID: string) =>
    find(testID)!.querySelector<HTMLElement>("[data-colors]")!.dataset.colors;

  test("tells new, seen and no stories apart, to see and to hear", async () => {
    server = { [ben]: [story("b1", true), story("b2")] };
    await render(<Row />);
    const fresh = ring(`profile-${ben}`);
    expect(label(`profile-${ben}`)).toBe("ben’s story, new");
    // Without any, it leads to the profile as before.
    expect(ring(`profile-${cat}`)).toBe("transparent,transparent");
    expect(label(`profile-${cat}`)).toBe("View cat’s profile");
    await tap(`profile-${cat}`);
    expect(router.navigate).toHaveBeenLastCalledWith(`profile ${cat}`);

    server[ben] = [story("b1", true), story("b2", true)];
    await render(<Row />);
    expect(label(`profile-${ben}`)).toBe("ben’s story, already seen");
    expect([fresh, "transparent,transparent"]).not.toContain(
      ring(`profile-${ben}`),
    );
    await tap(`profile-${ben}`);
    expect(router.navigate).toHaveBeenLastCalledWith({
      pathname: "/story/[id]",
      params: { id: ben },
    });
  });

  test("lists each person once", async () => {
    server = { [cat]: [story("c1")] };
    await render(<Row />);
    expect(
      document.querySelectorAll(`[data-testid="profile-${cat}"]`),
    ).toHaveLength(1);
  });

  test("the member's own opens, with a separate button to add another", async () => {
    await render(<Row />);
    expect(find("own-story")).toBe(null);
    await tap("add-story");
    expect(find("story-gallery")).not.toBe(null);
    await tap("menu-cancel");

    server = { [ana]: [story("a1"), story("a2")] };
    await render(<Row />);
    expect(label("own-story")).toBe("Your story, 2 photos or videos");
    await tap("own-story");
    expect(router.navigate).toHaveBeenLastCalledWith({
      pathname: "/story/[id]",
      params: { id: ana },
    });
    expect(find("story-gallery")).toBe(null);
    await tap("add-story");
    expect(find("story-gallery")).not.toBe(null);
  });

  test("a backend from before stories leaves the people, and nothing to add", async () => {
    isSupported = false;
    server = { [ben]: [story("b1")] };
    await render(<Row />);
    expect(label(`profile-${ben}`)).toBe("View ben’s profile");
    await tap("add-story");
    expect(find("story-gallery")).toBe(null);
  });
});

describe("adding one", () => {
  // As with a backend from before videos. Those with them are further down.
  beforeEach(() => void (hasVideos = false));
  const photo = { uri: "file:///a.jpg", width: 3, height: 2 } as Photo;
  async function choose(
    from: "story-gallery" | "story-camera" = "story-gallery",
  ) {
    await tap("add-story");
    await tap(from);
  }

  test.each([
    ["story-gallery", pickPhotos, [photo], [10]],
    ["story-camera", takePhoto, photo, []],
  ] as const)(
    "from %s shows it first, and shares it once",
    async (from, picker, picked, limit) => {
      picker.mockResolvedValue(picked);
      await render(<Row />);
      await choose(from);
      expect(picker).toHaveBeenCalledWith(
        { kind: "story", userId: "u1" },
        ...limit,
      );
      // On its own, there's nothing to go through or remove.
      expect(find("story-remove")).toBe(null);
      expect(find("story-thumbnail-0")).toBe(null);
      expect(upload).not.toHaveBeenCalled();
      await act(async () => {
        const share = find("story-share")!;
        share.click();
        share.click();
      });
      expect(find("story-share")).toBe(null);
      expect(upload).toHaveBeenCalledTimes(1);
      expect(upload.mock.calls[0].slice(0, 2)).toEqual([
        photo,
        { purpose: "post" },
      ]);
      expect(publish.mock.calls).toEqual([
        [{ mediaId: "media1", clientId: "phone1 1" }],
      ]);
      expect(find("upload-row")).toBe(null);
      expect(find("notice")!.textContent).toBe("Story shared");
    },
  );

  test.each(["story-cancel", "modal-back"])(
    "%s shares nothing",
    async (how) => {
      pickPhotos.mockResolvedValue([photo]);
      await render(<Row />);
      await choose();
      // The menu, which is closed, has none.
      await tap(how);
      expect(find("story-share")).toBe(null);
      expect(upload).not.toHaveBeenCalled();
    },
  );

  test("closing the gallery changes nothing", async () => {
    pickPhotos.mockResolvedValue([]);
    await render(<Row />);
    await choose();
    expect(find("story-share")).toBe(null);
  });

  test("a failure stays with a way to try again, as the same story", async () => {
    pickPhotos.mockResolvedValue([photo]);
    publish
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new ConvexError("You can have up to 30 stories"));
    await render(<Row />);
    await choose();
    await tap("story-share");
    expect(find("upload-row")!.textContent).toContain(
      "Couldn’t share your story",
    );
    expect(find("notice")).toBe(null);
    await tap("retry-upload");
    expect(find("upload-row")!.textContent).toContain("up to 30");
    await tap("retry-upload");
    expect(find("upload-row")).toBe(null);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(
      new Set(publish.mock.calls.map(([{ clientId }]) => clientId)).size,
    ).toBe(1);
  });

  test("a failed upload can be discarded, and others go on", async () => {
    pickPhotos
      .mockResolvedValueOnce([photo])
      .mockResolvedValueOnce([{ ...photo }]);
    upload.mockRejectedValueOnce(new Error("offline"));
    await render(<Row />);
    for (let i = 0; i < 2; i++) {
      await choose();
      await tap("story-share");
    }
    // Each is a story of its own.
    expect(publish.mock.calls).toEqual([
      [{ mediaId: "media1", clientId: "phone1 2" }],
    ]);
    await tap("discard-upload");
    expect(find("upload-row")).toBe(null);
  });

  test("one that Android interrupted is shown again, until it's shared or not", async () => {
    recovered = { id: "r1", purpose: { kind: "story" }, photos: [photo] };
    await render(<Row />);
    expect(find("story-share")).not.toBe(null);
    await tap("story-cancel");
    expect(takeRecovered).toHaveBeenCalledTimes(1);
    recovered = { id: "r2", purpose: { kind: "post" }, photos: [photo] };
    await render(<Row />);
    expect(find("story-share")).toBe(null);
  });
});

describe("adding several", () => {
  beforeEach(() => void (hasVideos = false));
  const named = (...names: string[]) =>
    names.map((uri) => ({ uri, width: 3, height: 2 })) as Photo[];
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) => story(`a${i}`, true));
  async function choose(...names: string[]) {
    pickPhotos.mockResolvedValueOnce(named(...names));
    await tap("add-story");
    await tap("story-gallery");
  }
  const text = (testID: string) => find(testID)!.textContent;
  const large = () => find("story-chosen")!.dataset.source;
  const sent = () => upload.mock.calls.map(([{ uri }]) => uri);
  beforeEach(() => {
    upload.mockImplementation(async ({ uri }: Photo) => uri);
  });

  test("shows each, and shares those that weren't removed, in order", async () => {
    await render(<Row />);
    await choose("a", "b", "c", "d");
    expect(text("story-position")).toBe("1 of 4");
    expect(large()).toBe("a");
    expect(text("story-share")).toBe("Share 4 photos to your story");
    await tap("story-thumbnail-1");
    expect(large()).toBe("b");
    expect(label("story-remove")).toBe("Remove photo 2");
    await tap("story-remove");
    // The next one takes its place.
    expect(large()).toBe("c");
    expect(text("story-position")).toBe("2 of 3");
    expect(find("story-thumbnail-3")).toBe(null);
    expect(announce).toHaveBeenLastCalledWith("Photo removed, 3 left");
    expect(upload).not.toHaveBeenCalled();
    await act(async () => {
      const share = find("story-share")!;
      share.click();
      share.click();
    });
    expect(publish.mock.calls).toEqual([
      [{ mediaId: "a", clientId: "phone1 1" }],
      [{ mediaId: "c", clientId: "phone1 2" }],
      [{ mediaId: "d", clientId: "phone1 3" }],
    ]);
    expect(find("batch-row")).toBe(null);
    expect(find("notice")!.textContent).toBe("3 stories shared");
  });

  test("removing all but the last leaves an ordinary single photo", async () => {
    await render(<Row />);
    await choose("a", "b");
    await tap("story-thumbnail-1");
    await tap("story-remove");
    expect(large()).toBe("a");
    expect(find("story-remove")).toBe(null);
    expect(text("story-share")).toBe("Share to your story");
    await tap("story-share");
    expect(sent()).toEqual(["a"]);
    expect(find("notice")!.textContent).toBe("Story shared");
  });

  test("cancelling the preview shares none", async () => {
    await render(<Row />);
    await choose("a", "b");
    await tap("story-cancel");
    expect(find("story-share")).toBe(null);
    expect(upload).not.toHaveBeenCalled();
  });

  test("the gallery only offers as many as there's room for", async () => {
    server = { [ana]: many(27) };
    await render(<Row />);
    await tap("add-story");
    expect(text("story-gallery")).toBe("Choose from gallery (up to 3)");
    // Some galleries don't keep to it.
    pickPhotos.mockResolvedValueOnce(named("a", "b", "c", "d"));
    await tap("story-gallery");
    expect(pickPhotos.mock.lastCall![1]).toBe(3);
    expect(text("story-position")).toBe("1 of 3");
  });

  test("those on their way take up room too", async () => {
    server = { [ana]: many(27) };
    upload.mockReturnValue(new Promise(() => {}));
    await render(<Row />);
    await choose("a", "b");
    await tap("story-share");
    await tap("add-story");
    expect(text("story-gallery")).toBe("Choose from gallery (up to 1)");
  });

  test("with no room left it says so instead", async () => {
    server = { [ana]: many(30) };
    await render(<Row />);
    await tap("add-story");
    expect(find("story-gallery")).toBe(null);
    await answer("You can have 30 stories at a time", "OK");
  });

  test("when room runs out meanwhile, some have to be removed first", async () => {
    server = { [ana]: many(20) };
    await render(<Row />);
    await choose("a", "b", "c");
    // Added on another phone.
    server = { [ana]: many(28) };
    await render();
    expect(text("story-hint")).toContain("room for 2 more. Remove a photo");
    await tap("story-share");
    expect(upload).not.toHaveBeenCalled();
    await tap("story-remove");
    await tap("story-share");
    expect(sent()).toEqual(["b", "c"]);
  });

  test("shows how far it is, and can be cancelled midway", async () => {
    upload.mockImplementation(({ uri }: Photo, _: object, onProgress) => {
      if (uri === "a") return Promise.resolve(uri);
      onProgress(0.5);
      return uri === "b" ? new Promise(() => {}) : Promise.resolve(uri);
    });
    await render(<Row />);
    await choose("a", "b", "c");
    await tap("story-share");
    expect(text("batch-row")).toContain("Sharing 2 of 3…");
    expect(find("batch-retry")).toBe(null);
    await tap("batch-cancel");
    expect(find("batch-row")).toBe(null);
    expect(publish).toHaveBeenCalledTimes(1);
    // The one that was stored already.
    expect(abandon.mock.calls).toEqual([[{ mediaIds: ["c"] }]]);
    expect(find("notice")!.textContent).toBe("Story shared");
  });

  test("once the last one is being published, it's finishing up and can't be cancelled", async () => {
    let finish!: () => void;
    publish.mockResolvedValueOnce(null).mockReturnValueOnce(
      new Promise<null>((done) => {
        finish = () => done(null);
      }),
    );
    await render(<Row />);
    await choose("a", "b");
    await tap("story-share");
    expect(text("batch-row")).toBe("Finishing up…");
    expect(find("batch-cancel")).toBe(null);
    await act(async () => finish());
    expect(find("batch-row")).toBe(null);
    expect(find("notice")!.textContent).toBe("2 stories shared");
  });

  test("cancelling while one is being published leaves just that to finish", async () => {
    let refuse!: (error: Error) => void;
    publish.mockReturnValueOnce(
      new Promise((_, fail) => {
        refuse = fail;
      }),
    );
    await render(<Row />);
    await choose("a", "b");
    await tap("story-share");
    expect(text("batch-row")).toContain("Sharing 1 of 2…");
    await tap("batch-cancel");
    expect(text("batch-row")).toBe("Finishing up…");
    // If that fails, there's something to give up again.
    await act(async () => refuse(new ConvexError("Busy")));
    expect(text("batch-row")).toContain("Busy");
    await tap("batch-cancel");
    expect(find("batch-row")).toBe(null);
  });

  test("a failed one can be tried again or skipped, without mixing them up", async () => {
    upload
      .mockImplementationOnce(async () => "a")
      .mockRejectedValueOnce(new ConvexError("Too large."))
      .mockImplementationOnce(async () => "c")
      .mockRejectedValueOnce(new ConvexError("Too large."));
    await render(<Row />);
    await choose("a", "b", "c", "d");
    await tap("story-share");
    expect(text("batch-row")).toContain("Couldn’t share 2 of 4 photos");
    expect(text("batch-row")).toContain(
      "Too large. The next photo is waiting for this one.",
    );
    expect(publish).toHaveBeenCalledTimes(1);
    // Only the first of the two, so the next one is asked about by itself.
    await tap("batch-skip");
    expect(text("batch-row")).toContain("Couldn’t share 1 of 3 photos");
    expect(publish.mock.lastCall![0].mediaId).toBe("c");
    await tap("batch-retry");
    expect(publish.mock.calls.map(([{ mediaId }]) => mediaId)).toEqual([
      "a",
      "c",
      "d",
    ]);
    expect(find("batch-row")).toBe(null);
  });

  test("all that Android interrupted are shown again", async () => {
    recovered = {
      id: "r1",
      purpose: { kind: "story" },
      photos: named("a", "b"),
    };
    await render(<Row />);
    expect(text("story-position")).toBe("1 of 2");
    await tap("story-share");
    expect(sent()).toEqual(["a", "b"]);
    expect(takeRecovered).toHaveBeenCalledTimes(1);
  });
});

describe("a story whose time is up, though the server hasn't said so", () => {
  const ending = (id: string, ms: number, seen = false) => ({
    ...story(id, seen),
    expiresAt: Date.now() + ms,
  });
  /** The clock goes on while the app is away, but nothing runs. */
  const sleep = async (ms: number) => {
    await turn("background");
    vi.setSystemTime(Date.now() + ms);
  };
  async function open(id: string) {
    await render(<Row />);
    await tap(id === ana ? "own-story" : `profile-${id}`);
    routeId = id;
    await render(<StoryScreen />);
  }

  test("leaves the row at that very moment", async () => {
    server = { [ben]: [ending("b1", 60_000)], [ana]: [ending("a1", 90_000)] };
    await render(<Row />);
    await pass(59_999);
    expect(label(`profile-${ben}`)).toBe("ben’s story, new");
    await pass(1);
    expect(label(`profile-${ben}`)).toBe("View ben’s profile");
    expect(find("own-story")).not.toBe(null);
    await pass(30_000);
    expect(find("own-story")).toBe(null);
  });

  test("no longer makes someone new, or takes up room", async () => {
    server = {
      [ben]: [ending("b1", 60_000), story("b2", true)],
      [ana]: Array.from({ length: 30 }, (_, i) =>
        ending(`a${i}`, i ? day : 60_000),
      ),
    };
    await render(<Row />);
    expect(label("own-story")).toBe("Your story, 30 photos or videos");
    await pass(60_000);
    expect(label(`profile-${ben}`)).toBe("ben’s story, already seen");
    expect(label("own-story")).toBe("Your story, 29 photos or videos");
    await tap("add-story");
    expect(find("story-gallery")!.textContent).toContain("up to 1");
  });

  test("leaves the row when the app comes back after it", async () => {
    server = { [ben]: [ending("b1", 60_000)] };
    await render(<Row />);
    await sleep(60_000);
    expect(label(`profile-${ben}`)).toBe("ben’s story, new");
    await turn("active");
    expect(label(`profile-${ben}`)).toBe("View ben’s profile");
  });

  test("goes from the viewer, even while paused", async () => {
    server = {
      [ben]: [ending("b1", 60_000), story("b2")],
      [cat]: [ending("c1", 90_000)],
    };
    await open(ben);
    await tap("story-pause");
    await pass(60_000);
    expect(shown()).toBe("b2");
    await tap("story-next");
    expect(shown()).toBe("c1");
    await pass(30_000);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  test("goes from the viewer when the app comes back, without being seen", async () => {
    slow.add("b1");
    server = { [ben]: [ending("b1", 60_000), story("b2")] };
    await open(ben);
    expect(shown()).toBe("b1");
    await sleep(60_000);
    await turn("active");
    expect(shown()).toBe("b2");
    expect(markSeen.mock.calls).toEqual([[{ id: "b2" }]]);
  });

  test("isn't opened, or loaded ahead", async () => {
    server = { [ben]: [story("b1"), ending("b2", -1), story("b3")], [cat]: [] };
    await open(ben);
    expect(label("story-photo")).toMatch(/1 of 2/);
    expect(find("ahead")!.dataset.source).toBe("/story-photos/b3/full");
    server[ben] = [ending("b2", -1)];
    routeId = cat;
    await render(<Row />);
    expect(label(`profile-${ben}`)).toBe("View ben’s profile");
  });

  test("goes by the server's clock on a phone that's set wrong", async () => {
    // An hour behind the server, so everything looks an hour younger.
    ahead = 3_600_000;
    server = {
      [ben]: [ending("b1", 1_800_000)],
      [cat]: [ending("c1", 5_400_000)],
    };
    await render(<Row />);
    expect(label(`profile-${ben}`)).toBe("View ben’s profile");
    expect(label(`profile-${cat}`)).toBe("cat’s story, new");
    // Two days ahead. Nothing goes early.
    await act(async () => root.unmount());
    root = createRoot(document.body.firstElementChild!);
    ahead = -2 * day;
    server = { [ben]: [ending("b1", -day)] };
    await render(<Row />);
    expect(label(`profile-${ben}`)).toBe("ben’s story, new");
  });

  test("a backend that doesn't say when they end works as before", async () => {
    isOld = true;
    server = { [ben]: [story("b1")], [ana]: [story("a1")] };
    await open(ben);
    expect(shown()).toBe("b1");
    await render(<Row />);
    expect(label("own-story")).toBe("Your story, 1 photo or video");
    await pass(day);
    expect(label(`profile-${ben}`)).toBe("ben’s story, new");
  });
});

describe("a phone whose clock is set, or that slept", () => {
  const minute = 60_000;
  const hour = 60 * minute;
  /** One that ends this long from now, by the server's clock. */
  const ending = (id: string, ms: number, seen = false) => ({
    ...story(id, seen),
    createdAt: Date.now() + ahead + ms - day,
    expiresAt: Date.now() + ahead + ms,
  });
  /** Someone, or the network, sets the clock. No time passes. */
  const setClock = (by: number) => {
    vi.setSystemTime(Date.now() + by);
    ahead -= by;
  };
  /** Only the phone's clock goes on. All else stands still. */
  const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const respond = async () => ({
    headers: new Headers({ Date: new Date(Date.now() + ahead).toUTCString() }),
  });
  const offline = () =>
    vi.mocked(fetch).mockImplementation(() => Promise.reject(new Error()));
  const online = () => vi.mocked(fetch).mockImplementation(respond as never);
  /** The server takes its time, until the returned function is called. */
  function delay() {
    const waiting: ((value: unknown) => void)[] = [];
    vi.mocked(fetch).mockImplementation(
      () => new Promise((resolve) => waiting.push(resolve as never)),
    );
    return () =>
      act(async () => {
        const answer = await respond();
        for (const resolve of waiting.splice(0)) resolve(answer);
      });
  }
  async function open(id: string) {
    await render(<Row />);
    await tap(id === ana ? "own-story" : `profile-${id}`);
    routeId = id;
    await render(<StoryScreen />);
  }
  const isCovered = () =>
    find("story")?.getAttribute("aria-hidden") === "true" &&
    find("story-loading") !== null;
  const stay = () => {
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  };

  test.each([
    ["forward", 2 * day],
    ["back", -2 * day],
  ])("set %s while in front, nothing goes early or late", async (_, by) => {
    server = {
      [ben]: [ending("b1", 10 * minute)],
      [cat]: [ending("c1", 20 * minute)],
    };
    await open(ben);
    await tap("story-pause");
    offline();
    setClock(by);
    await render();
    await pass(10 * minute - 1);
    expect(shown()).toBe("b1");
    expect(isCovered()).toBe(false);
    await pass(1);
    expect(shown()).toBe("c1");
    stay();
    await render(<Row />);
    expect(label(`profile-${ben}`)).toBe("View ben’s profile");
    expect(label(`profile-${cat}`)).toBe("cat’s story, new");
    await pass(10 * minute);
    expect(label(`profile-${cat}`)).toBe("View cat’s profile");
  });

  test.each([
    ["forward", 2 * day],
    ["back", -2 * day],
  ])(
    "set %s while away, a paused story waits for the server and is still there",
    async (_, by) => {
      server = { [ben]: [ending("b1", hour), ending("b2", 2 * hour)] };
      await open(ben);
      await pass(3000);
      await tap("story-pause");
      await turn("background");
      setClock(by);
      const arrive = delay();
      await turn("active");
      expect(isCovered()).toBe(true);
      await pass(2000);
      stay();
      await arrive();
      expect(isCovered()).toBe(false);
      expect(shown()).toBe("b1");
      expect(label("story-pause")).toBe("Play story");
      stay();
      // Its time went on from where it was.
      await tap("story-pause");
      await pass(1990);
      expect(shown()).toBe("b1");
      await pass(10);
      expect(shown()).toBe("b2");
    },
  );

  test.each(["ios", "android"])(
    "back from sleep on %s, the first answer is enough, as a second may never come",
    async (os) => {
      platform.OS = os;
      server = { [ben]: [ending("b1", hour), ending("b2", 9 * hour)] };
      await open(ben);
      await turn("background");
      sleep(2 * hour);
      const arrive = delay();
      const first = vi.mocked(fetch).getMockImplementation()!;
      // Whatever else is asked is never answered.
      vi.mocked(fetch)
        .mockClear()
        .mockImplementation(() => new Promise(() => {}))
        .mockImplementationOnce(first);
      await turn("active");
      await pass(500);
      expect(isCovered()).toBe(true);
      await arrive();
      expect(isCovered()).toBe(false);
      // The other one ended meanwhile.
      expect(shown()).toBe("b2");
      await pass(4000);
      expect(isCovered()).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(1);
      stay();
    },
  );

  test("one that ended while the clock was set back isn't shown again", async () => {
    server = {
      [ben]: [ending("b1", hour), ending("b2", 9 * hour)],
      [cat]: [ending("c1", hour)],
    };
    slow.add("b1");
    await open(ben);
    await turn("background");
    sleep(2 * hour);
    setClock(-3 * hour);
    const arrive = delay();
    await turn("active");
    expect(isCovered()).toBe(true);
    expect(markSeen).not.toHaveBeenCalled();
    await arrive();
    expect(shown()).toBe("b2");
    expect(markSeen.mock.calls).toEqual([[{ id: "b2" }]]);
    await tap("story-next");
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  test("while the server can't be reached it stays covered, and is asked again", async () => {
    server = { [ben]: [ending("b1", hour)] };
    await open(ben);
    await turn("background");
    setClock(2 * day);
    offline();
    await turn("active");
    await pass(20 * minute);
    expect(isCovered()).toBe(true);
    stay();
    // It can be left.
    expect(find("story-close")).not.toBe(null);
    // Every 30 seconds at most.
    vi.mocked(fetch).mockClear();
    await pass(5 * minute);
    expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(9);
    expect(vi.mocked(fetch).mock.calls.length).toBeLessThanOrEqual(11);
    online();
    await pass(30_000);
    expect(isCovered()).toBe(false);
    expect(shown()).toBe("b1");
    stay();
  });

  test("one that's over whatever the clock says goes without the server", async () => {
    server = { [ben]: [ending("b1", 10 * minute)] };
    await open(ben);
    await turn("background");
    setClock(-day);
    offline();
    await turn("active");
    await pass(10 * minute - 1);
    expect(isCovered()).toBe(true);
    stay();
    await pass(1);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  test("coming back without either changes nothing, even offline", async () => {
    server = { [ben]: [ending("b1", hour), ending("b2", hour)] };
    await open(ben);
    offline();
    await turn("background");
    await pass(minute);
    await turn("active");
    expect(isCovered()).toBe(false);
    await pass(5000);
    expect(shown()).toBe("b2");
  });

  test("an answer from before it was away, or that took too long, doesn't count", async () => {
    server = { [ben]: [ending("b1", hour)] };
    await open(ben);
    await turn("background");
    setClock(day);
    const early = delay();
    await turn("active");
    await turn("background");
    sleep(2 * hour);
    const late = delay();
    await turn("active");
    ahead -= 2 * hour;
    await early();
    expect(isCovered()).toBe(true);
    ahead += 2 * hour;
    // Given up on. The next one says so in time.
    await pass(11_000);
    offline();
    ahead -= 2 * hour;
    await late();
    expect(isCovered()).toBe(true);
    stay();
    ahead += 2 * hour;
    online();
    await pass(30_000);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  test("opened before the server's time is known, it waits to choose one", async () => {
    // A phone that's two days behind.
    ahead = 2 * day;
    server = { [ben]: [ending("b1", -minute), ending("b2", hour)] };
    routeId = ben;
    const arrive = delay();
    await render(<StoryScreen />);
    expect(shown()).toBeUndefined();
    expect(find("story-loading")).not.toBe(null);
    await arrive();
    expect(shown()).toBe("b2");
    expect(label("story-photo")).toMatch(/1 of 1/);
    // And one that's ahead.
    await act(async () => root.unmount());
    root = createRoot(document.body.firstElementChild!);
    ahead = -2 * day;
    server = { [ben]: [ending("b3", hour)] };
    const arriveToo = delay();
    await render(<StoryScreen />);
    expect(find("story-unavailable")).toBe(null);
    await arriveToo();
    expect(shown()).toBe("b3");
    stay();
  });

  test("the row brings back what the clock had hidden", async () => {
    server = {
      [ben]: [ending("b1", hour)],
      [ana]: [ending("a1", hour)],
    };
    await render(<Row />);
    await turn("background");
    setClock(day);
    offline();
    await turn("active");
    expect(label(`profile-${ben}`)).toBe("View ben’s profile");
    online();
    await pass(2000);
    expect(label(`profile-${ben}`)).toBe("ben’s story, new");
    expect(label("own-story")).toBe("Your story, 1 photo or video");
  });

  test("the row shows none that may be over once the server can't be asked", async () => {
    server = { [ben]: [ending("b1", hour)], [cat]: [ending("c1", 9 * hour)] };
    await render(<Row />);
    await turn("background");
    sleep(2 * hour);
    setClock(-3 * hour);
    const arrive = delay();
    await turn("active");
    // It doesn't blink while the answer is on its way.
    expect(label(`profile-${cat}`)).toBe("cat’s story, new");
    await pass(4000);
    expect(label(`profile-${ben}`)).toBe("View ben’s profile");
    expect(label(`profile-${cat}`)).toBe("View cat’s profile");
    await arrive();
    expect(label(`profile-${ben}`)).toBe("View ben’s profile");
    expect(label(`profile-${cat}`)).toBe("cat’s story, new");
  });

  describe("an answer that was slow on one of its ways", () => {
    /** Written at once, but it takes this long to get here. Or the reverse. */
    const slowly = (ms: number, isWrittenFirst: boolean) =>
      vi.mocked(fetch).mockImplementationOnce(async () => {
        const early = await respond();
        await new Promise((resolve) => setTimeout(resolve, ms));
        return (isWrittenFirst ? early : await respond()) as never;
      });
    const again = async () => {
      await turn("background");
      await turn("active");
    };

    test.each([
      ["back", true],
      ["there", false],
    ])(
      "%s doesn't move the time, so nothing returns or stays longer",
      async (_, isWrittenFirst) => {
        server = {
          [ben]: [ending("b1", minute)],
          [cat]: [ending("c1", minute + 9000)],
        };
        await render(<Row />);
        await pass(minute - 5000);
        slowly(9000, isWrittenFirst);
        await again();
        await pass(4999);
        expect(label(`profile-${ben}`)).toBe("ben’s story, new");
        await pass(1);
        expect(label(`profile-${ben}`)).toBe("View ben’s profile");
        for (let i = 0; i < 8; i++) {
          await pass(1000);
          expect(label(`profile-${ben}`)).toBe("View ben’s profile");
          expect(label(`profile-${cat}`)).toBe("cat’s story, new");
        }
        await pass(1000);
        expect(label(`profile-${cat}`)).toBe("View cat’s profile");
      },
    );

    test("doesn't let the viewer play one that's over", async () => {
      server = { [ben]: [ending("b1", minute), ending("b2", hour)] };
      await open(ben);
      await tap("story-pause");
      await pass(minute - 2000);
      slowly(8000, true);
      await again();
      await pass(2000);
      expect(shown()).toBe("b2");
      await pass(6000);
      await again();
      expect(shown()).toBe("b2");
      expect(label("story-photo")).toMatch(/1 of 1/);
      stay();
    });

    test("is taken for the latest it can be when it's the first", async () => {
      // The phone is 5 seconds behind, which such an answer can't tell.
      ahead = 5000;
      server = { [ben]: [ending("b1", 8000)], [cat]: [ending("c1", 20_000)] };
      slowly(8000, true);
      await render(<Row />);
      await pass(8000);
      expect(label(`profile-${ben}`)).toBe("View ben’s profile");
      expect(label(`profile-${cat}`)).toBe("cat’s story, new");
      // The other way round it's thought to be later than it is. The next one
      // puts that right, but doesn't bring back what's gone.
      await act(async () => root.unmount());
      root = createRoot(document.body.firstElementChild!);
      ahead = 0;
      server = { [ben]: [ending("b1", 12_000)], [cat]: [ending("c1", 60_000)] };
      slowly(8000, false);
      await render(<Row />);
      await pass(8000);
      expect(label(`profile-${ben}`)).toBe("View ben’s profile");
      for (let i = 0; i < 10; i++) {
        await pass(1000);
        expect(label(`profile-${ben}`)).toBe("View ben’s profile");
      }
      // Not 9 seconds early, as it would be otherwise.
      await pass(40_000);
      expect(label(`profile-${cat}`)).toBe("cat’s story, new");
      await pass(2000);
      expect(label(`profile-${cat}`)).toBe("View cat’s profile");
    });
  });

  test.each([
    ["kept by something in between", { Age: "7200" }],
    ["from before the last one", {}],
  ])("an answer %s doesn't count", async (_, extra) => {
    server = { [ben]: [ending("b1", hour), ending("b2", 9 * hour)] };
    await open(ben);
    await pass(minute);
    await tap("story-pause");
    const Date_ = new Date(Date.now() - 30_000).toUTCString();
    vi.mocked(fetch).mockImplementation((async () => ({
      headers: new Headers({ Date: Date_, ...extra }),
    })) as never);
    await turn("background");
    sleep(2 * hour);
    await turn("active");
    await pass(10_000);
    // It's over by now, which is still to be learned.
    expect(isCovered()).toBe(true);
    online();
    await pass(30_000);
    expect(isCovered()).toBe(false);
    expect(shown()).toBe("b2");
    stay();
  });

  test("nor does one that was kept count as the first", async () => {
    server = { [ben]: [ending("b1", -minute), ending("b2", hour)] };
    const date = new Date(Date.now() - hour).toUTCString();
    vi.mocked(fetch).mockImplementation((async () => ({
      headers: new Headers({ Date: date, Age: "3600" }),
    })) as never);
    routeId = ben;
    await render(<StoryScreen />);
    expect(shown()).toBeUndefined();
    online();
    await pass(2000);
    expect(shown()).toBe("b2");
  });

  describe("how long ago", () => {
    const age = () => label("story-photo")!.split(", ").at(-1);

    test.each([
      ["behind", 2 * day],
      ["ahead", -2 * day],
    ])("is right on a phone that's %s, to see and to hear", async (_, by) => {
      isReadOut = true;
      ahead = by;
      const now = Date.now() + ahead;
      server = {
        [ana]: [{ ...ending("a1", 20.9 * hour), views: 1 }],
      };
      viewed.results = [{ profile: profile(ben), viewedAt: now - 2.1 * hour }];
      await open(ana);
      expect(age()).toBe("3h ago");
      expect(find("story-author")!.textContent).toContain("3h ago");
      expect(announce.mock.calls).toEqual([["Your story, 1 of 1, 3h ago"]]);
      await tap("story-viewers");
      expect(find("modal")!.textContent).toContain("ben2h ago");
      // It goes on, whatever the clock does meanwhile.
      setClock(5 * hour);
      await pass(hour);
      await pass(30_000);
      expect(age()).toBe("4h ago");
      expect(find("modal")!.textContent).toContain("ben3h ago");
      expect(announce).toHaveBeenCalledTimes(1);
    });

    test("is only said once it's known", async () => {
      isReadOut = true;
      ahead = 2 * day;
      server = { [ben]: [ending("b1", 20.9 * hour)] };
      routeId = ben;
      const arrive = delay();
      await render(<StoryScreen />);
      await pass(3000);
      expect(announce).not.toHaveBeenCalled();
      await arrive();
      expect(announce.mock.calls).toEqual([["Story by ben, 1 of 1, 3h ago"]]);
      // Not again after a wait, nor by a clock that was set meanwhile.
      online();
      await turn("background");
      setClock(day);
      await turn("active");
      expect(age()).toBe("3h ago");
      expect(announce).toHaveBeenCalledTimes(1);
    });
  });
});

describe("the viewer", () => {
  /** Opens someone's from the row, as a member would. */
  async function open(id: string) {
    await render(<Row />);
    await tap(id === ana ? "own-story" : `profile-${id}`);
    routeId = id;
    await render(<StoryScreen />);
  }

  test("starts with the first unseen, and shows where that is", async () => {
    server = { [ben]: [story("b1", true), story("b2"), story("b3")] };
    await open(ben);
    expect(shown()).toBe("b2");
    expect(label("story-photo")).toMatch(/^Story by ben, 2 of 3, /);
    expect(find("story-bar-2")).not.toBe(null);
    expect(find("story-bar-3")).toBe(null);
    // The next photo is on its way already.
    expect(find("ahead")!.dataset.source).toBe("/story-photos/b3/full");
  });

  test("goes on by itself, also to the next person, and closes after the last", async () => {
    server = { [ben]: [story("b1"), story("b2")], [cat]: [story("c1")] };
    await open(ben);
    await pass(4990);
    expect(shown()).toBe("b1");
    await pass(10);
    expect(shown()).toBe("b2");
    await pass(5000);
    expect(shown()).toBe("c1");
    expect(router.back).not.toHaveBeenCalled();
    await pass(5000);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(markSeen.mock.calls).toEqual([
      [{ id: "b1" }],
      [{ id: "b2" }],
      [{ id: "c1" }],
    ]);
  });

  test("steps both ways, over people too", async () => {
    server = { [ben]: [story("b1"), story("b2")], [cat]: [story("c1")] };
    await open(ben);
    await tap("story-next");
    await tap("story-next");
    expect(shown()).toBe("c1");
    // Back to the last one of the person before.
    await tap("story-previous");
    expect(shown()).toBe("b2");
    await tap("story-previous");
    await pass(3000);
    // Nothing's before it, so it starts over.
    await tap("story-previous");
    await pass(3000);
    expect(shown()).toBe("b1");
    await pass(2000);
    expect(shown()).toBe("b2");
  });

  test("stays on the same one while the row and what's seen change", async () => {
    server = { [ben]: [story("b1"), story("b2")], [cat]: [story("c1")] };
    await open(ben);
    server = { [cat]: [story("c1")], [ben]: [story("b1", true), story("b2")] };
    await render();
    expect(shown()).toBe("b1");
    // A new one of theirs waits for its turn.
    server[ben].push(story("b3"));
    await render();
    await tap("story-next");
    await tap("story-next");
    expect(shown()).toBe("b3");
    await tap("story-next");
    expect(shown()).toBe("c1");
  });

  test("the time stands still while paused, held, or out of sight", async () => {
    server = { [ben]: [story("b1"), story("b2")] };
    await open(ben);
    await pass(3000);
    await tap("story-pause");
    expect(label("story-pause")).toBe("Play story");
    await pass(60_000);
    await tap("story-pause");
    await pass(500);
    await press("story-next", "mousedown");
    await pass(60_000);
    await press("story-next", "mouseup");
    await pass(500);
    await turn("background");
    await pass(60_000);
    await turn("active");
    await pass(990);
    expect(shown()).toBe("b1");
    await pass(10);
    expect(shown()).toBe("b2");
  });

  test("the time goes on when an earlier one disappears", async () => {
    server = { [ben]: [story("b1"), story("b2"), story("b3")] };
    await open(ben);
    await tap("story-next");
    await pass(3000);
    server[ben] = [story("b2"), story("b3")];
    await render();
    expect(label("story-photo")).toMatch(/^Story by ben, 1 of 2, /);
    await pass(1990);
    expect(shown()).toBe("b2");
    await pass(10);
    expect(shown()).toBe("b3");
  });

  test("the time spent before a pause counts after an earlier one ended too", async () => {
    const first = { ...story("b1"), expiresAt: Date.now() + 4000 };
    server = { [ben]: [first, story("b2"), story("b3")] };
    await open(ben);
    await tap("story-next");
    await pass(3000);
    await tap("story-pause");
    await pass(3000);
    expect(label("story-photo")).toMatch(/^Story by ben, 1 of 2, /);
    await tap("story-pause");
    await pass(1990);
    expect(shown()).toBe("b2");
    await pass(10);
    expect(shown()).toBe("b3");
  });

  test("one only counts as seen once the app is in front", async () => {
    broken.add("b1");
    server = { [ben]: [story("b1"), story("b2")] };
    await open(ben);
    for (const state of ["inactive", "background"]) await turn(state);
    // It arrives meanwhile.
    await tap("story-retry");
    expect(shown()).toBe("b1");
    await pass(60_000);
    expect(markSeen).not.toHaveBeenCalled();
    await turn("active");
    expect(markSeen.mock.calls).toEqual([[{ id: "b1" }]]);
  });

  test("one whose turn comes in the background isn't seen either", async () => {
    const first = { ...story("b1"), expiresAt: Date.now() + 2000 };
    server = { [ben]: [first, story("b2")] };
    await open(ben);
    expect(markSeen.mock.calls).toEqual([[{ id: "b1" }]]);
    await turn("background");
    await pass(3000);
    expect(shown()).toBe("b2");
    expect(markSeen).toHaveBeenCalledTimes(1);
    await turn("active");
    expect(markSeen.mock.lastCall).toEqual([{ id: "b2" }]);
  });

  test("a pause lasts while stepping", async () => {
    server = { [ben]: [story("b1"), story("b2")] };
    await open(ben);
    await tap("story-pause");
    await tap("story-next");
    await pass(60_000);
    expect(shown()).toBe("b2");
    expect(router.back).not.toHaveBeenCalled();
  });

  test("with a screen reader it says which one it is, and never moves by itself", async () => {
    isReadOut = true;
    server = { [ben]: [story("b1"), story("b2")] };
    await open(ben);
    await pass(60_000);
    expect(shown()).toBe("b1");
    expect(announce.mock.calls.flat()).toContainEqual(
      expect.stringMatching(/^Story by ben, 1 of 2, /),
    );
    for (const [id, name] of [
      ["story-previous", "Previous story"],
      ["story-next", "Next story"],
      ["story-close", "Close story"],
    ])
      expect(label(id)).toBe(name);
  });

  test("with a screen reader, nothing is said while the app is away", async () => {
    isReadOut = true;
    const first = { ...story("b1"), expiresAt: Date.now() + 2000 };
    const second = { ...story("b2"), expiresAt: Date.now() + 4000 };
    server = { [ben]: [first, second, story("b3")] };
    await open(ben);
    expect(announce.mock.calls).toEqual([["Story by ben, 1 of 3, Just now"]]);
    announce.mockClear();
    for (const state of ["inactive", "background"]) await turn(state);
    await pass(3000);
    expect(shown()).toBe("b2");
    await pass(2000);
    expect(shown()).toBe("b3");
    expect(announce).not.toHaveBeenCalled();
    await turn("active");
    expect(announce.mock.calls).toEqual([["Story by ben, 1 of 1, Just now"]]);
    // Once is enough.
    await turn("background");
    await turn("active");
    expect(announce).toHaveBeenCalledTimes(1);
  });

  test("a screen reader turned on while the app is away waits too", async () => {
    server = { [ben]: [story("b1")] };
    await open(ben);
    await turn("background");
    await act(async () => {
      for (const listener of readerListeners) listener(true);
    });
    expect(announce).not.toHaveBeenCalled();
    await turn("active");
    expect(announce).toHaveBeenCalledTimes(1);
  });

  test("a photo on its way isn't seen yet, and its time hasn't begun", async () => {
    slow.add("b1");
    server = { [ben]: [story("b1"), story("b2")] };
    await open(ben);
    expect(find("story-loading")).not.toBe(null);
    await pass(60_000);
    expect(shown()).toBe("b1");
    expect(markSeen).not.toHaveBeenCalled();
  });

  test("a photo that fails can be tried again", async () => {
    broken.add("b1");
    server = { [ben]: [story("b1"), story("b2")] };
    await open(ben);
    await pass(60_000);
    expect(markSeen).not.toHaveBeenCalled();
    expect(find("story-close")).not.toBe(null);
    await tap("story-retry");
    expect(retryPhoto).toHaveBeenCalledTimes(1);
    expect(shown()).toBe("b1");
    expect(markSeen).toHaveBeenCalledWith({ id: "b1" });
    await pass(5000);
    expect(shown()).toBe("b2");
  });

  test("one that goes while it's open makes room for the next", async () => {
    server = {
      [ben]: [story("b1"), story("b2"), story("b3")],
      [cat]: [story("c1")],
    };
    await open(ben);
    await tap("story-next");
    server[ben] = [story("b1"), story("b3")];
    await render();
    expect(shown()).toBe("b3");
    // The last one of theirs, or all, as after no longer following them.
    server[ben] = [];
    await render();
    expect(shown()).toBe("c1");
    server = {};
    await render();
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  test("a link to nothing says so, and can be closed", async () => {
    router.canGoBack.mockReturnValue(false);
    routeId = cat;
    await render(<StoryScreen />);
    expect(find("story-unavailable")).not.toBe(null);
    expect(router.replace).not.toHaveBeenCalled();
    await tap("story-close");
    expect(router.replace).toHaveBeenCalledWith("/home");
  });

  test("closing twice leaves only this screen", async () => {
    server = { [ben]: [story("b1")] };
    await open(ben);
    await act(async () => {
      find("story-close")!.click();
      find("story-close")!.click();
    });
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  test("the name leads to the profile", async () => {
    server = { [ben]: [story("b1")] };
    await open(ben);
    await tap("story-author");
    expect(router.replace).toHaveBeenCalledWith({
      pathname: "/profile/[id]",
      params: { id: ben },
    });
    // Only an owner gets these.
    expect(find("story-viewers")).toBe(null);
    expect(find("story-delete")).toBe(null);
  });

  describe("liking one", () => {
    const like = () => find("story-like")!;
    const isLiked = () => [
      like().getAttribute("aria-label"),
      like().getAttribute("aria-selected"),
      !!like().querySelector('[data-source*="heart-filled"]'),
    ];
    const on = ["Unlike story", "true", true];
    const off = ["Like story", "false", false];
    /** Ben's first, as the server has it. */
    const has = (liked?: boolean) =>
      void (server[ben] = [{ ...story("b1"), liked }, story("b2")]);
    beforeEach(() => {
      server = {};
      has(false);
    });

    test("shows at once, and stays on the same one", async () => {
      let save = () => {};
      setLike.mockReturnValueOnce(new Promise<void>((done) => (save = done)));
      await open(ben);
      expect(isLiked()).toEqual(off);
      await tap("story-like");
      expect(isLiked()).toEqual(on);
      expect(setLike.mock.calls).toEqual([[{ id: "b1", liked: true }]]);
      expect(shown()).toBe("b1");
      has(true);
      await act(async () => save());
      await render();
      expect(isLiked()).toEqual(on);
      await tap("story-like");
      expect(setLike).toHaveBeenLastCalledWith({ id: "b1", liked: false });
    });

    test("quick taps each count, and the last one stands", async () => {
      setLike.mockReturnValue(new Promise(() => {}));
      await open(ben);
      await act(async () => {
        like().click();
        like().click();
        like().click();
      });
      expect(setLike.mock.calls.map(([{ liked }]) => liked)).toEqual([
        true,
        false,
        true,
      ]);
      expect(isLiked()).toEqual(on);
    });

    test("is still there when coming back to it while it's saved", async () => {
      setLike.mockReturnValue(new Promise(() => {}));
      await open(ben);
      await tap("story-like");
      await tap("story-next");
      expect(shown()).toBe("b2");
      await tap("story-previous");
      expect(isLiked()).toEqual(on);
    });

    test("one that fails is undone, and says so", async () => {
      setLike.mockRejectedValueOnce(
        new ConvexError("This story is no longer available."),
      );
      await open(ben);
      await tap("story-like");
      expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
        "Couldn’t update your like",
        "This story is no longer available.",
      ]);
      expect(isLiked()).toEqual(off);
      // The next dialog waits for this one.
      await answer("Couldn’t update your like", "OK");
    });

    test("is offered once there's something to like", async () => {
      slow.add("b1");
      await open(ben);
      expect(find("story-like")).toBe(null);
    });

    test("isn't offered for the member's own, or by an older backend", async () => {
      server[ana] = [story("a1", true, 0)];
      await open(ana);
      expect(shown()).toBe("a1");
      expect(find("story-like")).toBe(null);
      has(undefined);
      await open(ben);
      expect(shown()).toBe("b1");
      expect(find("story-like")).toBe(null);
    });
  });

  describe("for the member's own", () => {
    beforeEach(() => {
      server = {
        [ana]: [story("a1", true, 2), story("a2", true, 0)],
        [ben]: [story("b1")],
      };
    });

    test("shows who has seen it, and waits meanwhile", async () => {
      viewed.results = [
        { profile: profile(ben), viewedAt: Date.now() },
        { profile: profile(cat), viewedAt: Date.now() - 3_600_000 },
      ];
      await open(ana);
      expect(markSeen).not.toHaveBeenCalled();
      expect(find("story-viewers")!.textContent).toBe("Seen by 2");
      await tap("story-viewers");
      expect(find("modal")!.textContent).toMatch(/benJust now.*cat1h ago/);
      await pass(60_000);
      expect(shown()).toBe("a1");
      await tap("viewers-close");
      await pass(5000);
      expect(shown()).toBe("a2");
    });

    test("shows which of them like it, to see and to hear", async () => {
      viewed.results = [
        { profile: profile(ben), viewedAt: Date.now(), liked: true },
        { profile: profile(cat), viewedAt: Date.now(), liked: false },
      ];
      await open(ana);
      await tap("story-viewers");
      expect(!!find(`story-liked-${ben}`)).toBe(true);
      expect(!!find(`story-liked-${cat}`)).toBe(false);
      expect(label(`story-viewer-${ben}`)).toBe("ben, Just now, liked your story");
      expect(label(`story-viewer-${cat}`)).toBe("cat, Just now");
    });

    test("says when nobody has, but not before that's known", async () => {
      viewed.status = "LoadingFirstPage";
      await open(ana);
      await tap("story-viewers");
      expect(find("modal")!.textContent).not.toContain("Nobody");
      viewed = { ...viewed, status: "Exhausted" };
      await render();
      expect(find("modal")!.textContent).toContain("Nobody has seen this yet.");
    });

    test("only deletes after asking", async () => {
      await open(ana);
      await tap("story-delete");
      await pass(60_000);
      expect(shown()).toBe("a1");
      await answer("Delete this story?", "Cancel");
      expect(remove).not.toHaveBeenCalled();
      await tap("story-delete");
      await answer("Delete this story?", "Delete");
      expect(remove).toHaveBeenCalledWith({ id: "a1" });
      server[ana] = [story("a2", true, 0)];
      await render();
      expect(shown()).toBe("a2");
      // They stand alone, so nobody else's follow.
      server[ana] = [];
      await render();
      expect(router.back).toHaveBeenCalledTimes(1);
    });

    test("a deletion that fails says so, and it stays", async () => {
      remove.mockRejectedValueOnce(new Error("offline"));
      await open(ana);
      await tap("story-delete");
      await answer("Delete this story?", "Delete");
      expect(alert.mock.lastCall![0]).toBe("Couldn’t delete your story");
      expect(shown()).toBe("a1");
      await pass(5000);
      expect(shown()).toBe("a2");
    });
  });
});

describe("videos", () => {
  const clip = (name: string) =>
    ({
      uri: `file:///${name}.mp4`,
      width: 9,
      height: 16,
      type: "video",
      duration: 8000,
    }) as Photo;
  const photo = {
    uri: "file:///a.jpg",
    width: 3,
    height: 2,
    type: "image",
  } as Photo;
  const video = (id: string, duration = 12) => ({
    ...story(id),
    video: { path: `/story-videos/${id}`, duration },
  });
  async function open(id = ben) {
    await render(<Row />);
    await tap(`profile-${id}`);
    routeId = id;
    await render(<StoryScreen />);
  }
  const load = (duration = 12) => act(async () => players[0].load(duration));
  const end = () => act(async () => players[0].end());

  describe("adding them", () => {
    test("one can be recorded, seen, and shared", async () => {
      recordVideo.mockResolvedValue(clip("new"));
      await render(<Row />);
      await tap("add-story");
      await tap("story-record");
      expect(recordVideo).toHaveBeenCalledWith({ kind: "story", userId: "u1" });
      expect(label("story-cancel")).toBe("Cancel, don’t share this video");
      await load(8);
      expect(playing()).toHaveLength(1);
      await tap("story-chosen-video");
      expect(playing()).toHaveLength(0);
      await tap("story-share");
      expect(players).toHaveLength(0);
      expect(upload.mock.calls[0][0]).toEqual(clip("new"));
      expect(publish).toHaveBeenCalledTimes(1);
    });

    test("they can be chosen along with photos, and are shared in order", async () => {
      const chosen = [photo, clip("b"), clip("c")];
      pickMedia.mockResolvedValue(chosen);
      await render(<Row />);
      await tap("add-story");
      await tap("story-gallery");
      expect(find("story-share")!.textContent).toBe(
        "Share 3 photos and videos to your story",
      );
      // A photo is open, so nothing plays.
      expect(players).toHaveLength(0);
      await tap("story-thumbnail-1");
      await load();
      await tap("story-thumbnail-2");
      await load();
      expect(players).toHaveLength(1);
      await tap("story-remove");
      await tap("story-share");
      expect(upload.mock.calls.map(([one]) => one.uri)).toEqual([
        photo.uri,
        clip("b").uri,
      ]);
      expect(publish).toHaveBeenCalledTimes(2);
    });

    test("a backend from before them only takes photos", async () => {
      hasVideos = false;
      pickPhotos.mockResolvedValue([photo]);
      await render(<Row />);
      await tap("add-story");
      expect(find("story-record")).toBe(null);
      await tap("story-gallery");
      expect(pickPhotos).toHaveBeenCalled();
      expect(pickMedia).not.toHaveBeenCalled();
    });

    test("one that's refused says why, and can only be given up", async () => {
      recordVideo.mockResolvedValue(clip("new"));
      checking = async () => {
        throw new ConvexError({
          code: "video_refused",
          message: "Videos can be up to 60 seconds long.",
        });
      };
      await render(<Row />);
      await tap("add-story");
      await tap("story-record");
      await tap("story-share");
      expect(find("upload-row")!.textContent).toContain("up to 60 seconds");
      expect(find("retry-upload")).toBe(null);
      await tap("discard-upload");
      expect(find("upload-row")).toBe(null);
      expect(upload).toHaveBeenCalledTimes(1);
      expect(publish).not.toHaveBeenCalled();
    });

    test("one that's refused among others can be skipped, not retried", async () => {
      pickMedia.mockResolvedValue([clip("bad"), photo]);
      let checks = 0;
      checking = async () => {
        if (!checks++)
          throw new ConvexError({
            code: "video_refused",
            message: "Too long.",
          });
      };
      await render(<Row />);
      await tap("add-story");
      await tap("story-gallery");
      await tap("story-share");
      expect(find("batch-row")!.textContent).toContain("Too long.");
      expect(find("batch-retry")).toBe(null);
      await tap("batch-skip");
      expect(publish).toHaveBeenCalledTimes(1);
    });

    test("its conversion can be cancelled", async () => {
      recordVideo.mockResolvedValue(clip("new"));
      checking = () => new Promise(() => {});
      await render(<Row />);
      await tap("add-story");
      await tap("story-record");
      await tap("story-share");
      expect(find("upload-row")!.textContent).toContain(
        "Preparing your video…",
      );
      await tap("cancel-upload");
      expect(find("upload-row")).toBe(null);
      expect(abandon).toHaveBeenCalledWith({ mediaIds: ["media1"] });
      expect(publish).not.toHaveBeenCalled();
    });
  });

  test("one lasts as long as it is, not as long as a photo", async () => {
    server = { [ben]: [video("b1", 40), story("b2")] };
    await open();
    await load(40);
    await pass(39_000);
    expect(shown()).toBe("b1");
    await end();
    expect(shown()).toBe("b2");
    expect(players).toHaveLength(0);
    // The photo after it has its usual time.
    await pass(5000);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  test("it's seen once it's there, not before", async () => {
    server = { [ben]: [video("b1")] };
    await open();
    expect(find("story-loading")).not.toBe(null);
    expect(markSeen).not.toHaveBeenCalled();
    await load();
    expect(find("story-loading")).toBe(null);
    expect(markSeen).toHaveBeenCalledExactlyOnceWith({ id: "b1" });
  });

  test("it stands still while paused, held, or the app is away", async () => {
    server = { [ben]: [video("b1")] };
    await open();
    await load();
    expect(playing()).toHaveLength(1);
    await tap("story-pause");
    expect(playing()).toHaveLength(0);
    expect(label("story-pause")).toBe("Play story");
    await tap("story-pause");
    expect(playing()).toHaveLength(1);
    await press("story-next", "mousedown");
    expect(playing()).toHaveLength(0);
    await press("story-next", "mouseup");
    expect(playing()).toHaveLength(1);
    await turn("background");
    expect(playing()).toHaveLength(0);
    await turn("active");
    expect(playing()).toHaveLength(1);
  });

  describe.each(["ios", "android"])("late events on %s", (os) => {
    test.each(["pause", "hold", "background", "blur"])(
      "a completion during %s waits for real playback",
      async (reason) => {
        platform.OS = os;
        server = { [ben]: [video("b1"), story("b2")] };
        await open();
        await load();
        const player = players[0];
        await act(async () => player.reach(11.98));
        async function stop(value: boolean) {
          if (reason === "pause") await tap("story-pause");
          if (reason === "hold")
            await press("story-next", value ? "mousedown" : "mouseup");
          if (reason === "background")
            await turn(value ? "background" : "active");
          if (reason === "blur") {
            app.focused = !value;
            await render(<StoryScreen />);
          }
        }
        await stop(true);
        expect(playing()).toHaveLength(0);
        await act(async () => {
          player.reach(12);
          player.end();
        });
        expect(shown()).toBe("b1");
        await stop(false);
        expect(player.currentTime).toBeCloseTo(11.98);
        expect(playing()).toEqual([player]);
        await act(async () => player.emit("playToEnd"));
        expect(shown()).toBe("b1");
        expect(markSeen.mock.calls).toEqual([[{ id: "b1" }]]);
        await end();
        expect(shown()).toBe("b2");
        expect(markSeen.mock.calls).toEqual([[{ id: "b1" }], [{ id: "b2" }]]);
      },
    );
  });

  test("Android accepts idle at the end only for a clip that actually finished", async () => {
    server = { [ben]: [video("b1"), story("b2")] };
    await open();
    await load();
    const player = players[0];
    await act(async () => {
      player.reach(2);
      player.setStatus("idle");
      player.emit("playToEnd");
    });
    expect(shown()).toBe("b1");
    expect(markSeen.mock.calls).toEqual([[{ id: "b1" }]]);
    await act(async () => {
      player.setStatus("readyToPlay");
      player.reach(11.9);
      player.setStatus("idle");
      player.end();
    });
    expect(shown()).toBe("b2");
  });

  describe("the end of one", () => {
    const now = (work: (player: (typeof players)[0]) => void) =>
      act(async () => work(players[0]));
    beforeEach(async () => {
      platform.OS = "android";
      server = { [ben]: [video("b1"), story("b2"), story("b3")] };
      await open();
      await load();
    });
    const seen = () => markSeen.mock.calls.map(([{ id }]) => id);

    test("from before a pause doesn't count after it, as Android reports it late", async () => {
      await now((player) => player.reach(11.98));
      await turn("background");
      // It got there just before it was paused, and is idle from then on.
      await now((player) => {
        player.currentTime = 12;
        player.setStatus("idle");
      });
      await turn("active");
      await now((player) => player.emit("playToEnd"));
      expect(shown()).toBe("b1");
      expect(players[0].currentTime).toBeCloseTo(11.98);
      // It loads and plays what was left, and only that end counts.
      await now((player) => {
        player.setStatus("loading");
        player.setStatus("readyToPlay");
      });
      expect(playing()).toHaveLength(1);
      await pass(2000);
      expect(shown()).toBe("b1");
      await now((player) => {
        player.currentTime = 12;
        player.setStatus("idle");
        player.emit("playToEnd");
        player.emit("playToEnd");
        player.setPlaying(false);
      });
      expect(shown()).toBe("b2");
      expect(seen()).toEqual(["b1", "b2"]);
    });

    test("counts if Android gets there without saying that it plays", async () => {
      await now((player) => player.reach(11.98));
      await tap("story-pause");
      await now((player) => {
        player.currentTime = 12;
        player.setStatus("idle");
      });
      await tap("story-pause");
      await now((player) => {
        player.setStatus("loading");
        player.currentTime = 12;
        player.setStatus("idle");
        player.emit("playToEnd");
      });
      expect(shown()).toBe("b2");
    });

    test("counts if it's reported while it still says that it plays", async () => {
      await now((player) => {
        player.currentTime = 12;
        player.emit("playToEnd");
      });
      expect(shown()).toBe("b1");
      await now((player) => player.setPlaying(false));
      expect(shown()).toBe("b2");
      expect(seen()).toEqual(["b1", "b2"]);
    });

    test.each([
      ["iOS", 11.9],
      ["iOS, on its very last frame", 12],
      ["Android", 12],
    ])("counts once if it's reported late on %s", async (os, at) => {
      await now((player) => {
        player.currentTime = at;
        if (os === "Android") player.setStatus("idle");
        player.setPlaying(false);
      });
      await pass(1000);
      await now((player) => player?.emit("playToEnd"));
      expect(shown()).toBe("b2");
      // It isn't taken for a pause, so the photo after it has its time.
      expect(label("story-pause")).toBe("Pause story");
      await pass(4900);
      expect(shown()).toBe("b2");
      await pass(200);
      expect(shown()).toBe("b3");
      expect(seen()).toEqual(["b1", "b2", "b3"]);
    });

    test("counts once the app is back, if it never noticed being away", async () => {
      app.currentState = "background";
      await end();
      await pass(3000);
      expect(shown()).toBe("b1");
      app.currentState = "active";
      await pass(1000);
      expect(shown()).toBe("b2");
      expect(seen()).toEqual(["b1", "b2"]);
    });

    test("isn't what a call in the middle of it is", async () => {
      await now((player) => {
        player.reach(6);
        player.setPlaying(false);
      });
      await pass(1000);
      expect(shown()).toBe("b1");
      expect(label("story-pause")).toBe("Play story");
      await tap("story-pause");
      expect(players[0].currentTime).toBe(6);
      expect(playing()).toHaveLength(1);
    });

    test("an old report that more has loaded doesn't take it back", async () => {
      await now((player) => {
        player.currentTime = 5;
        player.emit("statusChange", { status: "readyToPlay" });
      });
      expect(players[0].currentTime).toBe(5);
    });
  });

  test("previous and next work, and only one plays", async () => {
    server = { [ben]: [video("b1"), video("b2")] };
    await open();
    await load();
    await tap("story-next");
    expect(shown()).toBe("b2");
    await load();
    expect(playing()).toHaveLength(1);
    expect(playing()[0].source!.uri).toContain("/story-videos/b2");
    await tap("story-previous");
    expect(shown()).toBe("b1");
    await load();
    expect(players).toHaveLength(1);
    // There's nothing before it, so it starts over.
    await act(async () => players[0].reach(6));
    await tap("story-previous");
    await load();
    expect(players[0].currentTime).toBe(0);
    expect(playing()).toHaveLength(1);
  });

  test("its sound can be turned on, also for the next", async () => {
    server = { [ben]: [video("b1"), story("b2"), video("b3")] };
    await open();
    expect(players[0].muted).toBe(true);
    await tap("story-sound");
    expect(players[0].muted).toBe(false);
    expect(label("story-sound")).toBe("Turn sound off");
    await tap("story-next");
    expect(find("story-sound")).toBe(null);
    await tap("story-next");
    expect(players[0].muted).toBe(false);
  });

  test("one that fails can be tried again, and isn't skipped", async () => {
    server = { [ben]: [video("b1")] };
    await open();
    // The first failure may only be an old token.
    await act(async () => players[0].setStatus("error"));
    expect(find("story-retry")).toBe(null);
    await act(async () => players[0].setStatus("error"));
    await pass(20_000);
    expect(router.back).not.toHaveBeenCalled();
    expect(markSeen).not.toHaveBeenCalled();
    await tap("story-retry");
    await load();
    expect(playing()).toHaveLength(1);
  });

  test("with a screen reader it waits to be played, and never moves on", async () => {
    isReadOut = true;
    server = { [ben]: [video("b1"), story("b2")] };
    await open();
    await load();
    expect(announce.mock.calls).toEqual([[expect.stringContaining("1 of 2")]]);
    expect(announce.mock.calls[0][0]).toContain("video, 12 seconds");
    expect(playing()).toHaveLength(0);
    await tap("story-pause");
    expect(playing()).toHaveLength(1);
    await end();
    expect(shown()).toBe("b1");
    expect(label("story-pause")).toBe("Play story");
    await tap("story-pause");
    expect(players[0].currentTime).toBe(0);
    expect(playing()).toHaveLength(1);
  });

  test("it stops when its day is over", async () => {
    server = {
      [ben]: [{ ...video("b1"), expiresAt: Date.now() + 5000 }, story("b2")],
    };
    await open();
    await load();
    await pass(5000);
    expect(shown()).toBe("b2");
    expect(players).toHaveLength(0);
  });
});
