// @vitest-environment happy-dom
import {
  act,
  useEffect,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import Home from "@/app/(tabs)/home";
import {
  homeLayout,
  photoFrame,
  photoRatio,
  videoSize,
} from "@/feed/home-layout";
import { PostPhoto } from "@/feed/PostPhoto";

type Style = Record<string, number | string | undefined>;
const flat = (style: unknown): Style =>
  Object.assign({}, ...[style].flat(Infinity as 1));
/** What each view was last given, by its testID or, for photos, its source. */
let drawn: Record<string, { style: Style; contentFit?: string }> = {};
let list: Record<string, unknown> = {};
let size = { width: 411, height: 914 };
/** What the feed is given between the header and the tab bar. */
let laidOut: ((event: object) => void) | undefined;
let rows: Record<string, (event: object) => void> = {};
const scrollToOffset = vi.fn();
const createPost = vi.fn();
const alert = vi.fn();
const toggleLike = vi.fn();
const router = vi.hoisted(() => ({ push: vi.fn(), navigate: vi.fn() }));
const session = vi.hoisted(() => ({ homePosts: [] as object[] }));

vi.mock("react-native", async () => {
  const native = (await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
  });
  const Text = ({
    children,
    testID,
    onPress,
  }: {
    children?: ReactNode;
    testID?: string;
    onPress?: () => void;
  }) => (
    <span data-testid={testID} onClick={onPress}>
      {children}
    </span>
  );
  return {
    ...native,
    Text,
    View: (
      props: ComponentProps<typeof native.View> & {
        onLayout?: (event: object) => void;
      },
    ) => {
      if (props.testID === "feed-viewport") laidOut = props.onLayout;
      if (
        props.testID?.startsWith("row-") ||
        props.testID?.startsWith("video-frame-")
      )
        rows[props.testID] = props.onLayout!;
      return <native.View {...props} />;
    },
    FlatList: ({
      ref,
      ...props
    }: ComponentProps<typeof native.FlatList> & {
      ref: (list: object | null) => void;
      CellRendererComponent: ComponentType<Record<string, unknown>>;
    }) => {
      const Row = props.CellRendererComponent;
      list = props as never;
      useEffect(() => {
        ref({ scrollToOffset });
        return () => ref(null);
      }, [ref]);
      return props.data.map((item, index) => {
        const id = props.keyExtractor(item);
        return (
          <Row key={id} testID={"row-" + id} item={item}>
            {props.renderItem({ item, index })}
          </Row>
        );
      });
    },
    useWindowDimensions: () => size,
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0 }),
}));
vi.mock("react-native-screens/experimental", () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("expo-router", () => ({ router }));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useMutation: () => async () => {},
}));
vi.mock("@/alert", () => ({
  Alert: { alert: (...args: unknown[]) => alert(...args) },
}));
vi.mock("@/explore/Suggestions", () => ({ Suggestions: () => null }));
vi.mock("@/feed/ProfileRow", () => ({
  Avatar: () => null,
  ProfileRow: () => null,
}));
vi.mock("@/feed/FeedSheet", () => ({ FeedSheet: () => null }));
vi.mock("@/feed/UploadRow", () => ({ UploadRow: () => null }));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({
    ...session,
    following: [],
    uploads: [],
    createPost,
    feed: { status: "Exhausted", results: session.homePosts },
  }),
}));
vi.mock("@/stories/Stories", () => ({ useStories: () => ({ uploads: [] }) }));
vi.mock("@/stories/use-clock-watch", () => ({ useClockWatch: () => {} }));
vi.mock("@/feed/Likes", () => ({
  usePostLike: () => ({ liked: false, likes: 3, toggleLike }),
}));
vi.mock("@/video/LocalMedia", () => ({ LocalThumbnail: () => null }));
vi.mock("@/feed/PostVideo", () => ({
  PostVideo: (props: {
    post: { id: string };
    isActive: boolean;
    onActivate: () => void;
    frameStyle: unknown;
  }) => {
    drawn["photo-" + props.post.id] = { style: flat(props.frameStyle) };
    return (
      <div
        data-testid={"video-" + props.post.id}
        data-active={props.isActive}
        onClick={props.onActivate}
      />
    );
  },
}));
vi.mock("@/feed/PostButtons", () => ({
  SaveButton: () => null,
  ShareButton: () => null,
}));
vi.mock("@/feed/PhotoGestures", () => ({
  PhotoGestures: (props: {
    testID: string;
    style: unknown;
    children: ReactNode;
    onOpen: () => void;
  }) => {
    drawn[props.testID] = { style: flat(props.style) };
    return (
      <div data-testid={props.testID} onClick={props.onOpen}>
        {props.children}
      </div>
    );
  },
}));
vi.mock("@/photos/MemberPhoto", () => ({
  MemberPhoto: (props: {
    source: string;
    style: unknown;
    contentFit?: string;
  }) => {
    drawn[props.source] = { ...props, style: flat(props.style) };
    return null;
  },
}));

