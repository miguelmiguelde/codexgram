// @vitest-environment happy-dom
import { act, useSyncExternalStore, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import PostDetail from "@/app/post/[id]";
import { FollowButton, FollowsProvider } from "@/feed/Follows";
import type { Post } from "@/feed/posts";
import type { Id } from "../../convex/_generated/dataModel";
import { players, playing } from "./expo-video";

const postId = "p1p1p1p1p1p1p1p1p1";
const bob = "b0b0b0b0b0b0b0b0b0" as Id<"profiles">;

/** The post as the server has it. Undefined while it loads. */
let post: Post | undefined;
const listeners = new Set<() => void>();
const publish = (next: Post | undefined) => {
  post = next;
  for (const listener of listeners) listener();
};
const written = (author: Partial<Post["author"]> = {}): Post => ({
  id: postId as Id<"posts">,
  author: {
    id: bob,
    username: "bob",
    displayName: "Bob",
    bio: "",
    own: false,
    following: false,
    ...author,
  },
  photo: "/photo",
  thumbnail: "/thumbnail",
  ratio: 1,
  measured: true,
  caption: "Hello",
  createdAt: Date.now(),
  likes: 2,
  liked: false,
  saved: false,
  comments: 3,
});

const follow = vi.fn<(args: object) => Promise<null>>();
const openProfile = vi.fn();
const alert = vi.fn();

vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: () =>
    useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      () => post,
    ),
  usePaginatedQuery: () => ({
    results: [],
    status: "Exhausted",
    loadMore: () => {},
  }),
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(mutation) === "follows:set" ? follow : vi.fn(),
}));
type Layout = (event: {
  nativeEvent: { layout: { y: number; height: number } };
}) => void;
let measureMedia: Layout;
let measureViewport: Layout;
let scroll: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
const scrollTo = vi.fn();
vi.mock("react-native", async () => {
  const native = (await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
  });
  return {
    ...native,
    ScrollView: ({
      ref,
      children,
      onLayout,
      onScroll,
    }: {
      ref: { current: object };
      children: ReactNode;
      onLayout: Layout;
      onScroll: typeof scroll;
    }) => {
      ref.current = { scrollTo };
      measureViewport = onLayout;
      scroll = onScroll;
      return <div>{children}</div>;
    },
    View: ({
      children,
      testID,
      onLayout,
    }: {
      children: ReactNode;
      testID?: string;
      onLayout: Layout;
    }) => {
      if (testID === "post-media") measureMedia = onLayout;
      return <native.View testID={testID}>{children}</native.View>;
    },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ id: postId }),
  router: {},
}));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({ viewer: { username: "ana" }, tiles: { results: [] } }),
}));
vi.mock("@/feed/ProfilePager", () => ({ ProfilePager: () => null }));
vi.mock("@/feed/ProfileRow", () => ({ Avatar: () => null }));
vi.mock("@/feed/PhotoGestures", () => ({
  PhotoGestures: ({
    children,
    onOpen,
    testID,
  }: {
    children: ReactNode;
    onOpen: () => void;
    testID: string;
  }) => (
    <button data-testid={testID} onClick={onOpen}>
      {children}
    </button>
  ),
}));
vi.mock("@/photos/MemberPhoto", () => ({ MemberPhoto: () => null }));
vi.mock("@/config", () => ({
  config: { convexSiteUrl: "https://test.convex.site" },
}));
vi.mock("@/session/ConvexSession", () => {
  const photoToken = { peek: () => "token" };
  return { useSessionState: () => ({ photoToken }) };
});
vi.mock("react-native-reanimated", async () => ({
  default: { View: (await import("react-native")).View },
  Easing: {},
  ReduceMotion: {},
  cancelAnimation: () => {},
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => true,
  useSharedValue: () => ({ set: () => {} }),
  withTiming: () => 0,
}));
vi.mock("@/feed/PostButtons", () => ({
  SaveButton: () => null,
  ShareButton: () => null,
}));
vi.mock("@/feed/LikeButton", () => ({ LikeButton: () => null }));
vi.mock("@/feed/CommentComposer", () => ({ CommentComposer: () => null }));
vi.mock("@/feed/CommentRow", () => ({
  CommentMenu: () => null,
  CommentRow: () => null,
}));
vi.mock("@/feed/CommentThread", () => ({
  CommentThread: () => null,
  EarlierButton: () => null,
}));
vi.mock("@/feed/open-profile", () => ({
  openProfile: (...args: unknown[]) => openProfile(...args),
}));

