// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import AccountScreen from "@/app/(tabs)/account";
import ProfileScreen from "@/app/profile/[id]";
import SettingsScreen from "@/app/settings";
import { FeedSessionProvider } from "@/feed/FeedSession";
import { sameInterests } from "../interests-samples";

const ana = {
  id: "p1p1p1p1p1p1p1p1p1",
  username: "ana",
  displayName: "Ana",
  bio: "Hello",
  own: true,
  following: false,
  posts: 1,
  followers: 2,
  followed: 3,
  canMessage: false,
  interests: ["photography", "coffee"] as string[] | undefined,
  // Missing from a backend from before videos.
  hasVideos: true as true | undefined,
  // Missing from an older backend, which needs every name and the bio.
  savesChanges: true as true | undefined,
  // Missing from one that doesn't know saved posts.
  sharesPosts: true as true | undefined,
};
let me = ana;
let shown: typeof ana | null = null;
const update = vi.fn(async (_: { interests?: string[] }) => null);
let upload = async () => {};
const signOut = vi.fn(async () => {});
const alert = vi.fn();
const router = vi.hoisted(() => ({
  navigate: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  replace: vi.fn(),
  canGoBack: () => true,
}));
const page = {
  results: [] as object[],
  status: "Exhausted",
  loadMore: () => {},
};
const loadingPage = { results: [], status: "LoadingFirstPage", loadMore: () => {} };
/** What the member saved, and what it was asked for with. */
let saved = { results: [] as object[], status: "Exhausted", loadMore: vi.fn() };
let savedArgs: unknown[] = [];
/** What the backend finds for the Videos tab. */
let videos: string[] = [];
const moreVideos = vi.fn();
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip"
      ? undefined
      : {
          "profiles:me": me,
          "profiles:get": shown,
          "profiles:usernameAvailable": true,
        }[getFunctionName(query)],
  usePaginatedQuery: (
    query: Parameters<typeof getFunctionName>[0],
    args: unknown,
  ) => {
    const isSaved = getFunctionName(query) === "saves:list";
    if (getFunctionName(query) === "videos:byAuthor" && args !== "skip")
      return {
        ...page,
        results: videos.map((id) => tile(id, 42)),
        loadMore: moreVideos,
      };
    if (isSaved) savedArgs.push(args);
    return args === "skip" ? loadingPage : isSaved ? saved : page;
  },
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(mutation) === "profiles:update" ? update : async () => {},
  useConvex: () => ({ query: async () => me }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}));
vi.mock("convex-helpers/react", () => ({ usePaginatedQuery: () => page }));
vi.mock("react-native", async () =>
  (await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
  }),
);
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 40, bottom: 20 }),
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("expo-router", () => ({
  router,
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ id: "p1p1p1p1p1p1p1p1p1" }),
}));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("@clerk/expo", () => ({
  useAuth: () => ({ signOut }),
  useUser: () => ({
    user: { id: "u1", primaryEmailAddress: { emailAddress: "ana@test.dev" } },
  }),
}));
vi.mock("@/session/ConvexSession", () => ({
  useSessionState: () => ({ userId: "u1" }),
}));
vi.mock("@/chat/open-chat", () => ({ openChat: () => {} }));
vi.mock("@/feed/Follows", () => ({
  FollowButton: () => <i data-testid="follow" />,
}));
vi.mock("@/feed/ProfileRow", () => ({ Avatar: () => null }));
vi.mock("@/photos/MemberPhoto", () => ({ MemberPhoto: () => null }));
vi.mock("@/photos/picker", () => ({
  pickPhoto: async () => ({ uri: "file:new.jpg" }),
}));
vi.mock("@/photos/prepare", () => ({
  preparePhoto: async () => {
    await upload();
    return "media1";
  },
}));
vi.mock("@/photos/use-recovered-photo", () => ({
  useRecoveredPhoto: () => ({
    takeRecovered: () => {},
    holdRecovery: () => () => {},
  }),
}));
vi.mock("@/feed/use-photo-upload", () => ({ usePhotoUpload: () => ({}) }));
vi.mock("@/feed/use-publishing", () => ({
  usePublishing: () => ({ uploads: [] }),
}));
vi.mock("@/feed/FeedSheet", () => ({ FeedSheet: () => null }));

