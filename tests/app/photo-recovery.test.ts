import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  forgetPicker,
  pickPhoto,
  pickPhotos,
  recoverPhoto,
  takePhoto,
  type Photo,
  type PickerPurpose,
} from "@/photos/picker";

/** What outlives the app: its secure store and its files. */
const secure = new Map<string, string>();
const files = new Map<string, { text: string; modifiedAt: number }>();
/** What Android kept of the interrupted choice. */
let pending: { assets: Photo[] } | null = null;
let os = "android";
/** Holds back what the secure store answers. */
let reading: Promise<void> | undefined;
const gallery = vi.fn();
const camera = vi.fn();

vi.mock("expo-secure-store", () => ({
  setItemAsync: async (key: string, value: string) =>
    void secure.set(key, value),
  getItemAsync: async (key: string) => {
    const value = secure.get(key) ?? null;
    await reading;
    return value;
  },
  deleteItemAsync: async (key: string) => void secure.delete(key),
}));
vi.mock("expo-file-system", () => {
  class File {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.get(this.uri)!.text.length;
    }
    get lastModified() {
      return files.get(this.uri)!.modifiedAt;
    }
    async write(text: string) {
      files.set(this.uri, { text, modifiedAt: Date.now() });
    }
    async text() {
      if (!this.exists) throw new Error("No such file");
      return files.get(this.uri)!.text;
    }
    delete() {
      if (!files.delete(this.uri)) throw new Error("No such file");
    }
  }
  class Directory {
    exists = true;
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    list() {
      return [...files.keys()]
        .filter((uri) => uri.startsWith(this.uri))
        .map((uri) => new File(uri));
    }
  }
  return { File, Directory, Paths: { cache: "file:///cache" } };
});
vi.mock("expo-image", () => ({
  Image: { loadAsync: async () => ({ width: 4, height: 3 }) },
}));
vi.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: () => gallery(),
  launchCameraAsync: () => camera(),
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  getPendingResultAsync: async () => pending,
}));
// Dialogs waiting for their turn have their own tests. See alert.test.ts.
vi.mock("@/alert", () => ({ Alert: { alert: () => {} }, forgetAlerts() {} }));
vi.mock("react-native", () => ({
  Alert: { alert: vi.fn() },
  Linking: {},
  Platform: {
    get OS() {
      return os;
    },
  },
}));

/** A photo the picker copied into the app's cache. */
const photo = (name: string): Photo => {
  const uri = `file:///cache/ImagePicker/${name}.jpg`;
  files.set(uri, { text: name, modifiedAt: Date.now() });
  return { uri, width: 3, height: 2 } as Photo;
};
const purpose: PickerPurpose = {
  kind: "chat",
  to: "bob",
  userId: "u1",
  draft: "d1",
};
const never = () => new Promise<never>(() => {});
/** Opens the gallery or camera, where Android then closes the app. */
async function interrupt(open: () => Promise<unknown>) {
  void open();
  await vi.waitFor(() =>
    expect(gallery.mock.calls.length + camera.mock.calls.length).toBe(1),
  );
}
const uris = (photos?: Photo[]) => photos?.map(({ uri }) => uri);
const draftLeft = () => files.has("file:///cache/chat-draft.json");

beforeEach(() => {
  secure.clear();
  files.clear();
  pending = null;
  reading = undefined;
  os = "android";
  gallery.mockReset().mockImplementation(never);
  camera.mockReset().mockImplementation(never);
});
afterEach(() => void vi.restoreAllMocks());