let root: { render: (node: ReactNode) => void; unmount: () => void };
const text = () => document.body.textContent;
const pill = () =>
  document.querySelector<HTMLElement>(`[data-testid="follow-${bob}"]`);
const tap = (element: HTMLElement | null) => act(async () => element!.click());
const open = (extra?: ReactNode) =>
  act(async () =>
    root.render(
      <FollowsProvider>
        <PostDetail />
        {extra}
      </FollowsProvider>,
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  follow.mockReset().mockResolvedValue(null);
  openProfile.mockReset();
  alert.mockReset();
  post = written();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("the screen is headed Post", async () => {
  await open();
  expect(text()).toMatch(/^Post(?! Details)/);
  expect(text()).not.toContain("Post Details");
});

test("tapping Play at 55% visibility scrolls to the video and starts it", async () => {
  post = { ...written(), video: { path: "/videos/clip", duration: 12 } };
  await open();
  await act(async () => {
    measureViewport({ nativeEvent: { layout: { y: 0, height: 500 } } });
    measureMedia({ nativeEvent: { layout: { y: 100, height: 400 } } });
    scroll({ nativeEvent: { contentOffset: { y: 280 } } });
  });
  expect(players).toHaveLength(0);
  await tap(document.querySelector(`[data-testid="photo-${postId}"]`));
  expect(scrollTo).toHaveBeenCalledWith({ y: 50, animated: false });
  await act(async () => players[0].load());
  expect(playing()).toHaveLength(1);
  await act(async () => scroll({ nativeEvent: { contentOffset: { y: 510 } } }));
  expect(players).toHaveLength(0);
});

test("the pill shows whether the author is followed, also when that changes elsewhere", async () => {
  await open();
  expect(pill()!.textContent).toBe("Follow");
  await act(async () => publish(written({ following: true })));
  expect(pill()!.textContent).toBe("Following");
  await act(async () => publish(written()));
  expect(pill()!.textContent).toBe("Follow");
});

test("the member's own post has no pill, nor one that's still loading", async () => {
  post = undefined;
  await open();
  expect(pill()).toBe(null);
  await act(async () => publish(written({ own: true })));
  expect(text()).toContain("bob");
  expect(pill()).toBe(null);
});

test("tapping follows and unfollows at once, without opening the profile", async () => {
  let saved!: () => void;
  const save = () =>
    follow.mockReturnValueOnce(
      new Promise((resolve) => (saved = () => resolve(null))),
    );
  await open();
  save();
  await tap(pill());
  expect(follow).toHaveBeenLastCalledWith({ profileId: bob, following: true });
  expect(pill()!.textContent).toBe("Following");
  await act(async () => {
    publish(written({ following: true }));
    saved();
  });
  expect(pill()!.textContent).toBe("Following");

  save();
  await tap(pill());
  expect(follow).toHaveBeenLastCalledWith({ profileId: bob, following: false });
  expect(pill()!.textContent).toBe("Follow");
  await act(async () => {
    publish(written());
    saved();
  });
  expect(pill()!.textContent).toBe("Follow");
  expect(openProfile).not.toHaveBeenCalled();

  await tap(document.querySelector('[data-testid="post-author"]'));
  expect(openProfile).toHaveBeenCalledTimes(1);
  expect(follow).toHaveBeenCalledTimes(2);
});

test("a follow that fails is taken back, and the member is told", async () => {
  follow.mockRejectedValue(new Error("offline"));
  await open();
  await tap(pill());
  expect(pill()!.textContent).toBe("Follow");
  expect(alert.mock.calls[0][0]).toBe("Couldn’t update this follow");
});

test("the author's other follow buttons change together with the pill", async () => {
  follow.mockReturnValue(new Promise(() => {}));
  await open(<FollowButton large profile={written().author} />);
  await tap(pill());
  const labels = [
    ...document.querySelectorAll(`[data-testid="follow-${bob}"]`),
  ].map((button) => button.textContent);
  expect(labels).toEqual(["Following", "Following"]);
});
