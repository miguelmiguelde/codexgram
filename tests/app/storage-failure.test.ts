import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Photo, PickerPurpose } from "@/photos/picker";
import { phone, photo, resetPhone } from "./phone";

/** The real picker on a phone that can't always write or delete. */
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
const purpose = (draft: string): PickerPurpose => ({
  kind: "chat",
  to: "bob",
  userId: "u1",
  draft,
});
const uris = (photos: Photo[] = []) => photos.map(({ uri }) => uri);

type App = typeof import("@/photos/picker");
/** Another process. Only the store and the files are left. */
async function restart(): Promise<App> {
  vi.resetModules();
  phone.gallery.mockClear();
  phone.camera.mockClear();
  return await import("@/photos/picker");
}
/** Android closes the app after 3 photos were added to one, as message A. */
async function interruptA() {
  const app = await restart();
  const kept = photo("a");
  void app.pickPhotos(purpose("a"), 9, { text: "A", photos: [kept] });
  await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  const chosen = [photo("a1"), photo("a2"), photo("a3")];
  phone.pending = { assets: chosen };
  return uris([kept, ...chosen]);
}
/** All that's recovered, as `caption: number of photos`, and taken. */
async function recoverAll(app: App) {
  const known = new Set<string>();
  const all: { text?: string; photos: string[] }[] = [];
  for (;;) {
    const one = await app.recoverPhoto("u1", null, known);
    if (!one) return all;
    all.push({
      text: one.draft?.text,
      photos: uris([...(one.draft?.photos ?? []), ...one.photos]),
    });
    await app.takeRecovered(one.id).catch(() => {});
  }
}
const isList = (name: string) => name.startsWith("chat-recovered");