describe("a message Android interrupted by closing the app", () => {
  test("gets back its text and earlier photos along with the new ones", async () => {
    const before = [photo("a"), photo("b")];
    await interrupt(() =>
      pickPhotos(purpose, 8, { text: "trip", photos: before }),
    );
    pending = { assets: [photo("c")] };
    const found = await recoverPhoto("u1");
    expect(found?.purpose).toEqual(purpose);
    expect(found?.draft?.text).toBe("trip");
    expect(uris(found?.draft?.photos)).toEqual(uris(before));
    expect(uris(found?.photos)).toEqual(uris(pending.assets));
    // Only once, and nothing of it stays behind.
    expect(await recoverPhoto("u1")).toBe(null);
    expect(draftLeft()).toBe(false);
  });

  test("gets them back when nothing was chosen in the end", async () => {
    await interrupt(() =>
      pickPhotos(purpose, 9, { text: "", photos: [photo("a")] }),
    );
    const found = await recoverPhoto("u1");
    expect(found?.photos).toEqual([]);
    expect(found?.draft?.photos).toHaveLength(1);
  });

  test("gets them back after taking a photo, which isn't one of the old ones", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1000);
    const before = [photo("a")];
    now.mockReturnValue(2000);
    await interrupt(() => takePhoto(purpose, { text: "hi", photos: before }));
    now.mockReturnValue(3000);
    const taken = photo("taken");
    const found = await recoverPhoto("u1");
    expect(uris(found?.photos)).toEqual([taken.uri]);
    expect(uris(found?.draft?.photos)).toEqual(uris(before));
    expect(found?.draft?.text).toBe("hi");
  });

  test("leaves out a photo whose file is gone", async () => {
    const before = [photo("a"), photo("b")];
    await interrupt(() => pickPhotos(purpose, 8, { text: "", photos: before }));
    files.delete(before[0].uri);
    const found = await recoverPhoto("u1");
    expect(uris(found?.draft?.photos)).toEqual([before[1].uri]);
  });

  test("with nothing in it, and nothing chosen, there's nothing to recover", async () => {
    await interrupt(() => pickPhotos(purpose, 10, { text: "", photos: [] }));
    expect(await recoverPhoto("u1")).toBe(null);
  });

  test("isn't given to the next member, or kept for them", async () => {
    const draft = { text: "secret", photos: [photo("a")] };
    await interrupt(() => pickPhotos(purpose, 9, draft));
    expect(await recoverPhoto("u2")).toBe(null);
    expect(draftLeft()).toBe(false);
    void pickPhotos(purpose, 9, draft);
    await vi.waitFor(() => expect(gallery).toHaveBeenCalledTimes(2));
    expect(draftLeft()).toBe(true);
    // As signing out does.
    await forgetPicker();
    expect(draftLeft()).toBe(false);
    expect(secure.size).toBe(0);
  });

  test("survives a second tap while the gallery is open", async () => {
    const before = [photo("a")];
    await interrupt(() =>
      pickPhotos(purpose, 9, { text: "trip", photos: before }),
    );
    // What Expo answers when one is open already.
    for (const launch of [gallery, camera])
      launch.mockResolvedValue({ canceled: true, assets: null });
    const again: PickerPurpose = { ...purpose, draft: "d2" };
    expect(await pickPhotos(again, 9, { text: "", photos: [] })).toEqual([]);
    expect(await takePhoto(again, { text: "", photos: [] })).toBe(undefined);
    expect(gallery.mock.calls.length + camera.mock.calls.length).toBe(1);
    pending = { assets: [photo("c")] };
    const found = await recoverPhoto("u1");
    expect(found?.purpose).toEqual(purpose);
    expect(found?.draft?.text).toBe("trip");
    expect(uris(found?.draft?.photos)).toEqual(uris(before));
    expect(uris(found?.photos)).toEqual(uris(pending.assets));
  });

  test("one that ends late doesn't clear what the next one keeps", async () => {
    let end!: (result: object) => void;
    gallery.mockReturnValueOnce(new Promise((yes) => (end = yes)));
    const first = pickPhotos(purpose, 9, { text: "old", photos: [] });
    await vi.waitFor(() => expect(gallery).toHaveBeenCalledTimes(1));
    await recoverPhoto("u1");
    const next: PickerPurpose = { ...purpose, draft: "d2" };
    void pickPhotos(next, 9, { text: "new", photos: [] });
    await vi.waitFor(() => expect(gallery).toHaveBeenCalledTimes(2));
    end({ assets: [] });
    await first;
    expect((await recoverPhoto("u1"))?.draft?.text).toBe("new");
  });

  test("a damaged or older draft doesn't get in the way of the photos", async () => {
    for (const text of [
      "{",
      JSON.stringify({ draft: "d0", text: "old", photos: [] }),
    ]) {
      gallery.mockClear();
      await interrupt(() => pickPhotos(purpose, 10, { text: "x", photos: [] }));
      files.set("file:///cache/chat-draft.json", { text, modifiedAt: 0 });
      pending = { assets: [photo("c")] };
      const found = await recoverPhoto("u1");
      expect(found?.photos).toHaveLength(1);
      expect(found?.draft).toBe(undefined);
    }
  });
});