const post = (id: string, ratio: number, measured?: boolean) => ({
  id,
  ratio,
  measured,
  photo: "/photos/" + id,
  caption: "Caption " + id,
  comments: 2,
  createdAt: Date.now(),
  author: { id: "p-" + id, username: "ana", own: false },
});
const shapes = {
  waterfall: 2 / 3,
  square: 1,
  wide: 16 / 9,
  panorama: 3,
  screenshot: 9 / 20,
};
/** Windows, and the height their feed has, as measured on emulators. */
const windows = {
  "a small phone": { width: 360, height: 740, feed: 545 },
  "an iPhone": { width: 402, height: 874, feed: 692.7 },
  "an Android phone": { width: 411, height: 914, feed: 710.5 },
  "a Z Fold's cover": { width: 344, height: 882, feed: 689.9 },
  "a Z Fold 7's cover": { width: 411, height: 960, feed: 756.2 },
  "an unfolded Z Fold": { width: 749, height: 832, feed: 610.7 },
  "an unfolded Z Fold on its side": { width: 832, height: 749, feed: 528.4 },
  "half of a screen": { width: 411, height: 420, feed: 230 },
};
type Window = (typeof windows)["an iPhone"];

let root: { render: (node: ReactNode) => void; unmount: () => void };
const open = (node: ReactNode = <Home />) => act(async () => root.render(node));
const layOut = (width: number, height: number) =>
  act(async () =>
    laidOut!({ nativeEvent: { layout: { x: 0, y: 99, width, height } } }),
  );
/** Home on a screen of this size, also when it had another one before. */
async function show(window: Window) {
  size = window;
  await open();
  await layOut(window.width, window.feed);
}
/** The height a photo's frame gets there. */
const drawnHeight = (id: string, { width }: Window) =>
  homeLayout(width).photoWidth / Number(drawn["photo-" + id].style.aspectRatio);
const tap = (testID: string) =>
  act(async () =>
    document.querySelector<HTMLElement>(`[data-testid="${testID}"]`)!.click(),
  );
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  drawn = {};
  rows = {};
  size = windows["an Android phone"];
  session.homePosts = Object.entries(shapes).map(([id, ratio]) =>
    post(id, ratio, true),
  );
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe.each(Object.entries(windows))("on %s", (_, window) => {
  test("every photo is whole, in its own shape, and fits in the feed", async () => {
    await show(window);
    for (const [id, ratio] of Object.entries(shapes)) {
      // Nothing waits for the photo to load.
      const frame = drawn["photo-" + id].style;
      const photo = drawn["/photos/" + id];
      expect(photo.contentFit).toBe("contain");
      expect(photo.style).toMatchObject({ aspectRatio: ratio, height: "100%" });
      // As tall as its frame, a photo is never wider than it.
      expect(frame.aspectRatio).toBeGreaterThanOrEqual(ratio);
      expect(frame).toMatchObject({
        overflow: "hidden",
        backgroundColor: "#f3f2ff",
      });
      expect(drawnHeight(id, window)).toBeLessThan(window.feed);
    }
  });

  test("all cards are equally wide, with the same corners", async () => {
    await show(window);
    const same = Object.keys(shapes).map((id) => {
      const { marginHorizontal, borderRadius } = drawn["photo-" + id].style;
      return `${marginHorizontal} ${borderRadius}`;
    });
    expect(new Set(same).size).toBe(1);
    expect(homeLayout(window.width).scale).toBeLessThan(1.06);
  });
});

