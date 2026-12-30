import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Photo, PickerPurpose } from "@/photos/picker";
import { endProcess, phone, photo, resetPhone } from "./phone";

/**
 * What's kept before the gallery opens, on a phone that only claims to have
 * written it, and what's made of an answer from Android without photos.
 */
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
vi.mock("expo-image-picker", async () => (await import("./phone")).imagePicker);
vi.mock("expo-image", () => ({
  Image: { loadAsync: async () => ({ width: 4, height: 3 }) },
}));
const alert = vi.fn();
// Dialogs waiting for their turn have their own tests. See alert.test.ts.
vi.mock("@/alert", () => ({ Alert: { alert: (...args: unknown[]) => alert(...args) }, forgetAlerts() {} }));
vi.mock("react-native", () => ({
  Alert: { alert: (...args: unknown[]) => alert(...args) },
  Linking: {},
  Platform: { OS: "android" },
}));

const recordKey = "photo-picker-purpose";
const inCache = (name: string) => `file:///cache/${name}`;
const chat = (draft = "a", userId = "u1"): PickerPurpose => ({
  kind: "chat",
  to: "bob",
  userId,
  draft,
});
const uris = (photos: Photo[] = []) => photos.map(({ uri }) => uri);
const jsonFiles = () =>
  [...phone.files.keys()].filter((uri) => uri.endsWith(".json"));

type App = typeof import("@/photos/picker");
/** Another process, which has only what's on the disk. */
async function restart(): Promise<App> {
  endProcess();
  vi.resetModules();
  phone.gallery.mockClear();
  phone.camera.mockClear();
  return await import("@/photos/picker");
}
const find = (app: App, userId = "u1") =>
  app.recoverPhoto(userId, null, new Set());
/** The gallery opens for a message with one photo, and stays open. */
async function openGallery(app: App, draft = "a") {
  const kept = photo(draft);
  void app.pickPhotos(chat(draft), 9, { text: draft, photos: [kept] });
  await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  return kept.uri;
}
const pretendToStore = () => (phone.pretends = (name) => name === recordKey);