test("an ordinary choice leaves nothing behind", async () => {
  const chosen = photo("c");
  gallery.mockImplementation(async () => {
    expect(draftLeft()).toBe(true);
    return { assets: [chosen] };
  });
  const draft = { text: "trip", photos: [photo("a")] };
  expect(await pickPhotos(purpose, 9, draft)).toEqual([chosen]);
  expect(draftLeft()).toBe(false);
  expect(await recoverPhoto("u1")).toBe(null);
});

test("the gallery opens again after each choice, even a failed one", async () => {
  const chosen = photo("c");
  gallery.mockRejectedValueOnce(new Error("no gallery"));
  expect(await pickPhotos(purpose, 9)).toEqual([]);
  gallery.mockResolvedValue({ assets: [chosen] });
  for (let i = 0; i < 2; i++)
    expect(await pickPhotos(purpose, 9)).toEqual([chosen]);
});

test("an iPhone never writes the message to a file", async () => {
  os = "ios";
  await interrupt(() => pickPhotos(purpose, 9, { text: "trip", photos: [] }));
  expect(draftLeft()).toBe(false);
});

describe.each(["gallery", "camera"] as const)(
  "a recovery that runs after the %s was opened for another message",
  (kind) => {
    const next = {
      kind: "chat",
      to: "cat",
      userId: "u1",
      draft: "d2",
    } as const;
    const launch = kind === "gallery" ? gallery : camera;
    type Picker = typeof import("@/photos/picker");
    /** Android closes the app. Only its store and files are left. */
    async function restart() {
      vi.resetModules();
      const picker: Picker = await import("@/photos/picker");
      const lock = await import("@/photos/picker-lock");
      gallery.mockClear();
      camera.mockClear();
      return { ...picker, ...lock };
    }
    /** Opens it for message B, and returns how to end that choice. */
    async function openNext(
      { pickPhotos, takePhoto }: Pick<Picker, "pickPhotos" | "takePhoto">,
      by: PickerPurpose = next,
    ) {
      let end!: (result: object) => void;
      launch.mockReturnValueOnce(new Promise((yes) => (end = yes)));
      const draft = { text: "B", photos: [photo("b")] };
      const chosen =
        kind === "gallery"
          ? pickPhotos(by, 9, draft)
          : takePhoto(by, draft).then((taken) => taken && [taken]);
      return { end, chosen };
    }
    const opened = () =>
      vi.waitFor(() => expect(launch).toHaveBeenCalledTimes(1));
    /** Message A, interrupted with a photo chosen. */
    async function interruptA() {
      const { pickPhotos } = await restart();
      await interrupt(() =>
        pickPhotos(purpose, 9, { text: "A", photos: [photo("a")] }),
      );
      pending = { assets: [photo("new-a")] };
    }
    function expectA(found: Awaited<ReturnType<typeof recoverPhoto>>) {
      expect(found?.purpose).toEqual(purpose);
      expect(found?.draft?.text).toBe("A");
      expect(uris(found?.draft?.photos)).toEqual([
        "file:///cache/ImagePicker/a.jpg",
      ]);
      expect(uris(found?.photos)).toEqual([
        "file:///cache/ImagePicker/new-a.jpg",
      ]);
    }
    /** B's entry, text, photos and lock are all still there. */
    async function expectBKept({ pickPhotos }: Pick<Picker, "pickPhotos">) {
      expect(JSON.parse(secure.get("photo-picker-purpose")!)).toMatchObject(
        next,
      );
      expect(
        JSON.parse(files.get("file:///cache/chat-draft.json")!.text),
      ).toMatchObject({
        draft: "d2",
        text: "B",
        photos: [{ uri: "file:///cache/ImagePicker/b.jpg" }],
      });
      const before = gallery.mock.calls.length;
      expect(await pickPhotos({ ...next, draft: "d3" }, 9)).toEqual([]);
      expect(gallery.mock.calls.length).toBe(before);
    }

    test("after a restart, returns A and leaves B alone", async () => {
      await interruptA();
      const app = await restart();
      const interrupted = app.currentChoice();
      const b = await openNext(app);
      await opened();
      pending = null;
      expectA(await app.recoverPhoto("u1", interrupted));
      await expectBKept(app);
      // A isn't recovered twice, and B still isn't touched.
      expect(await app.recoverPhoto("u1", interrupted)).toBe(null);
      await expectBKept(app);
      const chosen = photo("new-b");
      b.end({ assets: [chosen] });
      expect(await b.chosen).toEqual([chosen]);
      expect(secure.size).toBe(0);
      expect(draftLeft()).toBe(false);
    });

    test("B is recovered as well if Android closes the app again", async () => {
      await interruptA();
      const app = await restart();
      await openNext(app);
      await opened();
      pending = null;
      expectA(await app.recoverPhoto("u1", null));
      const again = await restart();
      pending = { assets: [photo("new-b")] };
      const found = await again.recoverPhoto("u1");
      expect(found?.purpose).toEqual(next);
      expect(found?.draft?.text).toBe("B");
      expect(uris(found?.draft?.photos)).toEqual([
        "file:///cache/ImagePicker/b.jpg",
      ]);
      expect(uris(found?.photos)).toEqual([
        "file:///cache/ImagePicker/new-b.jpg",
      ]);
    });

    test("one that's halfway when B starts finishes first", async () => {
      await interruptA();
      const app = await restart();
      let answer!: () => void;
      reading = new Promise((yes) => (answer = yes));
      const recovery = app.recoverPhoto("u1", app.currentChoice());
      await openNext(app);
      await new Promise((yes) => setTimeout(yes, 20));
      answer();
      expectA(await recovery);
      await opened();
      await expectBKept(app);
    });

    test("without a restart, leaves B alone once A has ended", async () => {
      const app = await restart();
      let end!: (result: object) => void;
      gallery.mockReturnValueOnce(new Promise((yes) => (end = yes)));
      const a = app.pickPhotos(purpose, 9, { text: "A", photos: [] });
      await vi.waitFor(() => expect(gallery).toHaveBeenCalledTimes(1));
      const interrupted = app.currentChoice();
      expect(interrupted).not.toBe(null);
      end({ assets: [] });
      await a;
      launch.mockClear();
      await openNext(app);
      await opened();
      expect(await app.recoverPhoto("u1", interrupted)).toBe(null);
      await expectBKept(app);
    });

    test("doesn't give A to another member", async () => {
      await interruptA();
      const app = await restart();
      await openNext(app, { ...next, userId: "u2" });
      await opened();
      expect(await app.recoverPhoto("u2", null)).toBe(null);
      expect(JSON.parse(secure.get("photo-picker-purpose")!).userId).toBe("u2");
    });

    test("finds nothing after signing out", async () => {
      await interruptA();
      const app = await restart();
      await openNext(app);
      await opened();
      await app.forgetPicker();
      expect(await app.recoverPhoto("u1", null)).toBe(null);
      expect(secure.size).toBe(0);
    });
  },
);