test("a photo that fits has no space beside it", () => {
  const phone = { ...homeLayout(402), viewport: 692.7 };
  for (const ratio of [2 / 3, 3 / 4, 1, 16 / 9, 3, 8])
    expect(photoFrame({ ratio, measured: true }, phone).frame.aspectRatio).toBe(
      ratio,
    );
  // This one would be barely too tall.
  expect(
    photoFrame({ ratio: 9 / 16, measured: true }, phone).frame.aspectRatio,
  ).toBeGreaterThan(9 / 16);
});

test("the height is measured, never guessed", async () => {
  await open();
  // No post is drawn at a size that would have to change.
  expect(document.querySelector('[data-testid^="photo-"]')).toBe(null);
  await layOut(411, 0);
  expect(document.querySelector('[data-testid^="photo-"]')).toBe(null);
  await layOut(411, 710.5);
  const phone = windows["an Android phone"];
  expect(drawnHeight("screenshot", phone)).toBeGreaterThan(690);
  expect(drawnHeight("screenshot", phone)).toBeLessThan(710.5);
  // The same window with taller bars, for example with larger text.
  await layOut(411, 600);
  expect(drawnHeight("screenshot", phone)).toBeLessThan(600);
  // A screen that's hidden has no height, which is no reason to change.
  const before = drawnHeight("screenshot", phone);
  await layOut(411, 0);
  expect(drawnHeight("screenshot", phone)).toBe(before);
});

test("folding, unfolding and turning fit the photos again each time", async () => {
  const order = [
    "a Z Fold 7's cover",
    "an unfolded Z Fold",
    "an unfolded Z Fold on its side",
    "an unfolded Z Fold",
    "a Z Fold's cover",
  ] as const;
  for (const name of order) {
    await show(windows[name]);
    for (const id of Object.keys(shapes))
      expect(drawnHeight(id, windows[name])).toBeLessThan(windows[name].feed);
  }
  // The column is limited by the layout itself. Space at the sides, left from
  // the wide screen, would squeeze the photos until the next render.
  expect(list.contentContainerStyle).toEqual({
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
  });
});

const missing: [string, number, boolean | undefined][] = [
  ["only a height", 1 / 1620, false],
  ["only a width", 1920, false],
  // Nothing about the ratio itself is unusual here.
  ["only a width, of 20", 20, false],
  ["only a height, of 20", 1 / 20, false],
  ["only a width, of 3", 3, false],
  ["neither", 1, false],
  ["a height of zero", Infinity, false],
  ["a width of zero", 0, false],
  ["nothing that's a number", NaN, true],
  // An older backend doesn't say what's missing.
  ["only a height, by an older backend", 1 / 1620, undefined],
  ["only a width, by an older backend", 1920, undefined],
  ["only a width of 20, by an older backend", 20, undefined],
];
test.each(missing)(
  "a photo stored with %s is whole, in a square",
  async (_, ratio, measured) => {
    session.homePosts = [post("old", ratio, measured)];
    for (const window of Object.values(windows)) {
      await show(window);
      const { photoWidth } = homeLayout(window.width);
      expect(drawn["/photos/old"]).toMatchObject({
        contentFit: "contain",
        style: { aspectRatio: 1, height: "100%" },
      });
      expect(drawnHeight("old", window)).toBeLessThan(window.feed);
      expect(drawnHeight("old", window)).toBeGreaterThan(
        Math.min(photoWidth, window.feed) * 0.9,
      );
    }
    // It would be a sliver on the Post screen too.
    await open(<PostPhoto post={post("b", ratio, measured) as never} />);
    expect(drawn["photo-b"].style).toEqual({ aspectRatio: 1 });
    expect(drawn["/photos/b"].contentFit).toBe("contain");
  },
);

