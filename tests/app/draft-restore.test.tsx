// @vitest-environment happy-dom
import { act, createContext, useContext, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ChatScreen from "@/app/chat/[id]";
import { OutboxProvider } from "@/chat/Outbox";
import { forgetPicker, type Photo } from "@/photos/picker";
import { useRecoveredPhoto } from "@/photos/use-recovered-photo";
import { phone, photo, resetPhone } from "./phone";

/**
 * The real picker, recovery and chat screen together. Only the phone itself and
 * the server are stand-ins.
 */
const upload = vi.fn();
const deliver = vi.fn();
const alert = vi.fn();
const app = vi.hoisted(() => ({
  currentState: "background",
  listeners: new Set<(state: string) => void>(),
  addEventListener(_: string, listener: (state: string) => void) {
    app.listeners.add(listener);
    return { remove: () => void app.listeners.delete(listener) };
  },
}));

// Dialogs waiting for their turn have their own tests. See alert.test.ts.
vi.mock("@/Notice", () => ({ useNotice: () => () => {} }));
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
vi.mock("expo-image", () => ({
  Image: Object.assign(() => null, {
    clearMemoryCache: async () => true,
    loadAsync: async () => ({ width: 4, height: 3 }),
  }),
}));
let ids = 0;
vi.mock("expo-crypto", () => ({ randomUUID: () => `id${++ids}` }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "b0b0b0b0b0b0b0b0b0" }),
  useIsFocused: () => true,
  router: { navigate: () => {} },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => children,
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useMutation: () => deliver,
  useQuery: () => ({
    person: { id: "b0b0b0b0b0b0b0b0b0", username: "bob" },
    canSend: true,
    unread: 0,
  }),
  usePaginatedQuery: () => history,
}));
const history = { results: [], status: "Exhausted", loadMore: () => {} };
vi.mock("@/feed/use-photo-upload", () => ({
  usePhotoUpload: () => ({ send: upload, verify: async () => null }),
}));
vi.mock("@/feed/FeedSession", () => ({ useFeedSession: () => useSession() }));
vi.mock("@/session/ConvexSession", () => {
  const { signal } = new AbortController();
  return {
    useSessionState: () => ({ userId: "u1", signal, photoToken: { peek: () => "t" } }),
  };
});
vi.mock("@/photos/MemberPhoto", () => ({ useMemberPhoto: () => ({}) }));
vi.mock("@/feed/open-profile", () => ({ openProfile: () => {} }));

const Session = createContext<object>({});
const useSession = () => useContext(Session);
const onPost = () => {};
function App() {
  const found = useRecoveredPhoto("u1", onPost);
  return (
    <Session.Provider value={{ viewer: { username: "ana" }, ...found }}>
      <OutboxProvider>
        <ChatScreen />
      </OutboxProvider>
    </Session.Provider>
  );
}

const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const tap = (testID: string) => act(async () => find(testID)!.click());
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = (option: string) =>
  act(async () => {
    const [, , buttons] = alert.mock.lastCall as [
      string,
      string,
      { text: string; onPress: () => void }[],
    ];
    buttons.find(({ text }) => text === option)!.onPress();
  });
