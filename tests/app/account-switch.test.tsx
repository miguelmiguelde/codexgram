// @vitest-environment happy-dom
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { PickerPurpose } from "@/photos/picker";
import { phone, photo, resetPhone } from "./phone";

/** The real session, cleanup and picker, with a phone and login to test them. */
const login = vi.hoisted(() => ({ userId: "u1" as string | null }));
vi.mock("@clerk/expo", () => ({
  useAuth: () => ({
    isLoaded: true,
    userId: login.userId,
    sessionId: login.userId && `session of ${login.userId}`,
  }),
  useSession: () => ({ session: null }),
}));
vi.mock("convex/react", () => ({
  ConvexProviderWithAuth: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/session/client", () => ({
  SessionClient: class {
    signal = new AbortController().signal;
    end() {}
  },
}));
vi.mock("@/config", () => ({ config: { convexUrl: "https://test" } }));
const alert = vi.fn();
const states = new Set<(state: string) => void>();
vi.mock("react-native", async () =>
  (await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
    os: "android",
    appState: {
      currentState: "active",
      addEventListener: (_: string, listener: (state: string) => void) => {
        states.add(listener);
        return { remove: () => void states.delete(listener) };
      },
    },
  }),
);
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
vi.mock("expo-image-picker", async () => (await import("./phone")).imagePicker);
const clearDiskCache = vi.fn();
vi.mock("expo-image", () => ({
  Image: {
    clearMemoryCache: async () => true,
    clearDiskCache: () => clearDiskCache(),
    loadAsync: async () => ({ width: 4, height: 3 }),
  },
}));

const endOthers = vi.hoisted(() => vi.fn());
vi.mock("@/notifications/device", () => ({ endOthers }));

const recordKey = "photo-picker-purpose";
const markKey = "cleanup-pending";
const draftUri = "file:///cache/chat-draft.json";
const cached = (name: string) => `file:///cache/ImagePicker/${name}.jpg`;
const wait = (ms = 20) => new Promise((yes) => setTimeout(yes, ms));
/** Something the phone takes its time for. */
function delay() {
  let finish!: () => void;
  const done = new Promise<void>((yes) => (finish = yes));
  return { done, finish };
}