let root: { render: (node: ReactNode) => void; unmount: () => void };
const all = (start: string) => [
  ...document.querySelectorAll<HTMLElement>(`[data-testid^="${start}"]`),
];
const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const tap = (testID: string) => act(async () => find(testID)!.click());
const open = (screen: ReactNode) =>
  act(async () =>
    root.render(<FeedSessionProvider>{screen}</FeedSessionProvider>),
  );
const write = (testID: string, text: string) =>
  act(async () => {
    const input = find(testID) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const listed = () => all("edit-interest-").map((pill) => pill.textContent);
const field = () => find("edit-interests") as HTMLInputElement | null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  me = ana;
  shown = null;
  upload = async () => {};
  videos = [];
  page.results = [];
  page.status = "Exhausted";
  saved = { results: [], status: "Exhausted", loadMore: vi.fn() };
  savedArgs = [];
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("the profile shows interests as hashtags, and nothing without any", async () => {
  await open(<AccountScreen />);
  expect(
    [...find("interests")!.children].map((one) => one.textContent),
  ).toEqual(["#photography", "#coffee"]);
  me = { ...ana, interests: [] };
  await open(<AccountScreen key="none" />);
  expect(find("interests")).toBe(null);
  // As from a backend that doesn't know them.
  me = { ...ana, interests: undefined };
  await open(<AccountScreen key="old" />);
  expect(find("interests")).toBe(null);
  expect(document.body.textContent).toContain("Hello");
});

test("one gear opens the settings, and only on the member's own profile", async () => {
  await open(<AccountScreen />);
  expect(all("open-settings")).toHaveLength(1);
  expect(all("edit-profile")).toHaveLength(1);
  await tap("open-settings");
  expect(router.navigate.mock.calls).toEqual([["/settings"]]);
  shown = ana;
  await open(<ProfileScreen key="own" />);
  expect(all("open-settings")).toHaveLength(1);
  shown = { ...ana, own: false, interests: ["travel"] };
  await open(<ProfileScreen key="other" />);
  expect(find("open-settings")).toBe(null);
  expect(find("edit-profile")).toBe(null);
  expect(find("follow")).not.toBe(null);
  expect(find("interests")!.textContent).toBe("#travel");
});

test("the settings have a title, a close button and the working actions only", async () => {
  await open(<SettingsScreen />);
  expect(document.body.textContent).toBe("SettingsEdit ProfileSign out");
  await tap("close-settings");
  expect(router.back).toHaveBeenCalledTimes(1);
});

test("signing out from the settings happens once, and can fail", async () => {
  await open(<SettingsScreen />);
  let fail = () => {};
  signOut.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject(new Error("no")))),
  );
  await tap("sign-out");
  await tap("sign-out");
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(find("sign-out")!.textContent).toBe("Signing out…");
  await act(async () => fail());
  expect(alert.mock.calls[0][0]).toBe("Couldn’t sign out");
  expect(find("sign-out")!.textContent).toBe("Sign out");
});

test("Edit Profile opens from the settings, saves, and returns to them", async () => {
  await open(<SettingsScreen />);
  await tap("settings-edit-profile");
  expect(listed()).toEqual(["#photography", "#coffee"]);
  await write("edit-interests", "travel");
  await tap("add-interest");
  await tap("save-profile");
  expect(update.mock.calls).toEqual([
    [{ interests: ["photography", "coffee", "travel"] }],
  ]);
  expect(find("save-profile")).toBe(null);
  expect(find("close-settings")).not.toBe(null);
});

test("interests are added, changed and removed, up to five", async () => {
  await open(<AccountScreen />);
  await tap("edit-profile");
  await tap("remove-interest-photography");
  expect(listed()).toEqual(["#coffee"]);
  await tap("edit-interest-coffee");
  expect(field()!.value).toBe("coffee");
  await write("edit-interests", "tea");
  await tap("add-interest");
  expect(listed()).toEqual(["#tea"]);
  // Several at once. What's typed isn't changed until they're added.
  await write("edit-interests", "#film, books hiking,");
  expect(field()!.value).toBe("#film, books hiking,");
  await tap("add-interest");
  expect(listed()).toEqual(["#tea", "#film", "#books", "#hiking"]);
  expect(field()!.value).toBe("");
  await write("edit-interests", "art");
  await act(async () =>
    field()!.dispatchEvent(new Event("focusout", { bubbles: true })),
  );
  expect(listed()).toHaveLength(5);
  // There's no room for another, but each can still be changed.
  expect(field()).toBe(null);
  await tap("edit-interest-film");
  await write("edit-interests", "Cinema");
  await tap("save-profile");
  expect(update.mock.calls[0][0].interests).toEqual([
    "tea",
    "Cinema",
    "books",
    "hiking",
    "art",
  ]);
});

