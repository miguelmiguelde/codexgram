import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Photo, PickerPurpose } from "@/photos/picker";
import { phone, photo, resetPhone } from "./phone";

/**
 * Android closes the app again while something can't be read or loaded yet.
 * `loading` is what Expo makes of a photo file.
 */
const loading = vi.fn();
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
vi.mock("expo-image-picker", async () => ({
  ...(await import("./phone")).imagePicker,
  // As on a phone, which hands it over only once.
  getPendingResultAsync: async () => {
    const { pending } = phone;
    phone.pending = null;
    return pending;
  },
}));
vi.mock("expo-image", () => ({
  Image: { loadAsync: (uri: string) => loading(uri) },
}));
// Dialogs waiting for their turn have their own tests. See alert.test.ts.
vi.mock("@/alert", () => ({ Alert: { alert: () => {} }, forgetAlerts() {} }));
vi.mock("react-native", () => ({
  Alert: { alert: () => {} },
  Linking: {},
  Platform: { OS: "android" },
}));

const recordKey = "photo-picker-purpose";
const takenKey = "photo-picker-taken";
const purpose = (userId = "u1", draft = "a"): PickerPurpose => ({
  kind: "chat",
  to: "bob",
  userId,
  draft,
});
const uris = (photos: Photo[] = []) => photos.map(({ uri }) => uri);

type App = typeof import("@/photos/picker");
async function restart(): Promise<App> {
  vi.resetModules();
  phone.gallery.mockClear();
  phone.camera.mockClear();
  return await import("@/photos/picker");
}
const find = (app: App, userId = "u1") =>
  app.recoverPhoto(userId, null, new Set());
/** A message with one photo, and three more just chosen. */
async function interruptGallery() {
  const app = await restart();
  const kept = photo("kept");
  void app.pickPhotos(purpose(), 9, { text: "caption", photos: [kept] });
  await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  phone.pending = { assets: [photo("n1"), photo("n2"), photo("n3")] };
  return { kept: [kept.uri], chosen: uris(phone.pending.assets) };
}

/**
 * The other member's own choice, which Android interrupts by closing only the
 * screen. The app goes on, and so does whatever Android had for it before.
 */
async function expectOnlyTheirs(
  app: App,
  draft: { text: string; photos: Photo[] },
) {
  void app.pickPhotos(purpose("u2", "b"), 9, draft);
  await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  const { currentChoice } = await import("@/photos/picker-lock");
  const found = await app.recoverPhoto("u2", currentChoice());
  expect(found?.purpose).toEqual(purpose("u2", "b"));
  expect(found?.draft).toMatchObject({ text: draft.text });
  expect(uris(found?.draft?.photos)).toEqual(uris(draft.photos));
  expect(found?.photos).toEqual([]);
}
/** Only the next `count` times. */
function failsToRead(name: string, count: number) {
  phone.fails = (what, asked) =>
    what === "read" && asked === name && count-- > 0;
}

