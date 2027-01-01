// @vitest-environment happy-dom
import { act, useEffect, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { EditProfileButton } from "@/account/EditProfileButton";
import { FeedSessionProvider, useFeedSession } from "@/feed/FeedSession";
import type { Photo, PickerPurpose } from "@/photos/picker";
import { phone, photo, resetPhone } from "./phone";

const alert = vi.fn();
/** The real picker, recovery and feed session, with the profile's editor. */
const app = vi.hoisted(() => ({
  currentState: "active",
  listeners: new Set<(state: string) => void>(),
  addEventListener(_: string, listener: (state: string) => void) {
    app.listeners.add(listener);
    return { remove: () => void app.listeners.delete(listener) };
  },
}));
// Dialogs waiting for their turn have their own tests. See alert.test.ts.
vi.mock("@/alert", () => ({ Alert: { alert: (...args: unknown[]) => alert(...args) }, forgetAlerts() {} }));
vi.mock("react-native", async () =>
  (await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
    os: "android",
    appState: app,
  }),
);
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
vi.mock("expo-image-picker", async () => (await import("./phone")).imagePicker);
vi.mock("@/chat/ActionMenu", () => ({ ActionMenu: () => null }));
vi.mock("expo-image", () => ({ Image: () => null }));
const navigate = vi.fn();
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  router: { navigate: (to: unknown) => navigate(to) },
}));
const me = { id: "p1", username: "ana", displayName: "Ana" };
const user = { id: "u1" };
vi.mock("@clerk/expo", () => ({ useUser: () => ({ user }) }));
const page = { results: [], status: "Exhausted", loadMore: () => {} };
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: () => me,
  usePaginatedQuery: () => page,
  useMutation: () => async () => {},
  useConvex: () => ({ query: async () => me }),
}));
vi.mock("convex-helpers/react", () => ({ usePaginatedQuery: () => page }));
vi.mock("@/feed/use-photo-upload", () => ({ usePhotoUpload: () => ({}) }));
const publish = vi.fn();
vi.mock("@/feed/use-publishing", () => ({
  usePublishing: () => ({ uploads: [], publish }),
}));
vi.mock("@/feed/FeedSheet", () => ({
  FeedSheet: (props: {
    sheet: { photo: Photo };
    onClose: () => void;
    onSubmit: (text: string) => void;
  }) => (
    <div data-testid="post-sheet" data-uri={props.sheet.photo.uri}>
      <i data-testid="post-close" onClick={props.onClose} />
      <i data-testid="post-share" onClick={() => props.onSubmit("hi")} />
    </div>
  ),
}));
vi.mock("@/account/ProfileView", () => ({ useProfileScale: () => 1 }));
vi.mock("@/account/EditProfile", () => ({
  EditProfile: (props: {
    recovered?: Photo;
    onClose: () => void;
    onSave: (value: object) => Promise<void>;
  }) => (
    <div data-testid="editor" data-uri={props.recovered?.uri}>
      <i data-testid="editor-close" onClick={props.onClose} />
      <i data-testid="editor-save" onClick={() => props.onSave({})} />
    </div>
  ),
}));

/** Takes what's recovered for a chat, as its screen does. */
let hasChat = true;
let inChat: string[] = [];
/** What a recovered story has. Its preview has tests of its own. */
let inStory: string[] = [];
function Chat() {
  const { recovered, takeRecovered } = useFeedSession();
  useEffect(() => {
    inStory =
      recovered?.purpose.kind === "story"
        ? recovered.photos.map(({ uri }) => uri)
        : [];
  });
  const purpose = recovered?.purpose;
  const to = purpose?.kind === "chat" ? purpose.to : undefined;
  useEffect(() => {
    if (!hasChat || !to) return;
    inChat.push(to);
    takeRecovered();
  });
  return null;
}

const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const tap = (testID: string) => act(async () => find(testID)!.click());
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** The member leaves the app and returns to it. */
async function comeBack() {
  for (const state of ["background", "active"])
    await act(async () => {
      app.currentState = state;
      for (const listener of app.listeners) listener(state);
    });
  await pass(5000);
}
const chat = (to: string): PickerPurpose => ({
  kind: "chat",
  to,
  userId: "u1",
  draft: `for ${to}`,
});
/** Android closed the app on each of these, one after the other. */
async function interrupted(...purposes: PickerPurpose[]) {
  for (const purpose of purposes) {
    vi.resetModules();
    const picker = await import("@/photos/picker");
    phone.gallery.mockClear();
    void picker.pickPhotos(purpose, 1, { text: "hi", photos: [] });
    await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
    phone.pending = { assets: [photo(purpose.kind)] };
  }
  phone.pending = { assets: [photo(purposes.at(-1)!.kind)] };
}
const toChat = (id: string) => ({ pathname: "/chat/[id]", params: { id } });