beforeEach(() => {
  resetPhone();
  alert.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

describe("a draft that can't be moved to the recovered ones", () => {
  test.each(["write", "read"] as const)(
    "stays where it was, with its photos, when they fail to %s",
    async (step) => {
      const a = await interruptA();
      const second = await restart();
      phone.files.set("file:///cache/chat-recovered.json", {
        text: "[]",
        modifiedAt: 0,
      });
      phone.fails = (what, name) => what === step && isList(name);
      await second.recoverPhoto("u1", null, new Set());
      expect(phone.secure.has(recordKey)).toBe(true);
      // Closed again before any screen had it. Android has forgotten it by now.
      const third = await restart();
      phone.pending = null;
      phone.fails = undefined;
      expect(await recoverAll(third)).toEqual([{ text: "A", photos: a }]);
      expect(await recoverAll(await restart())).toEqual([]);
    },
  );

  test("reaches the chat all the same, and doesn't come back after that", async () => {
    const a = await interruptA();
    const second = await restart();
    phone.fails = (what, name) => what === "write" && isList(name);
    expect(await recoverAll(second)).toEqual([{ text: "A", photos: a }]);
    phone.fails = undefined;
    expect(await recoverAll(await restart())).toEqual([]);
    expect(phone.secure.size).toBe(0);
  });

  test("isn't replaced by the next one: the gallery doesn't open", async () => {
    const a = await interruptA();
    const second = await restart();
    phone.fails = (what, name) => what === "write" && isList(name);
    const next = { text: "B", photos: [photo("b")] };
    expect(await second.pickPhotos(purpose("b"), 9, next)).toEqual([]);
    expect(phone.gallery).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    const third = await restart();
    phone.pending = null;
    phone.fails = undefined;
    expect(await recoverAll(third)).toEqual([{ text: "A", photos: a }]);
  });

  test("isn't replaced after a failed recovery either", async () => {
    const a = await interruptA();
    const second = await restart();
    phone.fails = (what, name) => what === "write" && isList(name);
    await second.recoverPhoto("u1", null, new Set());
    await second.takePhoto(purpose("b"), { text: "B", photos: [] });
    expect(phone.camera).not.toHaveBeenCalled();
    // Once there's room again, both are safe.
    phone.fails = undefined;
    phone.pending = null;
    void second.pickPhotos(purpose("b"), 9, { text: "B", photos: [] });
    await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
    expect(await recoverAll(await restart())).toEqual([
      { text: "B", photos: [] },
      { text: "A", photos: a },
    ]);
  });
});

describe("a draft that can't be read just then", () => {
  const cantRead = (file: string) => {
    phone.fails = (what, name) => what === "read" && name === file;
  };

  test("isn't recovered in part, and is whole after another restart", async () => {
    const a = await interruptA();
    const record = phone.secure.get(recordKey)!;
    const second = await restart();
    cantRead("chat-draft.json");
    for (let i = 0; i < 2; i++)
      expect(await second.recoverPhoto("u1", null, new Set())).toBe(null);
    expect(JSON.parse(phone.secure.get(recordKey)!)).toMatchObject(
      JSON.parse(record),
    );
    expect(phone.files.has("file:///cache/chat-draft.json")).toBe(true);
    // Nothing opens over it.
    const next = { text: "B", photos: [] };
    expect(await second.pickPhotos(purpose("b"), 9, next)).toEqual([]);
    expect(phone.gallery).not.toHaveBeenCalled();
    // Android has forgotten the photos by now.
    phone.pending = null;
    const third = await restart();
    phone.fails = undefined;
    expect(await recoverAll(third)).toEqual([{ text: "A", photos: a }]);
    expect(await recoverAll(await restart())).toEqual([]);
    expect(phone.secure.size).toBe(0);
  });

  test("is whole when it's tried again without a restart", async () => {
    const a = await interruptA();
    const second = await restart();
    cantRead("chat-draft.json");
    expect(await second.recoverPhoto("u1", null, new Set())).toBe(null);
    phone.fails = undefined;
    expect(await recoverAll(second)).toEqual([{ text: "A", photos: a }]);
  });

  test("nor is a photo from the camera given up for that", async () => {
    const app = await restart();
    photo("someone else's");
    void app.takePhoto(purpose("a"), { text: "A", photos: [] });
    await vi.waitFor(() => expect(phone.camera).toHaveBeenCalledTimes(1));
    const taken = photo("taken");
    const second = await restart();
    cantRead("camera-before.json");
    expect(await second.recoverPhoto("u1", null, new Set())).toBe(null);
    const third = await restart();
    phone.fails = undefined;
    const found = await third.recoverPhoto("u1");
    expect(uris(found?.photos)).toEqual([taken.uri]);
    expect(found?.retake).toBe(undefined);
  });

  test.each([
    ["missing", undefined],
    ["damaged", "{"],
  ])("isn't waited for if it's %s for good", async (_, text) => {
    const a = await interruptA();
    const second = await restart();
    if (text) phone.files.set("file:///cache/chat-draft.json", { text, modifiedAt: 0 });
    else phone.files.delete("file:///cache/chat-draft.json");
    expect(await recoverAll(second)).toEqual([
      { text: undefined, photos: a.slice(1) },
    ]);
  });
});

test("the gallery doesn't open over a message that can't be kept", async () => {
  for (const place of ["chat-draft.json", recordKey]) {
    const app = await restart();
    phone.fails = (what, name) => what === "write" && name === place;
    expect(
      await app.pickPhotos(purpose("a"), 9, { text: "A", photos: [] }),
    ).toEqual([]);
    expect(phone.gallery).not.toHaveBeenCalled();
    // With nothing to lose, it's only a photo.
    phone.gallery.mockResolvedValueOnce({ assets: [photo("a")] });
    expect(
      await app.pickPhotos(purpose("a"), 9, { text: "", photos: [] }),
    ).toHaveLength(1);
  }
});

test("a list that's cut short while it's written doesn't take the others along", async () => {
  const a = await interruptA();
  const second = await restart();
  void second.pickPhotos(purpose("b"), 9, { text: "B", photos: [] });
  await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  // A is in the list. B is added when the phone fails halfway.
  phone.pending = null;
  const third = await restart();
  phone.fails = (what, name) => what === "write" && isList(name);
  await third.recoverPhoto("u1", null, new Set());
  const fourth = await restart();
  phone.fails = undefined;
  expect(await recoverAll(fourth)).toEqual([
    { text: "B", photos: [] },
    { text: "A", photos: a },
  ]);
});

describe("one that a chat has doesn't come back after a restart", () => {
  test.each<[string, NonNullable<typeof phone.fails>]>([
    ["the list can't be written", (what, name) => what === "write" && isList(name)],
    ["the list can't be deleted", (what, name) => what === "delete" && isList(name)],
    [
      "the list can be neither written nor deleted",
      (what, name) => what !== "read" && isList(name),
    ],
    [
      "no file can be changed",
      (what, name) => what !== "read" && name.endsWith(".json"),
    ],
    [
      "its first record can't be deleted",
      (what, name) => what === "delete" && name === recordKey,
    ],
    [
      "the secure store can't be changed",
      (what, name) => what !== "read" && !name.endsWith(".json"),
    ],
  ])("although %s", async (_, fails) => {
    // Whether that begins before it's stored, or only once it is.
    for (const isStored of [false, true]) {
      resetPhone();
      const a = await interruptA();
      const second = await restart();
      if (!isStored) phone.fails = fails;
      const found = await second.recoverPhoto("u1", null, new Set());
      expect(uris([...found!.draft!.photos, ...found!.photos])).toEqual(a);
      phone.fails = fails;
      await second.takeRecovered(found!.id).catch(() => {});
      phone.pending = null;
      // Neither while it still fails, nor after.
      expect(await recoverAll(await restart())).toEqual([]);
      phone.fails = undefined;
      expect(await recoverAll(await restart())).toEqual([]);
      // What stood in for the deletion is gone too.
      expect(phone.secure.size).toBe(0);
      expect([...phone.files.keys()].filter((uri) => uri.endsWith(".json"))).toEqual(
        [],
      );
    }
  });

  /** Where the ID ended up, as the other place couldn't be written. */
  describe.each([
    ["the secure store", "photo-picker-taken"],
    ["a file", "chat-taken.json"],
  ])("while its ID, noted only in %s, can't be read", (_, place) => {
    test.each(["taken", "dropped by signing out"])(
      "after it was %s",
      async (how) => {
        await interruptA();
        const second = await restart();
        const found = await second.recoverPhoto("u1", null, new Set());
        // Nothing can be cleaned up, and only one place still works.
        phone.fails = (what, name) =>
          what !== "read" && name !== place && name !== "cleanup-pending";
        if (how === "taken")
          await second.takeRecovered(found!.id).catch(() => {});
        else await second.forgetPicker().catch(() => {});
        const fails = phone.fails;
        phone.pending = null;

        const third = await restart();
        phone.fails = (what, name) =>
          fails(what, name) || (what === "read" && name === place);
        for (let i = 0; i < 2; i++)
          expect(await third.recoverPhoto("u1", null, new Set())).toBe(null);
        // The rest works again before that does.
        phone.fails = (what, name) => what === "read" && name === place;
        expect(await third.recoverPhoto("u1", null, new Set())).toBe(null);
        // As soon as it can be read, it's clear that nothing is left.
        phone.fails = undefined;
        expect(await recoverAll(third)).toEqual([]);
        expect(await recoverAll(await restart())).toEqual([]);
        expect(phone.secure.size).toBe(0);
        expect(
          [...phone.files.keys()].filter((uri) => uri.endsWith(".json")),
        ).toEqual([]);
      },
    );

    test("although another one ends in the meantime", async () => {
      await interruptA();
      const second = await restart();
      const found = await second.recoverPhoto("u1", null, new Set());
      phone.fails = (what, name) => what !== "read" && name !== place;
      await second.takeRecovered(found!.id).catch(() => {});
      phone.pending = null;
      const third = await restart();
      // Its own record is gone, so the gallery opens. The list is still there.
      phone.fails = (what, name) => what === "read" && name === place;
      phone.gallery.mockResolvedValueOnce({ assets: [photo("b")] });
      phone.secure.delete(recordKey);
      const draft = { text: "B", photos: [] };
      expect(await third.pickPhotos(purpose("b"), 9, draft)).toHaveLength(1);
      phone.fails = undefined;
      expect(await recoverAll(await restart())).toEqual([]);
    });
  });

  test("one that wasn't taken comes back once the IDs can be read", async () => {
    const a = await interruptA();
    const second = await restart();
    phone.fails = (what, name) =>
      what === "read" && name === "photo-picker-taken";
    expect(await second.recoverPhoto("u1", null, new Set())).toBe(null);
    phone.fails = undefined;
    expect(await recoverAll(second)).toEqual([{ text: "A", photos: a }]);
  });

  test("nor does one whose gallery closed normally", async () => {
    const app = await restart();
    phone.fails = (what, name) => what === "delete" && name === recordKey;
    phone.gallery.mockResolvedValueOnce({ assets: [photo("a")] });
    const draft = { text: "A", photos: [] };
    expect(await app.pickPhotos(purpose("a"), 9, draft)).toHaveLength(1);
    phone.fails = undefined;
    expect(await recoverAll(await restart())).toEqual([]);
    expect(phone.secure.size).toBe(0);
  });

  test("nor does one that was dropped by signing out", async () => {
    await interruptA();
    const second = await restart();
    await second.recoverPhoto("u1", null, new Set());
    phone.fails = (what, name) => what !== "read" && isList(name);
    // Reported, so the cleanup is tried again.
    await expect(second.forgetPicker()).rejects.toThrow();
    phone.fails = undefined;
    expect(await recoverAll(await restart())).toEqual([]);
  });

  test("while another that wasn't taken does", async () => {
    const a = await interruptA();
    const second = await restart();
    phone.pending = { assets: [] };
    void second.pickPhotos(purpose("b"), 9, { text: "B", photos: [] });
    await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
    const third = await restart();
    const b = await third.recoverPhoto("u1", null, new Set());
    expect(b?.draft?.text).toBe("B");
    phone.fails = (what, name) => what !== "read" && isList(name);
    await third.takeRecovered(b!.id).catch(() => {});
    phone.fails = undefined;
    // The gallery's photos went to A when it was set aside.
    const [left, ...others] = await recoverAll(await restart());
    expect(left.text).toBe("A");
    expect(left.photos).toEqual(expect.arrayContaining([a[0]]));
    expect(others).toEqual([]);
  });
});
