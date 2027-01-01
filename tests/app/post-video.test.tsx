// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PostPhoto } from "@/feed/PostPhoto";
import { claimPlayback, levels } from "@/video/playback";
import { setSoundOff } from "@/video/sound";
import { players, playing } from "./expo-video";

const app = vi.hoisted(() => ({
  state: "active",
  listeners: new Set<(state: string) => void>(),
  isFocused: true,
  lessMotion: false,
  tokens: 0,
  isSignedOut: false,
}));
const like = vi.fn();

vi.mock("react-native", async () => ({
  ...(await import("./react-native")).reactNative({
    alert: () => {},
    appState: {
      get currentState() {
        return app.state;
      },
      addEventListener: (_: string, listener: (state: string) => void) => {
        app.listeners.add(listener);
        return { remove: () => void app.listeners.delete(listener) };
      },
    },
  }),
  StyleSheet: { create: (styles: object) => styles, absoluteFill: {} },
}));
vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  return {
    default: { View },
    Easing: {},
    ReduceMotion: {},
    cancelAnimation: () => {},
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => app.lessMotion,
    useSharedValue: () => ({ get: () => 0, set: () => {} }),
    withTiming: () => 0,
  };
});
vi.mock("expo-router", () => ({
  router: {},
  useIsFocused: () => app.isFocused,
}));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("@/config", () => ({
  config: { convexSiteUrl: "https://test.convex.site" },
}));
vi.mock("@/session/ConvexSession", () => {
  const next = () => (app.isSignedOut ? null : `token${++app.tokens}`);
  const session = { photoToken: { peek: next, get: async () => next() } };
  return { useSessionState: () => session };
});
vi.mock("@/photos/MemberPhoto", () => ({
  MemberPhoto: ({ source }: { source: string }) => (
    <div data-testid="first-frame" data-source={source} />
  ),
}));
vi.mock("@/feed/PhotoGestures", () => ({
  PhotoGestures: (props: {
    testID: string;
    children: ReactNode;
    accessibilityLabel: string;
    accessibilityValue: { text: string };
    onOpen: () => void;
  }) => (
    <div
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      data-value={props.accessibilityValue.text}
      onClick={props.onOpen}
      onDoubleClick={like}
    >
      {props.children}
    </div>
  ),
}));

const post = (id: string) => ({
  id: id as never,
  likes: 0,
  liked: false,
  caption: "Waves",
  photo: `/photos/${id}/full`,
  ratio: 9 / 16,
  video: { path: `/videos/${id}`, duration: 12.4 },
});

let root: { render: (node: ReactNode) => void; unmount: () => void };
const activate = vi.fn();
/** The posts on a screen, and which one of them is the one to play. */
const show = (active?: string, ids = ["a"]) =>
  act(async () =>
    root.render(
      ids.map((id) => (
        <PostPhoto
          key={id}
          post={post(id)}
          isActive={id === active}
          onActivate={() => activate(id)}
        />
      )),
    ),
  );