test("one that's typed but not added is saved too", async () => {
  await open(<AccountScreen />);
  await tap("edit-profile");
  await write("edit-interests", "travel");
  await tap("save-profile");
  expect(update.mock.calls[0][0].interests).toEqual([
    "photography",
    "coffee",
    "travel",
  ]);
});

test.each([
  ["Coffee", "already on your list"],
  ["c++", "letters, numbers"],
  ["x".repeat(25), "24 characters"],
  ["a b c d", "up to 5"],
])("%s can't be added or saved, and says why", async (text, problem) => {
  await open(<AccountScreen />);
  await tap("edit-profile");
  await write("edit-interests", text);
  expect(document.body.textContent).toContain(problem);
  await tap("add-interest");
  await tap("save-profile");
  expect(update).not.toHaveBeenCalled();
  // Clearing it is enough to go on.
  await write("edit-interests", "");
  await tap("save-profile");
  expect(update).toHaveBeenCalledTimes(1);
});

test("removing the last one saves an empty list", async () => {
  me = { ...ana, interests: ["coffee"] };
  await open(<AccountScreen />);
  await tap("edit-profile");
  await tap("remove-interest-coffee");
  await tap("save-profile");
  expect(update.mock.calls[0][0].interests).toEqual([]);
});

test("a backend from before interests isn't sent any", async () => {
  me = { ...ana, interests: undefined };
  await open(<AccountScreen />);
  await tap("edit-profile");
  expect(field()).toBe(null);
  await tap("save-profile");
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0][0]).not.toHaveProperty("interests");
});

const tile = (id: string, duration?: number) => ({
  id,
  caption: "",
  ...(duration && { video: { path: `/videos/${id}`, duration } }),
});
const grid = () =>
  all("profile-tile-").map((tile) => tile.dataset.testid!.slice(13));
const screens = [
  ["their own", ana, () => <AccountScreen />],
  ["another's", { ...ana, own: false }, () => <ProfileScreen />],
] as const;

describe.each(screens)("the tabs on %s profile", (_, profile, screen) => {
  beforeEach(() => {
    shown = profile;
  });

  test("Posts has everything, and Videos only the videos", async () => {
    page.results = [tile("a"), tile("b", 42), tile("c")];
    // One of them is behind too many photos to be loaded with the posts.
    videos = ["b", "old"];
    await open(screen());
    // Only their own has Saved.
    expect(find("profile-tab-saved") !== null).toBe(profile.own);
    expect(grid()).toEqual(["a", "b", "c"]);
    await tap("profile-tab-videos");
    expect(grid()).toEqual(["b", "old"]);
    expect(find("no-videos")).toBe(null);
    expect(all("video-badge").map((badge) => badge.textContent)).toEqual([
      "0:42",
      "0:42",
    ]);
    await tap("profile-tile-b");
    expect(router.push).toHaveBeenCalledWith({
      pathname: "/post/[id]",
      params: { id: "b", source: ana.id },
    });
    await tap("profile-tab-posts");
    expect(grid()).toEqual(["a", "b", "c"]);
  });

  test("photos aren't videos, so that tab says there are none", async () => {
    page.results = [{ id: "a", caption: "" }];
    await open(screen());
    expect(find("no-posts")).toBe(null);
    await tap("profile-tab-videos");
    expect(grid()).toEqual([]);
    expect(find("no-videos")!.textContent).toBe("No videos yet");
  });

  test("with a backend from before videos that tab is empty", async () => {
    me = { ...ana, hasVideos: undefined };
    videos = ["b"];
    page.status = "LoadingFirstPage";
    await open(screen());
    await tap("profile-tab-videos");
    expect(grid()).toEqual([]);
    expect(find("no-videos")).not.toBe(null);
  });

  test("without posts either tab says so, but not while they load", async () => {
    page.status = "LoadingFirstPage";
    await open(screen());
    expect(all("no-")).toEqual([]);
    await tap("profile-tab-videos");
    expect(all("no-")).toEqual([]);
    page.status = "Exhausted";
    await open(screen());
    expect(find("no-videos")).not.toBe(null);
    await tap("profile-tab-posts");
    expect(find("no-posts")!.textContent).toBe("No posts yet");
  });
});