let close: () => Promise<void> = async () => {};
/** Opens the app for whoever is logged in. Only store and files are left. */
async function launch(children: ReactNode = null) {
  vi.resetModules();
  const { act } = await import("react");
  // @ts-expect-error The app itself has no use for its types.
  const { createRoot } = await import("react-dom/client");
  const { ConvexSession } = await import("@/session/ConvexSession");
  const picker = await import("@/photos/picker");
  const root = createRoot(document.createElement("div"));
  const render = () =>
    act(async () => root.render(<ConvexSession>{children}</ConvexSession>));
  await render();
  close = () => act(async () => root.unmount());
  return {
    ...picker,
    async switchTo(userId: string | null) {
      login.userId = userId;
      await render();
      // Nobody chooses a photo in the same millisecond.
      await wait(5);
    },
  };
}
type App = Awaited<ReturnType<typeof launch>>;
const purposeOf = (userId: string): PickerPurpose => ({
  kind: "chat",
  to: "bob",
  userId,
  draft: `draft of ${userId}`,
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  resetPhone();
  alert.mockReset();
  login.userId = "u1";
  clearDiskCache.mockReset().mockResolvedValue(true);
});
afterEach(async () => {
  await close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("notifications end for everyone else, whenever the member changes or the app comes back", async () => {
  endOthers.mockReset();
  const app = await launch();
  expect(endOthers.mock.calls).toEqual([["u1"]]);
  await app.switchTo("u2");
  await app.switchTo(null);
  expect(endOthers.mock.calls).toEqual([["u1"], ["u2"], [null]]);
  // What's left is also finished while nobody is signed in.
  for (const change of [...states]) change("background");
  expect(endOthers).toHaveBeenCalledTimes(3);
  for (const change of [...states]) change("active");
  expect(endOthers.mock.calls.slice(3)).toEqual([[null]]);
  await close();
  expect(states.size).toBe(0);
});

test("a dialog does nothing once its session ends, unlike the next one's own", async () => {
  type Dialogs = typeof import("@/alert");
  let dialogs!: Dialogs;
  const answered: string[] = [];
  /** Every session tells its member something right away. */
  function Greeting() {
    useEffect(() => {
      const who = login.userId!;
      const onPress = () => {
        answered.push(who);
        dialogs.Alert.alert(`Are you sure, ${who}?`);
      };
      dialogs.Alert.alert(`Hello ${who}`, "", [{ text: "OK", onPress }]);
    }, []);
    return null;
  }
  const titles = () => alert.mock.calls.map(([title]) => title);
  const buttonOf = (call: number) => alert.mock.calls[call][2][0];

  const starting = launch(<Greeting />);
  // The same one the session uses. Launching loads it again.
  dialogs = await import("@/alert");
  const app = await starting;
  await app.switchTo("u2");
  expect(titles()).toEqual(["Hello u1", "Hello u2"]);
  buttonOf(0).onPress();
  expect(answered).toEqual([]);
  expect(titles()).toEqual(["Hello u1", "Hello u2"]);
  buttonOf(1).onPress();
  expect(answered).toEqual(["u2"]);
  expect(titles().at(-1)).toBe("Are you sure, u2?");
});

describe.each(["gallery", "camera"] as const)(
  "the next account opens the %s while the last one is still being cleaned up",
  (kind) => {
    /** Ana's message, with the gallery still open when her session ends. */
    async function openForAna(app: App) {
      void app.pickPhotos(purposeOf("u1"), 9, {
        text: "ana",
        photos: [photo("ana")],
      });
      await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
      phone.gallery.mockClear();
      await wait(5);
    }
    function openForBen(app: App) {
      let end!: (result: object) => void;
      phone[kind].mockReturnValueOnce(new Promise((yes) => (end = yes)));
      const draft = { text: "ben", photos: [photo("ben")] };
      const chosen =
        kind === "gallery"
          ? app.pickPhotos(purposeOf("u2"), 9, draft)
          : app.takePhoto(purposeOf("u2"), draft).then((one) => one && [one]);
      return { end, chosen };
    }
    const opened = () =>
      vi.waitFor(() => expect(phone[kind]).toHaveBeenCalledTimes(1));
    /** Ben's entry, text, photo and lock are all there, and nothing of Ana's. */
    async function expectBenKept(app: App) {
      expect(JSON.parse(phone.secure.get(recordKey)!)).toMatchObject(
        purposeOf("u2"),
      );
      expect(JSON.parse(phone.files.get(draftUri)!.text)).toMatchObject({
        text: "ben",
        photos: [{ uri: cached("ben") }],
      });
      expect(phone.files.has(cached("ben"))).toBe(true);
      expect(phone.files.has(cached("ana"))).toBe(false);
      const { length } = phone.gallery.mock.calls;
      expect(await app.pickPhotos(purposeOf("u2"), 9)).toEqual([]);
      expect(phone.gallery.mock.calls).toHaveLength(length);
    }

    test("and keeps everything when that takes long", async () => {
      const app = await launch();
      await openForAna(app);
      const slow = delay();
      phone.storing = (key) => (key === markKey ? slow.done : undefined);
      await app.switchTo("u2");
      const ben = openForBen(app);
      await opened();
      slow.finish();
      await wait();
      await expectBenKept(app);
      const taken = photo("ben-new");
      ben.end({ assets: [taken] });
      expect(await ben.chosen).toEqual([taken]);
      expect(phone.files.has(taken.uri)).toBe(true);
      expect(phone.secure.size).toBe(0);
    });

    test("and waits for the last member's own record to be gone", async () => {
      const app = await launch();
      await openForAna(app);
      const slow = delay();
      phone.storing = (key) => (key === recordKey ? slow.done : undefined);
      await app.switchTo("u2");
      openForBen(app);
      await wait();
      expect(phone[kind]).not.toHaveBeenCalled();
      phone.storing = undefined;
      slow.finish();
      await opened();
      await wait();
      await expectBenKept(app);
    });

    test("and gets it all back if Android then closes the app", async () => {
      const app = await launch();
      await openForAna(app);
      // The cleanup never gets to its end, so the next launch finishes it.
      clearDiskCache.mockReturnValue(new Promise(() => {}));
      await app.switchTo("u2");
      openForBen(app);
      await opened();
      await wait();
      expect(phone.secure.has(markKey)).toBe(true);
      // One of Ana's that was missed.
      phone.files.set(cached("ana"), { text: "ana", modifiedAt: 1 });
      const chosen = photo("ben-new");
      phone.pending = { assets: [chosen] };
      await close();
      clearDiskCache.mockResolvedValue(true);

      const again = await launch();
      const found = await again.recoverPhoto("u2");
      expect(found?.purpose).toEqual(purposeOf("u2"));
      expect(found?.draft?.text).toBe("ben");
      expect(found?.draft?.photos.map(({ uri }) => uri)).toEqual([cached("ben")]);
      expect(found?.photos).toEqual([chosen]);
      await wait();
      expect(phone.files.has(cached("ben"))).toBe(true);
      expect(phone.files.has(chosen.uri)).toBe(true);
      expect(phone.files.has(cached("ana"))).toBe(false);
      expect(phone.secure.has(markKey)).toBe(false);
    });

    /** The clock is set back a day after Ana's session ended. */
    function setClockBack() {
      const now = Date.now.bind(Date);
      vi.spyOn(Date, "now").mockImplementation(() => now() - 24 * 60 * 60_000);
    }
    /** Android closes the app with a photo chosen or taken. */
    async function interruptBen(app: App) {
      openForBen(app);
      await opened();
      await wait(5);
      const chosen = photo("ben-new");
      // Expo only hands over what came from the gallery.
      phone.pending = kind === "gallery" ? { assets: [chosen] } : null;
      await close();
      clearDiskCache.mockResolvedValue(true);
    }
    async function expectBenRecovered(app: App) {
      const found = await app.recoverPhoto("u2");
      expect(found?.purpose).toEqual(purposeOf("u2"));
      expect(found?.draft?.text).toBe("ben");
      expect(found?.draft?.photos.map(({ uri }) => uri)).toEqual([cached("ben")]);
      expect(found?.photos.map(({ uri }) => uri)).toEqual([cached("ben-new")]);
      for (const name of ["ben", "ben-new"])
        expect(phone.files.has(cached(name))).toBe(true);
    }

    test("and gets it all back although the clock was set back", async () => {
      const app = await launch();
      const missed = photo("ana-missed");
      await openForAna(app);
      const kept = phone.files.get(missed.uri)!;
      clearDiskCache.mockReturnValue(new Promise(() => {}));
      await app.switchTo("u2");
      // As if the phone had failed to delete this one.
      phone.files.set(missed.uri, kept);
      setClockBack();
      await interruptBen(app);
      expect(phone.secure.has(markKey)).toBe(true);
      const again = await launch();
      await expectBenRecovered(again);
      await wait();
      expect([...phone.files.keys()].filter((uri) => uri.includes("ana"))).toEqual(
        [],
      );
      expect(phone.secure.size).toBe(0);
      expect(phone.files.size).toBe(2);
    });

    test("also when the version before this one had noted only the time", async () => {
      login.userId = "u2";
      const app = await launch();
      const missed = photo("ana-missed");
      phone.secure.set(markKey, String(Date.now()));
      setClockBack();
      await interruptBen(app);
      await expectBenRecovered(await launch());
      // Whose it is can't be told yet, so it goes once Ben has nothing waiting.
      await close();
      await launch();
      await wait();
      expect(phone.files.has(missed.uri)).toBe(false);
      expect(phone.secure.size).toBe(0);
    });

    test("and keeps it after an update from a version that noted no time", async () => {
      login.userId = "u2";
      const app = await launch();
      openForBen(app);
      await opened();
      phone.secure.set(markKey, "yes");
      await close();
      const again = await launch();
      expect((await again.recoverPhoto("u2"))?.draft?.text).toBe("ben");
      await wait();
      expect(phone.files.has(cached("ben"))).toBe(true);
      // Still to be done, once nothing of Ben's is in the way.
      expect(phone.secure.has(markKey)).toBe(true);
      await close();
      await launch();
      await wait();
      expect(phone.files.size).toBe(0);
      expect(phone.secure.size).toBe(0);
    });
  },
);

test("an interrupted cleanup still removes what another member left", async () => {
  const app = await launch();
  void app.pickPhotos(purposeOf("u1"), 9, { text: "ana", photos: [photo("ana")] });
  await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  await wait(5);
  phone.secure.set(markKey, String(Date.now()));
  await close();
  login.userId = "u2";
  const again = await launch();
  expect(await again.recoverPhoto("u2")).toBe(null);
  await wait();
  expect(phone.files.size).toBe(0);
  expect(phone.secure.size).toBe(0);
});