const text = () => (find("chat-input") as HTMLInputElement).value;
const type = (value: string) =>
  act(async () => {
    const input = find("chat-input") as HTMLInputElement;
    // React only notices a change made through the original setter.
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(input),
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const previews = () =>
  document.querySelectorAll('[data-testid^="photo-remove-"]').length;
const photos = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => photo(`${prefix}${i}`));
const uris = (list: Photo[]) => list.map(({ uri }) => uri);
/** Sends what's in the field, and returns what left the phone. */
async function send() {
  upload.mockClear();
  deliver.mockClear();
  await tap("chat-send");
  await pass(1);
  return {
    text: deliver.mock.calls[0][0].text,
    photos: upload.mock.calls.map(([{ uri }]) => uri),
  };
}
const turn = (state: string) =>
  act(async () => {
    app.currentState = state;
    for (const listener of app.listeners) listener(state);
  });

let root: { render: (node: ReactNode) => void; unmount: () => void };
const start = () => act(async () => root.render(<App />));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  resetPhone();
  app.currentState = "background";
  alert.mockReset();
  deliver.mockReset().mockResolvedValue("message");
  upload.mockReset().mockImplementation(async ({ uri }) => `media ${uri}`);
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Android closes the app while `count` photos are in message A, or chosen. */
async function interruptA(count: number, held?: { text: string; photos: Photo[] }[]) {
  // Its own copy of the picker, as another process has.
  vi.resetModules();
  const before = await import("@/photos/picker");
  const kept = photos("old", count - 1);
  void before.pickPhotos(
    { kind: "chat", to: "b0b0b0b0b0b0b0b0b0", userId: "u1", draft: "a" },
    10,
    { text: "old caption", photos: kept, held },
  );
  await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  const chosen = photo("old-chosen");
  phone.pending = { assets: [chosen] };
  phone.gallery.mockClear();
  return uris([...kept, chosen]);
}
/** The gallery opens, and closes with these photos once the result is called. */
function nextChoice() {
  let end!: (result: object) => void;
  phone.gallery.mockReturnValueOnce(new Promise((yes) => (end = yes)));
  return async (assets: Photo[]) => {
    phone.pending = null;
    await act(async () => end({ assets }));
    await pass(1);
  };
}

test("9 old photos and 3 new ones stay two messages", async () => {
  const old = await interruptA(9);
  await start();
  await turn("active");
  // Before the wait is over, the member starts another message here.
  const end = nextChoice();
  await tap("chat-gallery");
  await pass(2000);
  // The old one is found while the gallery is open, and isn't put in the field.
  expect(previews()).toBe(0);
  expect(text()).toBe("");
  const fresh = photos("new", 3);
  await end(fresh);
  await type("new caption");
  expect(previews()).toBe(3);
  expect(find("held-summary")!.textContent).toBe("9 photos · “old caption”");

  expect(await send()).toEqual({ text: "new caption", photos: uris(fresh) });
  // Still only offered.
  expect(previews()).toBe(0);
  await tap("held-restore");
  expect(find("held-draft")).toBe(null);
  expect(text()).toBe("old caption");
  expect(previews()).toBe(9);
  expect(await send()).toEqual({ text: "old caption", photos: old });
});

test("restoring one sets the other aside, whole", async () => {
  const old = await interruptA(9);
  await start();
  const end = nextChoice();
  await tap("chat-gallery");
  await turn("active");
  const fresh = photos("new", 3);
  await end(fresh);
  await type("new caption");
  await pass(2000);
  expect(previews()).toBe(3);
  await tap("held-restore");
  expect(previews()).toBe(9);
  expect(find("held-summary")!.textContent).toBe("3 photos · “new caption”");
  expect(await send()).toEqual({ text: "old caption", photos: old });
  await tap("held-restore");
  expect(await send()).toEqual({ text: "new caption", photos: uris(fresh) });
});

test("the older one is only deleted when the member confirms it", async () => {
  await interruptA(2);
  await start();
  await type("new");
  await turn("active");
  await pass(2000);
  await tap("held-delete");
  expect(find("held-draft")).not.toBe(null);
  await press("Delete");
  expect(find("held-draft")).toBe(null);
  expect(text()).toBe("new");
});

test("photos chosen from a dialog opened before the recovery count what's there", async () => {
  await interruptA(9);
  await start();
  await turn("active");
  await tap("chat-add");
  // Nothing newer was begun yet, so the old one is back in the field.
  await pass(2000);
  expect(previews()).toBe(9);
  await press("Choose from gallery");
  await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  const saved = JSON.parse(phone.files.get("file:///cache/chat-draft.json")!.text);
  expect(saved.text).toBe("old caption");
  expect(saved.photos).toHaveLength(9);
  await act(async () => (await import("@/photos/picker")).forgetPicker());
});

test("one that's set aside survives Android closing the app again", async () => {
  const held = [{ text: "oldest", photos: photos("oldest", 9) }];
  const old = await interruptA(4, held);
  await start();
  await turn("active");
  await pass(2000);
  expect(find("held-summary")!.textContent).toBe("9 photos · “oldest”");
  expect(await send()).toEqual({ text: "old caption", photos: old });
  await tap("held-restore");
  expect(await send()).toEqual({ text: "oldest", photos: uris(held[0].photos) });
});

describe.each(["gallery", "camera"] as const)(
  "two restarts in a row, the second with the %s open",
  (kind) => {
    /** Message B, begun before A was recovered. Android closes that one too. */
    async function interruptB(app: typeof import("@/photos/picker")) {
      // So that nothing of A is as new as B.
      await vi.advanceTimersByTimeAsync(1000);
      const kept = photos("new", 2);
      const draft = { text: "new caption", photos: kept };
      const purpose = {
        kind: "chat",
        to: "b0b0b0b0b0b0b0b0b0",
        userId: "u1",
        draft: "b",
      } as const;
      phone.gallery.mockClear();
      phone.camera.mockClear();
      if (kind === "gallery") void app.pickPhotos(purpose, 8, draft);
      else void app.takePhoto(purpose, draft);
      await vi.waitFor(() => expect(phone[kind]).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(1000);
      const chosen = photo("new-chosen");
      // Expo only hands over what came from the gallery.
      phone.pending = kind === "gallery" ? { assets: [chosen] } : null;
      return uris([...kept, chosen]);
    }
    const restart = async () => {
      vi.resetModules();
      return await import("@/photos/picker");
    };
    /** Both are there, each with its own caption and photos. */
    async function expectBoth(old: string[], fresh: string[]) {
      expect(text()).toBe("new caption");
      expect(previews()).toBe(3);
      expect(find("held-summary")!.textContent).toBe("9 photos · “old caption”");
      expect(await send()).toEqual({ text: "new caption", photos: fresh });
      await tap("held-restore");
      expect(await send()).toEqual({ text: "old caption", photos: old });
      expect(find("held-draft")).toBe(null);
    }

    test("keeps 9 old photos and 3 new ones as two messages", async () => {
      const old = await interruptA(9);
      const fresh = await interruptB(await restart());
      await start();
      await turn("active");
      await pass(2000);
      await expectBoth(old, fresh);
      // Taken by the chat, so nothing is offered again.
      const after = await restart();
      expect(await after.recoverPhoto("u1")).toBe(null);
      expect(phone.files.has("file:///cache/chat-recovered.json")).toBe(false);
    });

    test("also if the first one was found, but no screen had it yet", async () => {
      const old = await interruptA(9);
      const second = await restart();
      const found = await second.recoverPhoto("u1", null, new Set());
      expect(found?.draft?.text).toBe("old caption");
      const fresh = await interruptB(second);
      await start();
      await turn("active");
      await pass(2000);
      await expectBoth(old, fresh);
    });

    test("also if the chat had only just been given the first one", async () => {
      const old = await interruptA(9);
      await start();
      await turn("active");
      const isGallery = kind === "gallery";
      await type("new caption");
      if (isGallery) await tap("chat-gallery");
      else {
        await tap("chat-add");
        await press("Take photo");
      }
      await vi.waitFor(() => expect(phone[kind]).toHaveBeenCalledTimes(1));
      await pass(2000);
      expect(find("held-summary")!.textContent).toBe("9 photos · “old caption”");
      // What's kept for the open choice was written before that.
      const third = await restart();
      phone.pending = null;
      const known = new Set<string>();
      const newer = await third.recoverPhoto("u1", null, known);
      expect(newer?.draft).toMatchObject({ text: "new caption", photos: [] });
      const older = await third.recoverPhoto("u1", null, known);
      expect(older?.draft?.text).toBe("old caption");
      expect(uris([...older!.draft!.photos, ...older!.photos])).toEqual(old);
      expect(await third.recoverPhoto("u1", null, known)).toBe(null);
      await act(async () => forgetPicker());
    });
  },
);

test("what was set aside is gone for good once it's deleted", async () => {
  await interruptA(9);
  await start();
  await type("new");
  await turn("active");
  await pass(2000);
  await tap("held-delete");
  await press("Delete");
  vi.resetModules();
  const after = await import("@/photos/picker");
  expect(await after.recoverPhoto("u1")).toBe(null);
});

test("a restart halfway through the recovery loses nothing, and repeats nothing", async () => {
  const old = await interruptA(9);
  vi.resetModules();
  const second = await import("@/photos/picker");
  // The app is closed before the first record can be cleared.
  phone.storing = () => new Promise(() => {});
  void second.recoverPhoto("u1");
  await vi.waitFor(() =>
    expect(phone.files.has("file:///cache/chat-recovered.json")).toBe(true),
  );
  phone.storing = undefined;
  // Android hands over what was chosen only once.
  phone.pending = null;
  await start();
  await turn("active");
  await pass(2000);
  expect(find("held-draft")).toBe(null);
  expect(await send()).toEqual({ text: "old caption", photos: old });
});

test("photos that couldn't be read are asked for again, with the message back", async () => {
  await interruptA(3);
  phone.unreadable = "thrown";
  await start();
  await turn("active");
  await pass(2000);
  expect(alert.mock.calls).toEqual([
    ["Your photos weren’t added", expect.stringContaining("choose them again")],
  ]);
  expect(text()).toBe("old caption");
  expect(previews()).toBe(2);
  // Not once more after coming back.
  await turn("background");
  await turn("active");
  await pass(5000);
  expect(alert).toHaveBeenCalledTimes(1);
});

test("a gallery that was just closed brings back the message without a warning", async () => {
  await interruptA(3);
  phone.pending = null;
  await start();
  await turn("active");
  await pass(2000);
  expect(text()).toBe("old caption");
  expect(previews()).toBe(2);
  expect(alert).not.toHaveBeenCalled();
});

test("photos the open gallery fails to hand over are asked for again", async () => {
  await start();
  await turn("active");
  await pass(5000);
  await type("caption");
  phone.gallery.mockRejectedValueOnce(new Error("Failed to write a file"));
  await tap("chat-gallery");
  await pass(1);
  expect(alert.mock.calls).toEqual([
    ["Nothing was added", expect.stringContaining("choose it again")],
  ]);
  expect(text()).toBe("caption");
  // The next try works as usual.
  phone.gallery.mockReset().mockResolvedValueOnce({ assets: photos("new", 2) });
  await tap("chat-gallery");
  await pass(1);
  expect(previews()).toBe(2);
  expect(alert).toHaveBeenCalledTimes(1);
});