let root: { render: (node: ReactNode) => void; unmount: () => void };
const start = () =>
  act(async () =>
    root.render(
      <FeedSessionProvider>
        <EditProfileButton />
        <Chat />
      </FeedSessionProvider>,
    ),
  );
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  resetPhone();
  app.currentState = "active";
  hasChat = true;
  inChat = [];
  navigate.mockReset();
  alert.mockReset();
  publish.mockReset();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each(["editor-close", "editor-save"])(
  "a chat waits until the recovered profile photo is dealt with (%s)",
  async (end) => {
    await interrupted(chat("bob"), { kind: "avatar", userId: "u1" });
    await start();
    expect(navigate.mock.calls).toEqual([["/account"]]);
    for (let i = 0; i < 3; i++) await comeBack();
    expect(navigate.mock.calls).toEqual([["/account"]]);
    expect(find("editor")!.dataset.uri).toContain("avatar");
    await tap(end);
    await pass(1);
    expect(find("editor")).toBe(null);
    expect(navigate.mock.calls).toEqual([["/account"], [toChat("bob")]]);
    expect(inChat).toEqual(["bob"]);
    // Nothing is left, or shown again.
    await comeBack();
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(phone.secure.size).toBe(0);
  },
);

test.each(["post-close", "post-share"])(
  "a chat waits until the recovered post is dealt with (%s)",
  async (end) => {
    await interrupted(chat("bob"), { kind: "post", userId: "u1" });
    await start();
    await comeBack();
    expect(find("post-sheet")!.dataset.uri).toContain("post");
    expect(navigate).not.toHaveBeenCalled();
    await tap(end);
    await pass(1);
    expect(find("post-sheet")).toBe(null);
    expect(navigate).toHaveBeenLastCalledWith(toChat("bob"));
    expect(publish).toHaveBeenCalledTimes(end === "post-share" ? 1 : 0);
    await comeBack();
    expect(find("post-sheet")).toBe(null);
  },
);

test("an editor the member opened isn't left either", async () => {
  await start();
  await tap("edit-profile");
  // One that couldn't be read until now.
  await interrupted(chat("bob"));
  await comeBack();
  expect(navigate).not.toHaveBeenCalled();
  expect(find("editor")).not.toBe(null);
  await tap("editor-close");
  await pass(1);
  expect(navigate.mock.calls).toEqual([[toChat("bob")]]);
});

test("one that couldn't be read is tried again while the app stays open", async () => {
  await interrupted(chat("bob"));
  phone.fails = (what, name) => what === "read" && name === "chat-draft.json";
  await start();
  await pass(12_000);
  expect(navigate).not.toHaveBeenCalled();
  phone.fails = undefined;
  await pass(60_000);
  expect(navigate.mock.calls).toEqual([[toChat("bob")]]);
  expect(inChat).toEqual(["bob"]);
});

test("a second chat waits until the first has its message", async () => {
  hasChat = false;
  await interrupted(chat("bob"), chat("cat"));
  await start();
  await comeBack();
  await comeBack();
  expect(navigate.mock.calls).toEqual([[toChat("cat")]]);
  hasChat = true;
  await start();
  await pass(1);
  expect(inChat).toEqual(["cat", "bob"]);
  expect(navigate.mock.calls).toEqual([[toChat("cat")], [toChat("bob")]]);
});

test.each([
  ["post", "Your photo or video wasn’t added"],
  ["avatar", "Your photo wasn’t added"],
] as const)(
  "a photo for a %s that couldn't be read is asked for again, once",
  async (kind, title) => {
    await interrupted(chat("bob"), { kind, userId: "u1" });
    phone.unreadable = "thrown";
    await start();
    await pass(1);
    expect(alert.mock.calls).toEqual([
      [title, expect.stringContaining("choose it again")],
    ]);
    // No editor without a photo, and the chat isn't kept waiting.
    expect(find("post-sheet")).toBe(null);
    expect(find("editor")).toBe(null);
    expect(navigate.mock.calls).toEqual([[toChat("bob")]]);
    await comeBack();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(phone.secure.size).toBe(0);
  },
);