const extremes = [
  [64, 2048],
  [20, 2048],
  [100, 2000],
  [1, 2048],
  [2048, 64],
  [2048, 90],
  [2000, 100],
  [1920, 1],
];
test.each(extremes)(
  "a real photo of %i by %i keeps its shape",
  async (width, height) => {
    const ratio = width / height;
    session.homePosts = [post("long", ratio, true)];
    for (const window of Object.values(windows)) {
      await show(window);
      const frame = drawn["photo-long"].style;
      const photo = drawn["/photos/long"];
      expect(photo.contentFit).toBe("contain");
      expect(photo.style).toMatchObject({ aspectRatio: ratio, height: "100%" });
      expect(drawnHeight("long", window)).toBeLessThan(window.feed);
      // A panorama has a frame of its own shape. Any other fills the height.
      if (ratio > 1) expect(frame.aspectRatio).toBe(ratio);
      else
        expect(drawnHeight("long", window)).toBeGreaterThan(window.feed - 15);
      // Its corners don't cut off its ends.
      const thin = drawnHeight("long", window) * Math.min(ratio, 1);
      expect(Number(photo.style.borderRadius)).toBeLessThanOrEqual(thin / 6);
    }
    // As wide as the page on the Post screen, at any height.
    await open(<PostPhoto post={post("b", ratio, true) as never} />);
    expect(drawn["photo-b"].style).toEqual({ aspectRatio: ratio });
    expect(drawn["/photos/b"].style).toEqual({ flex: 1, borderRadius: 14 });
  },
);

test("ordinary shapes are kept with an older backend too", () => {
  for (const ratio of [
    230 / 2048,
    9 / 20,
    1 / 2,
    1,
    16 / 9,
    2,
    3,
    8,
    2048 / 90,
  ])
    expect(photoRatio({ ratio })).toBe(ratio);
});

