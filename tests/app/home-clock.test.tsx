// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
  type MockInstance,
} from "vitest";
import Home from "@/app/(tabs)/home";
import { StoriesProvider } from "@/stories/Stories";

const minute = 60_000;
const hour = 60 * minute;
const platform = vi.hoisted(() => ({ OS: "ios" }));
const app = vi.hoisted(() => ({
  currentState: "active",
  listeners: new Set<(state: string) => void>(),
}));
/** Which tab is open. The others stay mounted. */
const tab = vi.hoisted(() => ({
  isHome: true,
  listeners: new Set<() => void>(),
}));
const value = vi.hoisted(() => ({ get: () => 0, set: () => {} }));
/** The animations that are running, and what they do at their end. */
let animations: ((isFinished: boolean) => void)[] = [];
let strip: object | undefined;
let laidOut: ((event: object) => void) | undefined;

vi.mock("react-native", async () => {
  const native = (await import("./react-native")).reactNative({
    alert: () => {},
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
  type ListProps = Parameters<typeof native.FlatList>[0] & {
    ListHeaderComponent?: ReactNode;
  };
  return {
    ...native,
    StyleSheet: { create: (styles: object) => styles, absoluteFill: {} },
    View: (
      props: Parameters<typeof native.View>[0] & {
        onLayout?: (event: object) => void;
      },
    ) => {
      if (props.testID === "feed-viewport") laidOut = props.onLayout;
      return <native.View {...props} />;
    },
    FlatList: ({ data, renderItem, ListHeaderComponent }: ListProps) => (
      <>
        {ListHeaderComponent}
        {data.map((item, index) => (
          <div key={index}>{renderItem({ item, index })}</div>
        ))}
      </>
    ),
    useWindowDimensions: () => ({ width: 402, height: 874 }),
  };
});
vi.mock("react-native-reanimated", () => ({
  ReduceMotion: {},
  cancelAnimation: () => animations.splice(0).forEach((end) => end(false)),
  useSharedValue: () => value,
  withTiming: (_: number, __: object, end: (isFinished: boolean) => void) => {
    animations.push(end);
  },
}));
vi.mock("react-native-worklets", () => ({
  scheduleOnRN: (run: () => void) => run(),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("react-native-screens/experimental", () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("expo-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    router: {},
    useIsFocused: () =>
      useSyncExternalStore(
        (listener) => {
          tab.listeners.add(listener);
          return () => tab.listeners.delete(listener);
        },
        () => tab.isHome,
      ),
  };
});
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo-linear-gradient", () => ({
  LinearGradient: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "phone" }));
vi.mock("@clerk/expo", () => ({ useUser: () => ({ user: { id: "u1" } }) }));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useMutation: () => async () => {},
  useQuery: (query: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(query) === "stories:strip" ? strip : undefined,
}));
vi.mock("@/config", () => ({ config: { convexSiteUrl: "https://test" } }));
vi.mock("@/alert", () => ({ Alert: { alert: () => {} } }));
vi.mock("@/chat/ActionMenu", () => ({ ActionMenu: () => null }));
vi.mock("@/explore/Suggestions", () => ({ Suggestions: () => null }));
vi.mock("@/feed/FeedSheet", () => ({ FeedSheet: () => null }));
vi.mock("@/feed/PostCard", () => ({ PostCard: () => null }));
vi.mock("@/feed/UploadRow", () => ({ UploadRow: () => null }));
vi.mock("@/feed/use-photo-upload", () => ({ usePhotoUpload: () => ({}) }));
vi.mock("@/Icon", () => ({ Icon: () => null }));
vi.mock("@/Notice", () => ({ useNotice: () => () => {} }));
vi.mock("@/photos/MemberPhoto", () => ({ MemberPhoto: () => null }));
vi.mock("@/photos/picker", () => ({}));
vi.mock("@/stories/StoryPreview", () => ({ StoryPreview: () => null }));
vi.mock("@/stories/StoryUploadRow", () => ({ StoryUploadRow: () => null }));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({
    me: { id: "ana", hasStories: true },
    viewer: { username: "ana" },
    following: [ben, cat],
    uploads: [],
    homePosts: [],
    feed: { status: "Exhausted", results: [] },
  }),
}));
const ben = { id: "ben", username: "ben", displayName: "", bio: "" };
const cat = { id: "cat", username: "cat", displayName: "", bio: "" };