beforeEach(() => {
  resetPhone();
  alert.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

describe("the secure store only claims to have the choice", () => {
  test("the message and the chosen photos are recovered all the same", async () => {
    const app = await restart();
    pretendToStore();
    const kept = await openGallery(app);
    const chosen = [photo("n1"), photo("n2")];
    phone.pending = { assets: chosen };
    const second = await restart();
    expect(phone.secure.has(recordKey)).toBe(false);
    const found = await find(second);
    expect(found).toMatchObject({ purpose: chat(), draft: { text: "a" } });
    expect(uris(found?.draft?.photos)).toEqual([kept]);
    expect(uris(found?.photos)).toEqual(uris(chosen));
    // Once the chat has it, closing the app discards it as always.
    await second.takeRecovered(found!.id);
    phone.pending = null;
    expect(await find(await restart())).toBe(null);
    expect(phone.secure.size).toBe(0);
    expect(jsonFiles()).toEqual([]);
  });

  test("also after another restart before the photos reached the list", async () => {
    const app = await restart();
    pretendToStore();
    await openGallery(app);
    const chosen = [photo("n1")];
    phone.pending = { assets: chosen };
    const second = await restart();
    phone.fails = (what, name) =>
      what === "write" && name.startsWith("chat-recovered");
    await find(second);
    phone.pending = null;
    const third = await restart();
    phone.fails = undefined;
    const found = await find(third);
    expect(found?.draft?.text).toBe("a");
    expect(uris(found?.photos)).toEqual(uris(chosen));
  });

  test("the camera's photo is recovered too", async () => {
    const app = await restart();
    pretendToStore();
    void app.takePhoto(chat(), { text: "a", photos: [] });
    await vi.waitFor(() => expect(phone.camera).toHaveBeenCalledTimes(1));
    const taken = photo("taken");
    expect(uris((await find(await restart()))?.photos)).toEqual([taken.uri]);
  });

  test("an older choice that's still in the store doesn't get the photos", async () => {
    const app = await restart();
    pretendToStore();
    await openGallery(app);
    // The disk never got the new one.
    const old = JSON.stringify({ ...chat("old"), to: "eve", choice: "old" });
    phone.onDisk.set(recordKey, old);
    phone.pending = { assets: [photo("n1")] };
    const second = await restart();
    expect(phone.secure.get(recordKey)).toBe(old);
    expect(await find(second)).toMatchObject({ purpose: chat() });
  });

  test("another member gets nothing, and nothing of it stays", async () => {
    const app = await restart();
    pretendToStore();
    await openGallery(app);
    phone.pending = { assets: [photo("n1")] };
    const second = await restart();
    expect(await find(second, "u2")).toBe(null);
    await second.forgetOthers("u2");
    expect(jsonFiles()).toEqual([]);
    phone.pending = null;
    expect(await find(await restart())).toBe(null);
  });

  test.each([false, true])(
    "signing out drops it, even if its file can't be deleted: %s",
    async (isStuck) => {
      const app = await restart();
      pretendToStore();
      await openGallery(app);
      const second = await restart();
      if (isStuck)
        phone.fails = (what, name) =>
          what === "delete" && name === "chat-choice.json";
      await second.forgetPicker().catch(() => {});
      phone.pretends = undefined;
      expect(await find(await restart())).toBe(null);
      phone.fails = undefined;
      expect(await find(await restart())).toBe(null);
      expect(jsonFiles()).toEqual([]);
    },
  );
});

test("a choice that an earlier version kept only in the store is recovered", async () => {
  await openGallery(await restart());
  phone.files.delete(inCache("chat-choice.json"));
  expect((await find(await restart()))?.draft?.text).toBe("a");
});

test("closing the gallery normally leaves no copy of the choice", async () => {
  const app = await restart();
  let isKept = false;
  phone.gallery.mockImplementationOnce(async () => {
    isKept = phone.files.has(inCache("chat-choice.json"));
    return { canceled: true, assets: null };
  });
  await app.pickPhotos(chat(), 9, { text: "a", photos: [] });
  expect(isKept).toBe(true);
  expect(alert).not.toHaveBeenCalled();
  expect(jsonFiles()).toEqual([]);
  expect(await find(await restart())).toBe(null);
});

describe("a file that's cut short, although the phone says it's written", () => {
  test.each(["chat-draft.json", "chat-choice.json"])(
    "%s: the gallery doesn't open over a message",
    async (name) => {
      const app = await restart();
      phone.pretends = (one) => one === name;
      const draft = { text: "a", photos: [] };
      expect(await app.pickPhotos(chat(), 9, draft)).toEqual([]);
      expect(phone.gallery).not.toHaveBeenCalled();
      expect(alert.mock.calls.map(([title]) => title)).toEqual([
        "Couldn’t open your photos",
      ]);
      expect(jsonFiles()).toEqual([]);
      // With nothing to lose, it's only a photo.
      phone.gallery.mockResolvedValueOnce({ assets: [photo("n1")] });
      const empty = { text: "", photos: [] };
      expect(await app.pickPhotos(chat(), 9, empty)).toHaveLength(1);
    },
  );

  test("the copy of the chosen photos is written again", async () => {
    await openGallery(await restart());
    const chosen = [photo("n1"), photo("n2")];
    phone.pending = { assets: chosen };
    const second = await restart();
    // Neither place really has them, and they can't be moved on yet.
    phone.pretends = (name) =>
      name === "chat-handed-over.json" || name === recordKey;
    phone.fails = (what, name) =>
      what === "read" && name === "photo-picker-taken";
    await find(second);
    phone.pending = null;
    phone.pretends = (name) => name === recordKey;
    await find(second);
    const third = await restart();
    phone.fails = phone.pretends = undefined;
    expect(uris((await find(third))?.photos)).toEqual(uris(chosen));
  });
});

describe("a later recovery that fails", () => {
  /** Android closes the app while a photo is chosen for a post. */
  async function interruptPost(app: App) {
    void app.pickPhoto({ kind: "post", userId: "u1" });
    await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  }
  async function recoverAll(app: App) {
    const known = new Set<string>();
    const all: (string[] | "lost")[] = [];
    for (;;) {
      const one = await app.recoverPhoto("u1", null, known);
      if (!one) return all;
      all.push(one.isLost ? "lost" : uris(one.photos));
      await app.takeRecovered(one.id);
    }
  }

  test("doesn't replace the photo recovered before, however often", async () => {
    await interruptPost(await restart());
    const first = photo("first");
    phone.pending = { assets: [first] };
    for (let i = 0; i < 2; i++) {
      await interruptPost(await restart());
      phone.unreadable = "thrown";
    }
    // The member is told once, not for each.
    expect(await recoverAll(await restart())).toEqual(["lost", [first.uri]]);
    expect(await recoverAll(await restart())).toEqual([]);
  });

  test("but one that works does, as before", async () => {
    await interruptPost(await restart());
    phone.pending = { assets: [photo("first")] };
    await interruptPost(await restart());
    const second = photo("second");
    phone.pending = { assets: [second] };
    expect(await recoverAll(await restart())).toEqual([[second.uri]]);
  });
});

describe("Android answers without photos after a restart", () => {
  test.each([
    ["an empty list", { canceled: false, assets: [] }],
    ["no list", { canceled: false, assets: null }],
  ])("%s isn't taken for a gallery that was closed", async (_, answer) => {
    const kept = await openGallery(await restart());
    phone.pending = answer as typeof phone.pending;
    const found = await find(await restart());
    expect(found).toMatchObject({ isLost: true, draft: { text: "a" } });
    expect(uris(found?.draft?.photos)).toEqual([kept]);
  });

  test.each([
    ["nothing", null],
    ["a cancellation", { canceled: true, assets: null }],
  ])("%s gives no warning", async (_, answer) => {
    await openGallery(await restart());
    phone.pending = answer as typeof phone.pending;
    const found = await find(await restart());
    expect(found?.draft?.text).toBe("a");
    expect(found).not.toHaveProperty("isLost");
  });

  test("photos whose files are gone are missing too", async () => {
    await openGallery(await restart());
    const gone = photo("gone");
    phone.pending = { assets: [gone] };
    phone.files.delete(gone.uri);
    expect(await find(await restart())).toMatchObject({
      isLost: true,
      photos: [],
    });
  });
});

test("a gallery that answers nothing at all while the app is open gives a warning", async () => {
  const app = await restart();
  phone.gallery.mockResolvedValueOnce(null);
  await app.pickPhotos(chat(), 9, { text: "a", photos: [] });
  expect(alert.mock.calls.map(([title]) => title)).toEqual([
    "Nothing was added",
  ]);
});