describe("the place in the feed when the screen changes size", () => {
  const cover = windows["a Z Fold 7's cover"];
  const unfolded = windows["an unfolded Z Fold"];
  const ids = Object.keys(shapes);
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** Where the phone puts a post: under the header, people and other posts. */
  function frame(id: string, window: Window) {
    const heights = ids.map((one) => drawnHeight(one, window) + 140);
    const index = ids.indexOf(id);
    return {
      x: 0,
      y: heights.slice(0, index).reduce((sum, one) => sum + one, 107),
      width: Math.min(window.width, 480),
      height: heights[index],
    };
  }
  /** Also when posts above are still to get their final height. */
  const layOutRows = (window: Window, off = 0) =>
    act(async () => {
      for (const id of ids) {
        const { y, ...rest } = frame(id, window);
        rows["row-" + id]({ nativeEvent: { layout: { y: y + off, ...rest } } });
      }
    });
  const scrolled = (y: number, { width, feed }: Window) =>
    act(async () =>
      (list.onScroll as (event: object) => void)({
        nativeEvent: {
          contentOffset: { x: 0, y },
          layoutMeasurement: { width, height: feed },
        },
      }),
    );
  const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
  /** The offset that has this part of a post in the middle of the feed. */
  const offsetOf = (id: string, part: number, window: Window) => {
    const { y, height } = frame(id, window);
    return y + part * height - window.feed / 2;
  };
  const wentTo = () => scrollToOffset.mock.lastCall![0];
  async function start(id: string, part: number) {
    await show(cover);
    await layOutRows(cover);
    await scrolled(offsetOf(id, part, cover), cover);
    expect(scrollToOffset).not.toHaveBeenCalled();
  }
  async function change(window: Window) {
    await show(window);
    await layOutRows(window);
  }

  test.each([
    ["square", 0.1],
    ["wide", 0.5],
    ["panorama", 0.9],
    ["screenshot", 0.4],
  ])("the same part of the %s one stays in the middle", async (id, part) => {
    await start(id, part);
    for (const window of [
      unfolded,
      windows["an unfolded Z Fold on its side"],
      windows["a Z Fold's cover"],
      unfolded,
      cover,
    ]) {
      await change(window);
      expect(wentTo().animated).toBe(false);
      expect(wentTo().offset).toBeCloseTo(offsetOf(id, part, window), 3);
      // What the list reports of it, and then some time to look at it.
      await scrolled(wentTo().offset, window);
      await wait(3000);
    }
  });

  test("posts can be laid out before the feed is, and again later", async () => {
    await start("wide", 0.5);
    size = unfolded;
    await open();
    await layOutRows(unfolded);
    await layOut(unfolded.width, unfolded.feed);
    await layOutRows(unfolded);
    for (const off of [90, 60, 30, 0]) {
      // A slow phone draws the last ones much later.
      await wait(900);
      await layOutRows(unfolded, off);
    }
    expect(wentTo().offset).toBeCloseTo(offsetOf("wide", 0.5, unfolded), 3);
  });

  test("the list's own correction doesn't add to it", async () => {
    await start("wide", 0.5);
    await change(unfolded);
    const right = wentTo().offset;
    scrollToOffset.mockClear();
    await scrolled(right + 240, unfolded);
    expect(wentTo().offset).toBe(right);
    // At the end of the list it can't get there. It doesn't keep trying.
    await scrolled(right - 80, unfolded);
    scrollToOffset.mockClear();
    for (let i = 0; i < 5; i++) await scrolled(right - 80, unfolded);
    expect(scrollToOffset).not.toHaveBeenCalled();
  });

  test("a member who scrolls on isn't pulled back", async () => {
    await start("wide", 0.5);
    await change(unfolded);
    scrollToOffset.mockClear();
    await act(async () => (list.onScrollBeginDrag as () => void)());
    await scrolled(300, unfolded);
    await layOutRows(unfolded);
    await wait(3000);
    expect(scrollToOffset).not.toHaveBeenCalled();
  });

  test("sharing a post goes to the top at once", async () => {
    await start("wide", 0.5);
    await tap("create-post");
    await act(async () => createPost.mock.lastCall![0]());
    expect(wentTo()).toEqual({ offset: 0, animated: false });
    // And stays there, also if the phone is folded before anything else.
    scrollToOffset.mockClear();
    await change(unfolded);
    await wait(3000);
    expect(scrollToOffset).not.toHaveBeenCalled();
  });

  test("the top stays the top, and new posts don't move the rest", async () => {
    await show(cover);
    await layOutRows(cover);
    await scrolled(0, cover);
    await change(unfolded);
    await wait(3000);
    expect(scrollToOffset).not.toHaveBeenCalled();
    expect(list.maintainVisibleContentPosition).toMatchObject({
      minIndexForVisible: 0,
    });
  });
});