let timers: MockInstance<typeof setTimeout>;
let root: { render: (node: ReactNode) => void; unmount: () => void };
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** The second an animation takes goes by. */
const beat = () =>
  act(async () => animations.splice(0).forEach((end) => end(true)));
/**
 * What iOS does when the clock is set back: every timer there is waits for as
 * much longer. Here that's for good.
 */
function setBack(ms: number) {
  for (const { value } of timers.mock.results) clearTimeout(value);
  vi.setSystemTime(Date.now() - ms);
}
const ring = (name = "ben") =>
  document
    .querySelector(`[data-testid="profile-${name}"]`)!
    .getAttribute("aria-label");
const own = () => document.querySelector('[data-testid="own-story"]');
const turn = (state: string) =>
  act(async () => {
    app.currentState = state;
    for (const listener of app.listeners) listener(state);
  });
const goHome = (isHome: boolean) =>
  act(async () => {
    tab.isHome = isHome;
    for (const listener of tab.listeners) listener();
  });
async function open() {
  root = createRoot(document.body.firstElementChild!);
  await act(async () =>
    root.render(
      <StoriesProvider>
        <Home />
      </StoriesProvider>,
    ),
  );
  await act(async () =>
    laidOut!({ nativeEvent: { layout: { width: 402, height: 690 } } }),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  timers = vi.spyOn(globalThis, "setTimeout");
  document.body.innerHTML = "<div></div>";
  animations = [];
  platform.OS = "ios";
  app.currentState = "active";
  tab.isHome = true;
  const end = Date.now() + 10 * minute;
  strip = {
    own: 1,
    ownEnds: [end + 5 * minute],
    people: [{ profile: ben, unseen: true, endsAt: end, unseenEndsAt: end }],
  };
  const date = new Date().toUTCString();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ headers: new Headers({ Date: date }) })),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Home stays open on an iPhone whose clock is set back", () => {
  test("a story's ring still goes when it's over", async () => {
    await open();
    // Nothing else can help: the server says no more, and can't be asked.
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    await pass(4 * minute);
    setBack(hour);
    await beat();
    await pass(6 * minute - 1);
    expect(ring()).toBe("ben’s story, new");
    await pass(1);
    expect(ring()).toBe("View ben’s profile");
    // The member's own too, after it was set back once more.
    expect(own()).not.toBe(null);
    setBack(24 * hour);
    await beat();
    await pass(5 * minute);
    expect(own()).toBe(null);
  });

  test("one that was over by the time it's noticed goes at once", async () => {
    await open();
    await pass(10 * minute - 1);
    setBack(hour);
    await pass(1);
    expect(ring()).toBe("ben’s story, new");
    await beat();
    expect(ring()).toBe("View ben’s profile");
  });

  test("asking for the time isn't held up either", async () => {
    await open();
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    await turn("background");
    vi.setSystemTime(Date.now() + 24 * hour);
    await turn("active");
    await pass(1000);
    setBack(23 * hour);
    vi.mocked(fetch).mockClear();
    await beat();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("Home is left for another tab, and the clock is set back", () => {
  beforeEach(async () => {
    await open();
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    await pass(4 * minute);
  });

  test("while the other tab is open", async () => {
    await goHome(false);
    expect(animations).toHaveLength(0);
    setBack(hour);
    await pass(minute);
    await goHome(true);
    // Not over yet. The timer starts again, for what's left.
    expect(ring()).toBe("ben’s story, new");
    await pass(5 * minute - 1);
    expect(ring()).toBe("ben’s story, new");
    await pass(1);
    expect(ring()).toBe("View ben’s profile");
    expect(own()).not.toBe(null);
  });

  test("right before leaving, so it wasn't noticed", async () => {
    setBack(hour);
    await goHome(false);
    await pass(5 * minute);
    await goHome(true);
    expect(ring()).toBe("ben’s story, new");
    await pass(minute);
    expect(ring()).toBe("View ben’s profile");
  });

  test("and the story ends before Home is back", async () => {
    setBack(hour);
    await goHome(false);
    await pass(7 * minute);
    await goHome(true);
    expect(ring()).toBe("View ben’s profile");
    // It's watched again too.
    setBack(hour);
    await beat();
    await pass(4 * minute);
    expect(own()).toBe(null);
  });
});

describe.each(["ios", "android"])("back from sleep on %s", (os) => {
  /** Answers what was asked first. Nothing else is ever answered. */
  let arrive: () => Promise<void>;
  beforeEach(async () => {
    platform.OS = os;
    strip = {
      own: 0,
      ownEnds: [],
      people: [cat, ben].map((profile, i) => {
        const endsAt = Date.now() + (i ? 1 : 9) * hour;
        return { profile, unseen: true, endsAt, unseenEndsAt: endsAt };
      }),
    };
    await open();
    await turn("background");
    vi.setSystemTime(Date.now() + 2 * hour);
    const first = Promise.withResolvers<Response>();
    vi.mocked(fetch)
      .mockClear()
      .mockImplementation(() => new Promise(() => {}))
      .mockImplementationOnce(() => first.promise);
    arrive = () =>
      act(async () =>
        first.resolve({
          headers: new Headers({ Date: new Date().toUTCString() }),
        } as Response),
      );
    await turn("active");
  });

  test("the first answer brings the rings that are left, and only those", async () => {
    await pass(500);
    await beat();
    await arrive();
    await pass(minute);
    expect(ring("cat")).toBe("cat’s story, new");
    expect(ring()).toBe("View ben’s profile");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("so it does after they were hidden, and Home was left in between", async () => {
    await pass(5000);
    expect(ring("cat")).toBe("View cat’s profile");
    await goHome(false);
    await goHome(true);
    await arrive();
    // It was slow, so another is asked for to be more exact. It changes nothing
    // that this one never comes.
    expect(fetch).toHaveBeenCalledTimes(2);
    await pass(minute);
    expect(ring("cat")).toBe("cat’s story, new");
    expect(ring()).toBe("View ben’s profile");
  });

  test("an answer that never comes is given up on, and asked for again", async () => {
    await pass(12_000);
    expect(ring("cat")).toBe("View cat’s profile");
    expect(fetch).toHaveBeenCalledTimes(2);
    // The first one is too late now.
    await arrive();
    expect(ring("cat")).toBe("View cat’s profile");
  });
});

test("a clock set back while the server is asked holds up neither timer, nor spoils the answer", async () => {
  const endsAt = Date.now() + 5 * hour;
  const { people } = strip as { people: object[] };
  people.push({ profile: cat, unseen: true, endsAt, unseenEndsAt: endsAt });
  await open();
  await turn("background");
  vi.setSystemTime(Date.now() + hour);
  // 12 seconds from now.
  const later = new Date(Date.now() - hour + 12_000).toUTCString();
  let arrive = (_: Response) => {};
  vi.mocked(fetch)
    .mockClear()
    .mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
  await turn("active");
  await pass(1000);
  setBack(3 * hour);
  await beat();
  expect(fetch).toHaveBeenCalledTimes(1);
  await pass(2999);
  // Ben's was over by the clock, and setting that back is no answer.
  expect(ring()).toBe("View ben’s profile");
  expect(ring("cat")).toBe("cat’s story, new");
  await pass(1);
  expect(ring("cat")).toBe("View cat’s profile");
  // Given up after 10 seconds in all, and asked again 2 seconds later.
  await pass(7999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await pass(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  setBack(hour);
  await beat();
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async () =>
    arrive({ headers: new Headers({ Date: later }) } as Response),
  );
  // The server says that neither was over.
  expect(ring("cat")).toBe("cat’s story, new");
  expect(ring()).toBe("ben’s story, new");
});

test("only watches the clock while a ring can end in sight", async () => {
  await open();
  expect(animations).toHaveLength(1);
  await turn("background");
  expect(animations).toHaveLength(0);
  await turn("active");
  expect(animations).toHaveLength(1);
  await act(async () => root.unmount());
  expect(animations).toHaveLength(0);
  strip = { own: 0, ownEnds: [], people: [] };
  await open();
  expect(animations).toHaveLength(0);
});

test("Android's timers don't go by the clock, so nothing is watched", async () => {
  platform.OS = "android";
  await open();
  expect(animations).toHaveLength(0);
  vi.setSystemTime(Date.now() - hour);
  await pass(10 * minute);
  expect(ring()).toBe("View ben’s profile");
});