describe("the Saved tab", () => {
  const own = [
    ["the Profile tab", () => <AccountScreen />],
    ["the member's own profile page", () => <ProfileScreen />],
  ] as const;

  test.each(own)("on %s shows the saved posts, not their own", async (_, screen) => {
    shown = ana;
    page.results = [{ id: "mine", caption: "" }];
    saved.results = ["c", "a"].map((id) => ({ id, caption: "" }));
    await open(screen());
    expect(find("profile-tab-saved")).not.toBe(null);
    // Not before it's wanted.
    expect(savedArgs.every((args) => args === "skip")).toBe(true);
    await tap("profile-tab-saved");
    expect(grid()).toEqual(["c", "a"]);
    await tap("profile-tile-c");
    // Without `source`, which would swipe through the member's own posts.
    expect(router.push).toHaveBeenCalledWith({
      pathname: "/post/[id]",
      params: { id: "c" },
    });
    await tap("profile-tab-posts");
    expect(grid()).toEqual(["mine"]);
    // It stays loaded, so coming back shows it at once.
    expect(savedArgs.at(-1)).toEqual({});
  });

  test("is not on anyone else's profile, and nothing is asked for", async () => {
    shown = { ...ana, id: "other", own: false };
    await open(<ProfileScreen />);
    expect(all("profile-tab-")).toHaveLength(2);
    expect(savedArgs.every((args) => args === "skip")).toBe(true);
  });

  test("is hidden while the backend doesn't know saved posts", async () => {
    me = { ...ana, sharesPosts: undefined };
    await open(<AccountScreen />);
    expect(find("profile-tab-saved")).toBe(null);
    expect(savedArgs.every((args) => args === "skip")).toBe(true);
  });

  test("loads, then says when there are none", async () => {
    saved.status = "LoadingFirstPage";
    await open(<AccountScreen />);
    await tap("profile-tab-saved");
    expect(all("no-")).toEqual([]);
    saved = { ...saved, status: "Exhausted" };
    await open(<AccountScreen />);
    expect(find("no-saved")!.textContent).toBe("No saved posts yet");
    // One saved on another phone turns up by itself.
    saved = { ...saved, results: [{ id: "new", caption: "" }] };
    await open(<AccountScreen />);
    expect(find("no-saved")).toBe(null);
    expect(grid()).toEqual(["new"]);
  });

  test("keeps looking past posts that were deleted", async () => {
    saved.status = "CanLoadMore";
    await open(<AccountScreen />);
    expect(saved.loadMore).not.toHaveBeenCalled();
    await tap("profile-tab-saved");
    // The first page came back empty, which isn't the same as none saved.
    expect(saved.loadMore).toHaveBeenCalledWith(30);
    expect(find("no-saved")).toBe(null);
  });

  test("loads more at the end of the grid", async () => {
    saved.results = Array.from({ length: 30 }, (_, i) => ({
      id: `s${i}`,
      caption: "",
    }));
    saved.status = "CanLoadMore";
    await open(<AccountScreen />);
    await tap("profile-tab-saved");
    expect(saved.loadMore).not.toHaveBeenCalled();
    await act(async () =>
      document
        .querySelector("[data-kind=scroll]")!
        .dispatchEvent(new Event("scroll")),
    );
    expect(saved.loadMore).toHaveBeenCalledTimes(1);
  });
});