describe("videos in the feed", () => {
  const window = windows["an Android phone"];
  const video = { path: "/videos/x", duration: 12 };
  beforeEach(() => {
    vi.useFakeTimers();
    session.homePosts = [
      { ...post("one", 1, true), video },
      post("photo", 1, true),
      { ...post("two", 9 / 16, true), video },
      { ...post("three", 3, true), video },
      { ...post("four", 3, true), video },
    ];
  });
  afterEach(() => void vi.useRealTimers());

  const heights = () =>
    (session.homePosts as { id: string }[]).map(
      ({ id }) => drawnHeight(id, window) + 140,
    );
  async function start() {
    await show(window);
    let y = 107;
    const all = heights();
    await act(async () => {
      (session.homePosts as { id: string }[]).forEach(({ id }, i) => {
        rows["row-" + id]({
          nativeEvent: { layout: { x: 0, y, width: 411, height: all[i] } },
        });
        rows["video-frame-" + id]?.({
          nativeEvent: {
            layout: {
              y: 71 * homeLayout(window.width).scale,
              height: drawnHeight(id, window),
            },
          },
        });
        y += all[i];
      });
    });
    await wait(200);
  }
  const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
  const scrollTo = (y: number) =>
    act(async () =>
      (list.onScroll as (event: object) => void)({
        nativeEvent: {
          contentOffset: { x: 0, y },
          layoutMeasurement: { width: 411, height: window.feed },
        },
      }),
    );
  const topOf = (index: number) =>
    heights()
      .slice(0, index)
      .reduce((sum, one) => sum + one, 107);
  const active = () =>
    [...document.querySelectorAll<HTMLElement>("[data-active='true']")].map(
      (one) => one.dataset.testid,
    );

  test("only the one in view plays, and never two", async () => {
    await start();
    expect(active()).toEqual(["video-one"]);
    // Past it, with a photo in the middle.
    await scrollTo(topOf(1));
    expect(active()).toEqual([]);
    await wait(200);
    expect(active()).toEqual([]);
    // As tall as the feed, so its card never fits whole.
    await scrollTo(topOf(2) + 30);
    await wait(200);
    expect(active()).toEqual(["video-two"]);
    // Both of these are whole. The first one plays, and then goes on.
    await scrollTo(topOf(3));
    await wait(200);
    expect(active()).toEqual(["video-three"]);
    await scrollTo(topOf(3) + 20);
    await wait(200);
    expect(active()).toEqual(["video-three"]);
  });

  test.each(Object.entries(windows))(
    "a wrapped author at 200%% on %s only plays the visible video",
    async (_, screen) => {
      const wide = { ...post("wide", 4, true), video };
      session.homePosts = [wide];
      const enlarged = { ...screen, fontScale: 2 };
      await show(enlarged);
      const { scale } = homeLayout(screen.width);
      const height = drawnHeight("wide", screen);
      // Two lines of name and a line for the age. With the old fixed header
      // this would look 61% visible, though it's entirely below the viewport.
      const header = (24 * 2 + 22.5) * scale * enlarged.fontScale;
      const y = screen.feed - 71 * scale - height * 0.61;
      const measure = (top: number) =>
        act(async () =>
          rows["video-frame-wide"]({
            nativeEvent: { layout: { y: top, height } },
          }),
        );
      await act(async () =>
        rows["row-wide"]({
          nativeEvent: {
            layout: { y, width: screen.width, height: header + height + 80 },
          },
        }),
      );
      await wait(220);
      expect(active()).toEqual([]);
      expect(y + header).toBeGreaterThan(screen.feed);
      await measure(header);
      await wait(220);
      expect(active()).toEqual([]);
      // A reflow without scrolling can bring the video into view and back out.
      await measure(71 * scale);
      await wait(220);
      expect(active()).toEqual(["video-wide"]);
      await measure(header);
      expect(active()).toEqual([]);
    },
  );

  test("an iPhone's scrolling counts, though it rounds its height differently", async () => {
    await start();
    await act(async () =>
      laidOut!({
        nativeEvent: {
          layout: { x: 0, y: 0, width: 411, height: window.feed + 0.00002 },
        },
      }),
    );
    await wait(1200);
    await scrollTo(topOf(2) + 30);
    await wait(200);
    expect(active()).toEqual(["video-two"]);
  });

  test("nothing starts while the feed flies by", async () => {
    await start();
    for (const index of [1, 2, 3, 2]) {
      await scrollTo(topOf(index) + 30);
      await wait(100);
      expect(active()).toEqual([]);
    }
    await wait(200);
    expect(active()).toEqual(["video-two"]);
  });

  test("a tap plays another one that's in view", async () => {
    await start();
    await scrollTo(topOf(3));
    await wait(200);
    await tap("video-four");
    expect(active()).toEqual(["video-four"]);
    await scrollTo(topOf(3) + 2);
    await wait(200);
    expect(active()).toEqual(["video-four"]);
  });

  describe("what the member started", () => {
    /** The same posts once more, as when the feed is read again. */
    const refresh = () => {
      session.homePosts = (session.homePosts as object[]).map((one) => ({
        ...one,
      }));
      return show(window);
    };

    test("isn't replaced by one that was about to start", async () => {
      await start();
      await scrollTo(topOf(3));
      // The first one is still waiting.
      await wait(100);
      expect(active()).toEqual([]);
      await tap("video-four");
      expect(active()).toEqual(["video-four"]);
      await wait(1000);
      expect(active()).toEqual(["video-four"]);
    });

    test.each([false, true])(
      "stays when it shows less than another and the feed is read again (%s)",
      async (isPending) => {
        await start();
        // All of the third one shows, and only a part of the one after it.
        const y = topOf(4) + 71 + drawnHeight("four", window) * 0.3;
        await scrollTo(y - window.feed);
        await wait(isPending ? 100 : 200);
        expect(active()).toEqual(isPending ? [] : ["video-three"]);
        await tap("video-four");
        for (let i = 0; i < 3; i++) {
          await refresh();
          await wait(300);
          expect(active()).toEqual(["video-four"]);
        }
        // More of it is no reason to stop, but out of view is.
        await scrollTo(y + 40 - window.feed);
        await wait(300);
        expect(active()).toEqual(["video-four"]);
        await scrollTo(y - 60 - window.feed);
        await wait(300);
        expect(active()).toEqual(["video-three"]);
      },
    );

    test("ends with the post, and doesn't come back by itself", async () => {
      await start();
      await scrollTo(topOf(3));
      await wait(200);
      await tap("video-four");
      session.homePosts = (session.homePosts as { id: string }[]).filter(
        ({ id }) => id !== "four",
      );
      await show(window);
      await wait(300);
      expect(active()).toEqual(["video-three"]);
      await scrollTo(0);
      await wait(300);
      expect(active()).toEqual(["video-one"]);
    });
  });

  test("its frame is that of a photo with the same shape", async () => {
    await start();
    expect(drawnHeight("one", window)).toBeCloseTo(
      homeLayout(window.width).photoWidth,
    );
  });
});