describe("recovered videos", () => {
  const clip = (name: string, more: Partial<Photo> = {}) => {
    const uri = `file:///cache/ImagePicker/${name}.mp4`;
    phone.files.set(uri, { text: name, modifiedAt: Date.now() });
    return {
      uri,
      width: 9,
      height: 16,
      type: "video",
      duration: 10_000,
      fileSize: 5_000_000,
      ...more,
    } as Photo;
  };
  const videos = () =>
    [...phone.files.keys()].filter((uri) => uri.endsWith(".mp4"));
  const read = () =>
    act(async () => alert.mock.lastCall![2][0].onPress() as void);
  const post: PickerPurpose = { kind: "post", userId: "u1" };
  const story: PickerPurpose = { kind: "story", userId: "u1" };

  test.each([
    ["long", { duration: 61_000 }, "60 seconds"],
    ["large", { fileSize: 101 * 1024 * 1024 }, "100 MB"],
  ])("one that's too %s isn't opened, and is deleted", async (_, more, why) => {
    await interrupted(post);
    phone.pending = { assets: [clip("bad", more)] };
    await start();
    await pass(1);
    expect(alert).toHaveBeenCalledExactlyOnceWith(
      "Your video wasn’t added",
      expect.stringContaining(why),
      expect.anything(),
      expect.anything(),
    );
    expect(videos()).toEqual([]);
    await read();
    await pass(1);
    expect(find("post-sheet")).toBe(null);
    await comeBack();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(phone.secure.size).toBe(0);
  });

  test("one that's fine is opened, and kept", async () => {
    await interrupted(post);
    const good = clip("good");
    phone.pending = { assets: [good] };
    await start();
    await pass(1);
    expect(alert).not.toHaveBeenCalled();
    expect(find("post-sheet")!.dataset.uri).toBe(good.uri);
    expect(videos()).toEqual([good.uri]);
    await tap("post-close");
    expect(videos()).toEqual([]);
  });

  test("the rest of a story is opened once it's told what was left out", async () => {
    await interrupted(story);
    const good = clip("good");
    const still = photo("still");
    phone.pending = {
      assets: [clip("bad", { duration: 90_000 }), good, still],
    };
    await start();
    await pass(1);
    expect(navigate).not.toHaveBeenCalled();
    await read();
    await pass(1);
    expect(navigate.mock.calls).toEqual([["/home"]]);
    expect(inStory).toEqual([good.uri, still.uri]);
    expect(videos()).toEqual([good.uri]);
  });

  test("a chat isn't kept waiting by one that can't be used", async () => {
    await interrupted(chat("bob"), post);
    phone.pending = { assets: [clip("bad", { duration: 90_000 })] };
    await start();
    await pass(1);
    expect(navigate).not.toHaveBeenCalled();
    await read();
    await pass(1);
    expect(navigate.mock.calls).toEqual([[toChat("bob")]]);
  });

  test("one that's replaced before anyone saw it is deleted", async () => {
    await interrupted(story);
    phone.pending = { assets: [clip("old")] };
    vi.resetModules();
    const picker = await import("@/photos/picker");
    phone.gallery.mockClear();
    void picker.pickPhotos(story, 1);
    await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
    const good = clip("new");
    phone.pending = { assets: [good] };
    await start();
    await pass(1);
    expect(inStory).toEqual([good.uri]);
    expect(videos()).toEqual([good.uri]);
  });

  test("none are left after signing out", async () => {
    await interrupted(story);
    phone.pending = { assets: [clip("old")] };
    vi.resetModules();
    const picker = await import("@/photos/picker");
    phone.gallery.mockClear();
    void picker.pickPhotos(story, 1);
    await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
    expect(videos()).toHaveLength(1);
    phone.pending = null;
    await picker.forgetPicker();
    expect(videos()).toEqual([]);
  });
});

test.each([
  ["post", "post-sheet", "post-close"],
  ["avatar", "editor", "editor-close"],
] as const)(
  "a %s photo that was recovered outlives a later one that couldn't be read",
  async (kind, editor, close) => {
    await interrupted({ kind, userId: "u1" }, { kind, userId: "u1" });
    phone.unreadable = "thrown";
    await start();
    await pass(1);
    // First that the new one is missing, then the one from before.
    expect(alert).toHaveBeenCalledTimes(1);
    expect(find(editor)!.dataset.uri).toContain(kind);
    await tap(close);
    await comeBack();
    expect(find(editor)).toBe(null);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(phone.secure.size).toBe(0);
  },
);