/** Both ways to the editor. */
describe.each([
  ["the profile", () => <AccountScreen />, "edit-profile"],
  ["the settings", () => <SettingsScreen />, "settings-edit-profile"],
] as const)("interests in the editor opened from %s", (_, screen, button) => {
  /** Something else changes the profile, or the backend, meanwhile. */
  const meanwhile = (interests?: string[]) => {
    me = { ...ana, interests };
    return open(screen());
  };
  const edit = async () => {
    await open(screen());
    await tap(button);
  };
  const saved = async () => {
    await tap("save-profile");
    expect(update).toHaveBeenCalledTimes(1);
    return update.mock.calls[0][0];
  };

  test("newer ones outlive an edit of something else", async () => {
    await edit();
    await write("edit-bio", "New bio");
    await meanwhile(["travel", "tea"]);
    expect(listed()).toEqual(["#travel", "#tea"]);
    const sent = await saved();
    expect(sent).toMatchObject({ bio: "New bio" });
    expect(sent).not.toHaveProperty("interests");
  });

  test("looking at one, or undoing a change, isn't a change", async () => {
    await edit();
    await tap("edit-interest-coffee");
    await meanwhile(["travel"]);
    await write("edit-interests", "tea");
    await write("edit-interests", "coffee");
    await tap("add-interest");
    // Back to the latest, as nothing was changed.
    expect(listed()).toEqual(["#travel"]);
    await write("edit-interests", "art");
    await tap("add-interest");
    await tap("remove-interest-art");
    await tap("edit-interest-travel");
    expect(await saved()).not.toHaveProperty("interests");
  });

  test("a change that was meant is saved, also just of capitals", async () => {
    await edit();
    await tap("edit-interest-coffee");
    await write("edit-interests", "Coffee");
    expect((await saved()).interests).toEqual(["photography", "Coffee"]);
  });

  test("a backend that learns of them meanwhile keeps what it has", async () => {
    me = { ...ana, interests: undefined };
    await edit();
    expect(field()).toBe(null);
    await meanwhile(["travel"]);
    expect(listed()).toEqual(["#travel"]);
    expect(await saved()).not.toHaveProperty("interests");
  });

  test("a backend that no longer knows them isn't sent any", async () => {
    await edit();
    await tap("remove-interest-coffee");
    await write("edit-interests", "c++");
    await meanwhile(undefined);
    expect(field()).toBe(null);
    // Nor does what can't be seen or corrected keep the rest from being saved.
    expect(await saved()).not.toHaveProperty("interests");
  });
});

describe.each([
  ["the profile", () => <AccountScreen />, "edit-profile"],
  ["the settings", () => <SettingsScreen />, "settings-edit-profile"],
] as const)("saving from the editor opened from %s", (_, screen, button) => {
  const meanwhile = (changes: Partial<typeof ana>) => {
    me = { ...me, ...changes };
    return open(screen());
  };
  const edit = async () => {
    await open(screen());
    await tap(button);
  };
  const text = (key: string) => (find("edit-" + key) as HTMLInputElement).value;
  const leave = (key: string) =>
    act(async () =>
      find("edit-" + key)!.dispatchEvent(
        new Event("focusout", { bubbles: true }),
      ),
    );
  /** Everything that was sent. */
  const saved = async () => {
    await tap("save-profile");
    expect(update).toHaveBeenCalledTimes(1);
    return update.mock.calls[0][0];
  };
  const newer = { username: "ana2", displayName: "Ana B", bio: "Newer" };

  test("interests go alone, and newer names and bio are shown", async () => {
    await edit();
    await write("edit-interests", "travel");
    await tap("add-interest");
    await meanwhile(newer);
    expect(["username", "name", "bio"].map(text)).toEqual([
      "ana2",
      "Ana B",
      "Newer",
    ]);
    expect(await saved()).toEqual({
      interests: ["photography", "coffee", "travel"],
    });
  });

  test.each([
    ["username", "username", "ana_new"],
    ["name", "displayName", "Ana New"],
    ["bio", "bio", "New bio"],
  ])(
    "a changed %s goes alone, whichever came first",
    async (key, arg, value) => {
      const others = { ...newer, interests: ["tea"], [arg]: ana[arg as "bio"] };
      await edit();
      await write("edit-" + key, value);
      await meanwhile(others);
      expect(text(key)).toBe(value);
      expect(await saved()).toEqual({ [arg]: value });
      // The other way round: the newer ones were there before the change.
      update.mockClear();
      me = ana;
      await edit();
      await meanwhile(others);
      await write("edit-" + key, ` ${value} `);
      expect(await saved()).toEqual({ [arg]: value });
    },
  );

  test("the bio and the interests can be cleared", async () => {
    await edit();
    await write("edit-bio", "");
    await tap("remove-interest-photography");
    await tap("remove-interest-coffee");
    await meanwhile({ displayName: "Ana B", bio: "Newer", interests: ["tea"] });
    expect(text("bio")).toBe("");
    expect(await saved()).toEqual({ bio: "", interests: [] });
  });

  test("a name that was cleared can't be saved, nor is it put back", async () => {
    for (const key of ["name", "username"]) {
      await edit();
      await write("edit-" + key, "");
      await leave(key);
      await meanwhile(newer);
      expect(text(key)).toBe("");
      await tap("save-profile");
      await tap("cancel-edit");
    }
    expect(update).not.toHaveBeenCalled();
  });

  test("text that ends as it began is no change", async () => {
    await edit();
    await write("edit-bio", "Hello!");
    await meanwhile(newer);
    // Typing can pass through the old text, so it's not replaced yet.
    await write("edit-bio", "Hello");
    expect(text("bio")).toBe("Hello");
    await leave("bio");
    expect(text("bio")).toBe("Newer");
    await write("edit-name", "Ana B ");
    expect(await saved()).toEqual({});
  });

  test("a new photo goes alone too", async () => {
    await edit();
    await tap("change-photo");
    await meanwhile(newer);
    expect(await saved()).toEqual({ avatarMediaId: "media1" });
  });

  test("an older backend is sent the latest of what wasn't changed", async () => {
    me = { ...ana, savesChanges: undefined, interests: undefined };
    await edit();
    await tap("change-photo");
    await write("edit-bio", "");
    // Something else changes even while the photo uploads.
    upload = async () => {
      me = { ...me, ...newer };
    };
    expect(await saved()).toEqual({
      username: "ana2",
      displayName: "Ana B",
      bio: "",
      avatarMediaId: "media1",
    });
  });
});

