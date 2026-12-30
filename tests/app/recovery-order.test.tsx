// @vitest-environment happy-dom
import { act, useEffect, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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
function Chat() {
  const { recovered, takeRecovered } = useFeedSession();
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

test.each(["post", "avatar"] as const)(
  "a photo for a %s that couldn't be read is asked for again, once",
  async (kind) => {
    await interrupted(chat("bob"), { kind, userId: "u1" });
    phone.unreadable = "thrown";
    await start();
    await pass(1);
    expect(alert.mock.calls).toEqual([
      ["Your photo wasn’t added", expect.stringContaining("choose it again")],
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