beforeEach(() => {
  resetPhone();
  vi.useFakeTimers({ toFake: ["Date", "performance"] });
  loading.mockReset().mockResolvedValue({ width: 4, height: 3 });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([takenKey, "chat-taken.json"])(
  "while the consumed IDs in %s can't be read",
  (place) => {
    const blocked = () => {
      if (place.endsWith(".json"))
        phone.files.set(`file:///cache/${place}`, { text: "[]", modifiedAt: 0 });
      phone.fails = (what, name) => what === "read" && name === place;
    };

    test("the chosen photos survive a second kill, and nothing is shown", async () => {
      const { kept, chosen } = await interruptGallery();
      const second = await restart();
      blocked();
      expect(await find(second)).toBe(null);
      // With the record of the account and choice they belong to.
      expect(JSON.parse(phone.secure.get(recordKey)!)).toMatchObject({
        userId: "u1",
        draft: "a",
        chosen: chosen.map((uri) => ({ uri })),
      });
      // Killed again, twice, and still blocked the first time.
      expect(await find(await restart())).toBe(null);
      const last = await restart();
      phone.fails = undefined;
      const found = await last.recoverPhoto("u1");
      expect(uris(found?.photos)).toEqual(chosen);
      expect(uris(found?.draft?.photos)).toEqual(kept);
      expect(found?.draft?.text).toBe("caption");
      expect(await find(await restart())).toBe(null);
      expect(phone.secure.size).toBe(0);
    });

    test("also if the member opens the gallery first", async () => {
      const { chosen } = await interruptGallery();
      const second = await restart();
      blocked();
      await second.pickPhotos(purpose("u1", "b"), 9, { text: "B", photos: [] });
      expect(phone.gallery).not.toHaveBeenCalled();
      // Android forgets it along with the app that didn't ask.
      phone.pending = null;
      const last = await restart();
      phone.fails = undefined;
      const found = await last.recoverPhoto("u1");
      expect(found?.draft?.text).toBe("caption");
      expect(uris(found?.photos)).toEqual(chosen);
    });

    test("another member gets nothing, neither then nor later", async () => {
      await interruptGallery();
      const second = await restart();
      blocked();
      expect(await find(second, "u2")).toBe(null);
      expect(phone.secure.get(recordKey)).not.toContain("n1");
      expect(phone.pending).toBe(null);
      // Nor can they open the gallery over what's still unclear.
      const theirs = { text: "theirs", photos: [photo("theirs")] };
      await second.pickPhotos(purpose("u2", "b"), 9, theirs);
      expect(phone.gallery).not.toHaveBeenCalled();
      phone.fails = undefined;
      expect(await find(second, "u2")).toBe(null);
      // Not even as part of a choice of their own in the same launch.
      await expectOnlyTheirs(second, theirs);
      expect(await find(await restart(), "u1")).toBe(null);
    });
  },
);

describe("while it can't be read whose choice was interrupted", () => {
  const always = () => failsToRead(recordKey, Infinity);

  // The exact moment matters: a later read of the same recovery may work.
  test.each([1, 2, 3, 4])(
    "%i failed reads don't give Ana's photos to Ben's next choice",
    async (count) => {
      await interruptGallery();
      const second = await restart();
      failsToRead(recordKey, count);
      const theirs = { text: "theirs", photos: [photo("theirs")] };
      // Whatever Ben tries first, over and over.
      for (let i = 0; i < 4; i++)
        expect(await find(second, "u2")).toBe(null);
      await expectOnlyTheirs(second, theirs);
      expect(phone.pending).toBe(null);
    },
  );

  test("nothing opens, and nothing is lost", async () => {
    const { chosen } = await interruptGallery();
    const record = phone.secure.get(recordKey);
    const second = await restart();
    always();
    expect(await find(second)).toBe(null);
    for (const userId of ["u1", "u2"]) {
      const draft = { text: "B", photos: [] };
      expect(await second.pickPhotos(purpose(userId, "b"), 9, draft)).toEqual([]);
      expect(await second.takePhoto(purpose(userId, "b"), draft)).toBe(undefined);
      expect(await second.pickPhoto({ kind: "avatar", userId })).toBe(undefined);
    }
    expect(phone.gallery).not.toHaveBeenCalled();
    expect(phone.camera).not.toHaveBeenCalled();
    expect(phone.secure.get(recordKey)).toBe(record);
    // Still with Android, as it can't be told whose they are.
    expect(uris(phone.pending?.assets)).toEqual(chosen);
    phone.fails = undefined;
    const found = await find(second);
    expect(found?.draft?.text).toBe("caption");
    expect(uris(found?.photos)).toEqual(chosen);
  });

  test("a single failed read doesn't bring back the caption alone", async () => {
    const { kept, chosen } = await interruptGallery();
    const second = await restart();
    failsToRead(recordKey, 1);
    expect(await find(second)).toBe(null);
    const found = await find(second);
    expect(found?.draft?.text).toBe("caption");
    expect(uris(found?.draft?.photos)).toEqual(kept);
    expect(uris(found?.photos)).toEqual(chosen);
  });

  test("nor does opening the gallery at that moment leave them for that choice", async () => {
    const { chosen } = await interruptGallery();
    const second = await restart();
    failsToRead(recordKey, 1);
    await second.pickPhotos(purpose("u1", "b"), 9, { text: "B", photos: [] });
    expect(phone.gallery).not.toHaveBeenCalled();
    const found = await find(second);
    expect(found?.purpose).toEqual(purpose());
    expect(uris(found?.photos)).toEqual(chosen);
  });
});

test("photos with no record of whose they are aren't given to anyone", async () => {
  const app = await restart();
  phone.pending = { assets: [photo("stray")] };
  await expectOnlyTheirs(app, { text: "theirs", photos: [] });
  expect(phone.pending).toBe(null);
});

describe("when the secure store can't take the chosen photos", () => {
  const isList = (name: string) => name.startsWith("chat-recovered");
  const fallback = "file:///cache/chat-handed-over.json";
  /** Nor can the recovered list, so nothing else has them. */
  const failsToWrite =
    (...names: string[]): NonNullable<typeof phone.fails> =>
    (what, name) =>
      what === "write" && (names.includes(name) || isList(name));

  test.each([undefined, takenKey, "chat-taken.json"])(
    "a second restart still has them (consumed IDs unreadable: %s)",
    async (unread) => {
      const { kept, chosen } = await interruptGallery();
      if (unread?.endsWith(".json"))
        phone.files.set(`file:///cache/${unread}`, { text: "[]", modifiedAt: 0 });
      const second = await restart();
      const writes = failsToWrite(recordKey);
      phone.fails = (what, name) =>
        writes(what, name) || (what === "read" && name === unread);
      const early = await find(second);
      if (unread) expect(early).toBe(null);
      // Bound to who chose them, and for what.
      const { choice } = JSON.parse(phone.secure.get(recordKey)!);
      expect(JSON.parse(phone.files.get(fallback)!.text)).toMatchObject({
        choice,
        userId: "u1",
      });
      const third = await restart();
      if (unread) expect(await find(third)).toBe(null);
      const last = await restart();
      phone.fails = undefined;
      const found = await last.recoverPhoto("u1");
      expect(found?.draft?.text).toBe("caption");
      expect(uris(found?.draft?.photos)).toEqual(kept);
      expect(uris(found?.photos)).toEqual(chosen);
      // Nothing of it stays, or comes back.
      expect(phone.files.has(fallback)).toBe(false);
      expect(phone.secure.size).toBe(0);
      expect(await find(await restart())).toBe(null);
    },
  );

  test("the caption isn't recovered alone while that file can't be read", async () => {
    const { chosen } = await interruptGallery();
    phone.fails = failsToWrite(recordKey);
    await find(await restart());
    const third = await restart();
    failsToRead("chat-handed-over.json", Infinity);
    expect(await find(third)).toBe(null);
    expect(phone.secure.has(recordKey)).toBe(true);
    phone.fails = undefined;
    expect(uris((await find(third))?.photos)).toEqual(chosen);
  });

  test("that file is no good for another member or another choice", async () => {
    await interruptGallery();
    phone.fails = failsToWrite(recordKey);
    await find(await restart());
    const { text } = phone.files.get(fallback)!;
    phone.fails = undefined;
    for (const change of [{ userId: "u2" }, { choice: "another" }]) {
      const saved = { ...JSON.parse(phone.secure.get(recordKey)!), ...change };
      const record = phone.secure.get(recordKey)!;
      phone.secure.set(recordKey, JSON.stringify(saved));
      phone.files.set(fallback, { text, modifiedAt: 0 });
      const found = await find(await restart(), saved.userId);
      expect(found?.photos ?? []).toEqual([]);
      phone.files.delete("file:///cache/chat-recovered.json");
      phone.secure.set(recordKey, record);
    }
  });

  test("and nothing else can be written, it all waits until something can", async () => {
    const { kept, chosen } = await interruptGallery();
    const second = await restart();
    phone.fails = (what) => what === "write";
    for (let i = 0; i < 3; i++) expect(await find(second)).toBe(null);
    await second.pickPhotos(purpose("u1", "b"), 9, { text: "B", photos: [] });
    expect(phone.gallery).not.toHaveBeenCalled();
    expect(phone.secure.has(recordKey)).toBe(true);
    phone.fails = undefined;
    const found = await find(second);
    expect(found?.draft?.text).toBe("caption");
    expect(uris(found?.draft?.photos)).toEqual(kept);
    expect(uris(found?.photos)).toEqual(chosen);
  });

  test("and the app is closed before anything can: the message is still there", async () => {
    const { kept } = await interruptGallery();
    phone.fails = (what) => what === "write";
    await find(await restart());
    const last = await restart();
    phone.fails = undefined;
    const found = await find(last);
    expect(found?.draft?.text).toBe("caption");
    expect(uris(found?.draft?.photos)).toEqual(kept);
    // Nowhere to keep them, and Android hands them over once.
    expect(found?.photos).toEqual([]);
  });
});

test("a consumed draft doesn't come back with photos that are still handed over", async () => {
  await interruptGallery();
  const second = await restart();
  const found = await find(second);
  // Its record and list stay, and only one place takes the ID.
  phone.fails = (what, name) => what !== "read" && name !== takenKey;
  await second.takeRecovered(found!.id).catch(() => {});
  phone.pending = { assets: [photo("late")] };
  const third = await restart();
  phone.fails = (what, name) => what === "read" && name === takenKey;
  expect(await find(third)).toBe(null);
  const last = await restart();
  phone.fails = undefined;
  expect(await find(last)).toBe(null);
  expect(phone.secure.size).toBe(0);
});

test("signing out also drops what Android would still hand over", async () => {
  await interruptGallery();
  const second = await restart();
  await second.forgetPicker();
  expect(phone.pending).toBe(null);
  expect(phone.secure.size).toBe(0);
});

describe("a camera photo that can't be loaded", () => {
  const pass = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);
  /** Another member's photo is there, and one is taken. */
  async function interruptCamera(name = "taken") {
    const app = await restart();
    photo("someone else's");
    void app.takePhoto(purpose(), { text: "caption", photos: [photo("kept")] });
    await vi.waitFor(() => expect(phone.camera).toHaveBeenCalledTimes(1));
    return photo(name).uri;
  }
  const expectWhole = (found: Awaited<ReturnType<typeof find>>, uri: string) => {
    expect(uris(found?.photos)).toEqual([uri]);
    expect(found?.draft?.text).toBe("caption");
    expect(found?.draft?.photos).toHaveLength(1);
    expect(found?.retake).toBe(undefined);
  };

  test("for a moment is recovered in the same launch", async () => {
    const uri = await interruptCamera();
    const app = await restart();
    loading.mockRejectedValue(new Error("out of memory"));
    expect(await find(app)).toBe(null);
    expect(phone.files.has("file:///cache/chat-draft.json")).toBe(true);
    expect(phone.files.has("file:///cache/camera-before.json")).toBe(true);
    loading.mockResolvedValue({ width: 4, height: 3 });
    pass(5);
    expectWhole(await find(app), uri);
  });

  test("or only after further restarts", async () => {
    const uri = await interruptCamera();
    loading.mockRejectedValue(new Error("out of memory"));
    for (let i = 0; i < 3; i++) expect(await find(await restart())).toBe(null);
    loading.mockResolvedValue({ width: 4, height: 3 });
    expectWhole(await find(await restart()), uri);
    expect(phone.secure.size).toBe(0);
  });

  test("isn't tried more often because the member taps or returns", async () => {
    const uri = await interruptCamera();
    const app = await restart();
    loading.mockRejectedValue(new Error("out of memory"));
    for (let i = 0; i < 10; i++) {
      expect(await find(app)).toBe(null);
      await app.pickPhotos(purpose("u1", "b"), 9, { text: "B", photos: [] });
    }
    expect(loading).toHaveBeenCalledTimes(1);
    expect(phone.gallery).not.toHaveBeenCalled();
    pass(5);
    loading.mockResolvedValue({ width: 4, height: 3 });
    expectWhole(await find(app), uri);
  });

  test("is asked for again after 6 tries, with longer and longer pauses", async () => {
    await interruptCamera();
    const app = await restart();
    loading.mockRejectedValue(new Error("damaged"));
    const pauses = [5, 10, 20, 40, 60];
    for (const [i, seconds] of pauses.entries()) {
      expect(await find(app)).toBe(null);
      expect(loading).toHaveBeenCalledTimes(i + 1);
      pass(seconds / 2);
      expect(await find(app)).toBe(null);
      expect(loading).toHaveBeenCalledTimes(i + 1);
      pass(seconds / 2);
    }
    const found = await find(app);
    expect(found).toMatchObject({
      photos: [],
      draft: { text: "caption" },
      retake: true,
    });
    expect(loading).toHaveBeenCalledTimes(6);
  });

  test("is asked for at once if it isn't an image", async () => {
    await interruptCamera("broken");
    loading.mockRejectedValue(new Error("damaged"));
    const found = await find(await restart());
    expect(found).toMatchObject({ photos: [], retake: true });
    expect(found?.draft?.text).toBe("caption");
  });

  test("isn't missed if the file is gone: only the draft comes back", async () => {
    phone.files.delete(await interruptCamera());
    const found = await find(await restart());
    expect(found?.draft?.text).toBe("caption");
    expect(found?.photos).toEqual([]);
    expect(loading).not.toHaveBeenCalled();
  });

  test("still doesn't show another member's, listed from before", async () => {
    await interruptCamera();
    loading.mockRejectedValue(new Error("out of memory"));
    const app = await restart();
    await find(app);
    expect(loading.mock.calls.flat().join()).not.toContain("someone else");
  });
});