// Each letter takes two places in a JavaScript string.
const long = ["𐐨", "𐐩", "𐐪", "𐐫", "𐐬"].map((letter) => letter.repeat(24));

test("a pasted list of five long ones in any script is kept whole", async () => {
  me = { ...ana, interests: [] };
  await open(<AccountScreen />);
  await tap("edit-profile");
  const pasted = long.map((one) => "#" + one).join(", ");
  expect(pasted.length).toBeGreaterThan(150);
  await write("edit-interests", pasted);
  expect(field()!.value).toBe(pasted);
  await tap("add-interest");
  expect(listed()).toEqual(long.map((one) => "#" + one));
  await tap("save-profile");
  expect(update.mock.calls[0][0].interests).toEqual(long);
});

test.each([
  ["one too many", [...long, "x"], "up to 5"],
  ["one letter too many", [...long.slice(1), long[0] + "𐐨"], "24 characters"],
])(
  "a pasted list with %s says so, and nothing is cut off",
  async (_, list, problem) => {
    me = { ...ana, interests: [] };
    await open(<AccountScreen />);
    await tap("edit-profile");
    await write("edit-interests", list.join(" "));
    expect(field()!.value).toBe(list.join(" "));
    expect(document.body.textContent).toContain(problem);
    await tap("add-interest");
    await tap("save-profile");
    expect(listed()).toEqual([]);
    expect(update).not.toHaveBeenCalled();
  },
);

test.each(sameInterests)(
  "%s and %s can't both be added",
  async (one, other) => {
    me = { ...ana, interests: [one] };
    await open(<AccountScreen />);
    await tap("edit-profile");
    await write("edit-interests", other);
    expect(document.body.textContent).toContain("already on your list");
    await tap("add-interest");
    expect(listed()).toEqual(["#" + one]);
  },
);

describe.each(screens)(
  "scrolling %s profile to the end",
  (_, profile, screen) => {
    const scroll = () =>
      act(async () =>
        document
          .querySelector("[data-kind=scroll]")!
          .dispatchEvent(new Event("scroll")),
      );
    test("loads more posts, but none for Videos", async () => {
      shown = profile;
      page.results = [{ id: "a", caption: "" }];
      page.status = "CanLoadMore";
      const loadMore = vi.spyOn(page, "loadMore");
      // Home, which has the same list here, asks for 10.
      const asked = () =>
        loadMore.mock.calls.filter((call: unknown[]) => call[0] === 30).length;
      await open(screen());
      await scroll();
      expect(asked()).toBe(1);
      await tap("profile-tab-videos");
      await scroll();
      await scroll();
      expect(asked()).toBe(1);
      await tap("profile-tab-posts");
      await scroll();
      expect(asked()).toBe(2);
      // Nothing is asked for while a page is on its way, or after the last.
      for (const status of ["LoadingMore", "Exhausted"]) {
        page.status = status;
        await open(screen());
        await scroll();
      }
      expect(asked()).toBe(2);
      loadMore.mockRestore();
    });
  },
);