describe("a story photo Android interrupted by closing the app", () => {
  const story: PickerPurpose = { kind: "story", userId: "u1" };
  // Ends what the test before left open.
  beforeEach(() => forgetPicker());

  test("comes back from the gallery, once, and only to that member", async () => {
    await interrupt(() => pickPhoto(story));
    pending = { assets: [photo("c")] };
    const found = await recoverPhoto("u1");
    expect(found?.purpose).toEqual(story);
    expect(uris(found?.photos)).toEqual(uris(pending.assets));
    pending = null;
    expect(await recoverPhoto("u1")).toBe(null);
  });

  test("several come back together, in the order they were chosen", async () => {
    await interrupt(() => pickPhotos(story, 10));
    pending = { assets: [photo("c"), photo("a"), photo("b")] };
    const found = await recoverPhoto("u1");
    expect(found?.purpose).toEqual(story);
    expect(uris(found?.photos)).toEqual(uris(pending.assets));
  });

  test("isn't given to the next member", async () => {
    await interrupt(() => pickPhoto(story));
    pending = { assets: [photo("c")] };
    expect(await recoverPhoto("u2")).toBe(null);
    expect(await recoverPhoto("u1")).toBe(null);
  });

  test("comes back from the camera", async () => {
    photo("older");
    await interrupt(() => takePhoto(story));
    const taken = photo("taken");
    const found = await recoverPhoto("u1");
    expect(found?.purpose).toEqual(story);
    expect(uris(found?.photos)).toEqual([taken.uri]);
  });

  test("is reported when it can't be told which one it was", async () => {
    await interrupt(() => takePhoto(story));
    photo("taken");
    files.delete("file:///cache/camera-before.json");
    expect(await recoverPhoto("u1")).toMatchObject({
      photos: [],
      isLost: true,
    });
  });

  test("leaves nothing when the camera was closed", async () => {
    await interrupt(() => takePhoto(story));
    expect(await recoverPhoto("u1")).toBe(null);
  });
});