test("the Post screen's photo stays as it was", async () => {
  await open(<PostPhoto post={post("a", 0.3, true) as never} />);
  // As wide as the page, at any height.
  expect(drawn["photo-a"].style).toEqual({ aspectRatio: 0.3 });
  expect(drawn["/photos/a"].style).toEqual({ flex: 1, borderRadius: 14 });
});

test("everything on a post still works", async () => {
  await show(windows["an Android phone"]);
  expect(document.body.textContent).toContain("Caption square");
  await tap("photo-square");
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: "/media",
    params: { id: "square" },
  });
  await tap("comment-square");
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: "/post/[id]",
    params: { id: "square", section: "comments" },
  });
  await tap("like-square");
  expect(toggleLike).toHaveBeenCalledTimes(1);
  await tap("options-square");
  expect(alert.mock.calls[0][0]).toBe("ana");
  for (const part of ["author-avatar-square", "author-name-square"]) {
    router.push.mockClear();
    router.navigate.mockClear();
    await tap(part);
    expect(
      router.push.mock.calls.length + router.navigate.mock.calls.length,
    ).toBe(1);
  }
});

test("a video on the Post screen keeps its shape and is all in view", () => {
  const [phone, unfolded] = [
    { width: 411, height: 914 },
    { width: 841, height: 701 },
  ];
  for (const window of [phone, unfolded])
    for (const ratio of [9 / 16, 1, 16 / 9, 0.3]) {
      const { width, height } = videoSize({ ratio, measured: true }, window);
      expect(width / height).toBeCloseTo(ratio);
      expect(width).toBeLessThanOrEqual(window.width - 20);
      expect(height).toBeLessThanOrEqual(window.height * 0.78 + 0.001);
    }
  // As wide as the page if it can be.
  expect(videoSize({ ratio: 9 / 16, measured: true }, phone).width).toBe(391);
});