const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const tap = (testID: string) => act(async () => find(testID)!.click());
const does = (work: () => void) => act(async () => work());
const load = () => does(() => players.at(-1)!.load());
const turn = (state: string) =>
  does(() => {
    app.state = state;
    for (const listener of app.listeners) listener(state);
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  Object.assign(app, {
    state: "active",
    isFocused: true,
    lessMotion: false,
    tokens: 0,
    isSignedOut: false,
  });
  setSoundOff(true);
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root.unmount());
  expect(players).toHaveLength(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a video in a post", () => {
  test("is only loaded while it's the one to play", async () => {
    await show(undefined, ["a", "b"]);
    expect(players).toHaveLength(0);
    expect(find("first-frame")!.dataset.source).toBe("/photos/a/full");
    await show("a", ["a", "b"]);
    await load();
    expect(playing()).toHaveLength(1);
    await show("b", ["a", "b"]);
    await load();
    expect(players).toHaveLength(1);
    expect(playing()[0].source).toMatchObject({
      uri: "https://test.convex.site/videos/b",
      headers: { Authorization: "Bearer token2" },
    });
  });

  test("starts silent, and the sound is the same for all", async () => {
    await show("a", ["a", "b"]);
    await load();
    expect(players[0].muted).toBe(true);
    await tap("sound-a");
    expect(players[0].muted).toBe(false);
    await show("b", ["a", "b"]);
    expect(players[0].muted).toBe(false);
    expect(find("sound-b")!.getAttribute("aria-label")).toBe("Turn sound off");
  });

  test("a tap pauses it, and another goes on", async () => {
    await show("a");
    expect(find("video-loading")).not.toBe(null);
    await load();
    expect(find("video-loading")).toBe(null);
    await does(() => players[0].reach(4));
    await tap("photo-a");
    expect(playing()).toHaveLength(0);
    expect(find("video-paused")).not.toBe(null);
    expect(find("photo-a")!.dataset.value).toBe("Paused");
    await tap("photo-a");
    expect(playing()).toHaveLength(1);
    expect(players[0].currentTime).toBe(4);
    expect(find("photo-a")!.getAttribute("aria-label")).toBe(
      "Video, 12 seconds, Waves",
    );
  });

  test("stops at its end, and plays from the beginning after that", async () => {
    await show("a");
    await load();
    await does(() => players[0].end());
    expect(find("video-paused")).not.toBe(null);
    await tap("photo-a");
    expect(players[0].currentTime).toBe(0);
    expect(playing()).toHaveLength(1);
  });

  test("goes on from where it was after another was in view", async () => {
    await show("a");
    await load();
    await does(() => players[0].reach(7));
    await show();
    expect(players).toHaveLength(0);
    await show("a");
    await load();
    expect(players[0].currentTime).toBe(7);
    expect(playing()).toHaveLength(1);
  });

  test("waits while the app is away, another tab is open, or the gallery is", async () => {
    await show("a");
    await load();
    await turn("background");
    expect(playing()).toHaveLength(0);
    await turn("active");
    expect(playing()).toHaveLength(1);
    app.isFocused = false;
    await show("a");
    expect(playing()).toHaveLength(0);
    app.isFocused = true;
    await show("a");
    expect(playing()).toHaveLength(1);
    const close = claimPlayback(levels.picker);
    expect(playing()).toHaveLength(0);
    close();
    expect(playing()).toHaveLength(1);
  });

  test("doesn't start when it was paused, or loads while it may not play", async () => {
    await show("a");
    await turn("background");
    await load();
    expect(playing()).toHaveLength(0);
    await turn("active");
    await tap("photo-a");
    await turn("background");
    await turn("active");
    expect(playing()).toHaveLength(0);
  });

  test("two screens above each other never play at once", async () => {
    await show("a", ["a"]);
    await load();
    // Both think that it's theirs, as for a moment while one opens.
    await act(async () =>
      root.render([
        <PostPhoto key="a" post={post("a")} isActive />,
        <PostPhoto key="c" post={post("c")} isActive />,
      ]),
    );
    await load();
    expect(players).toHaveLength(2);
    expect(playing().map(({ source }) => source!.uri)).toEqual([
      "https://test.convex.site/videos/c",
    ]);
  });

  test("a call or unplugged headphones leave it paused", async () => {
    await show("a");
    await load();
    await does(() => players[0].setPlaying(false));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(find("video-paused")).not.toBe(null);
    await tap("photo-a");
    expect(playing()).toHaveLength(1);
  });

  test("loading more isn't a pause", async () => {
    await show("a");
    await load();
    await does(() => {
      players[0].reach(3);
      players[0].setStatus("loading");
      players[0].setPlaying(false);
    });
    expect(find("video-loading")).not.toBe(null);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(find("video-paused")).toBe(null);
    await does(() => players[0].setStatus("readyToPlay"));
    expect(playing()).toHaveLength(1);
    expect(players[0].currentTime).toBe(3);
  });

  test("with less motion it waits for a tap", async () => {
    app.lessMotion = true;
    await show("a");
    await load();
    expect(playing()).toHaveLength(0);
    await tap("photo-a");
    expect(playing()).toHaveLength(1);
  });

  test("a tap on one that isn't the one to play asks for it", async () => {
    await show();
    await tap("photo-a");
    expect(activate).toHaveBeenCalledWith("a");
    await show("a");
    await load();
    expect(playing()).toHaveLength(1);
    // So does starting it again, so that nothing else takes its place.
    await tap("photo-a");
    expect(activate).toHaveBeenCalledTimes(1);
    await tap("photo-a");
    expect(activate).toHaveBeenCalledTimes(2);
  });
});

describe("when it can't be loaded", () => {
  const fail = () => does(() => players[0].setStatus("error"));

  test("an old sign-in token is renewed, and it goes on from there", async () => {
    await show("a");
    await load();
    await does(() => players[0].reach(9));
    await act(() => vi.advanceTimersByTimeAsync(70_000));
    await fail();
    expect(find("video-retry")).toBe(null);
    expect(players[0].source!.headers).toEqual({
      Authorization: "Bearer token2",
    });
    await load();
    expect(players[0].currentTime).toBe(9);
    expect(playing()).toHaveLength(1);
    // And once more after another minute.
    await act(() => vi.advanceTimersByTimeAsync(70_000));
    await fail();
    expect(find("video-retry")).toBe(null);
    expect(players[0].sources).toHaveLength(3);
  });

  test("it says so instead of trying forever, and can be tried again", async () => {
    await show("a");
    await fail();
    await fail();
    expect(players).toHaveLength(0);
    expect(find("video-retry")).not.toBe(null);
    await tap("video-retry");
    await load();
    expect(find("video-retry")).toBe(null);
    expect(playing()).toHaveLength(1);
  });

  test("without a token it fails too", async () => {
    app.isSignedOut = true;
    await show("a");
    expect(find("video-retry")).not.toBe(null);
  });
});
