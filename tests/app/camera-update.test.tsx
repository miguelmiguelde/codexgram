// @vitest-environment happy-dom
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { PickerPurpose } from "@/photos/picker";
import { phone, photo, resetPhone } from "./phone";

/**
 * Updating the app while the camera is open. The fixtures are the files of
 * commit 380ef40, with only their imports changed.
 */
const login = vi.hoisted(() => ({ userId: "ben" as string | null }));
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
vi.mock("react-native", async () =>
  (await import("./react-native")).reactNative({
    alert: () => {},
    os: "android",
  }),
);
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
vi.mock("expo-image-picker", async () => (await import("./phone")).imagePicker);
vi.mock("expo-image", () => ({
  Image: {
    clearMemoryCache: async () => true,
    clearDiskCache: async () => true,
    loadAsync: async () => ({ width: 4, height: 3 }),
  },
}));

const cached = (name: string) => `file:///cache/ImagePicker/${name}.jpg`;
const hasPhoto = (name: string) => phone.files.has(cached(name));
const wait = (ms = 20) => new Promise((yes) => setTimeout(yes, ms));
const ben: PickerPurpose & { kind: "chat" } = {
  kind: "chat",
  to: "cat",
  userId: "ben",
  draft: "draft of ben",
};
const draft = () => ({ text: "ben's caption", photos: [photo("ben")] });

let close: () => Promise<void> = async () => {};
/** Opens the updated app for Ben. */
async function launch() {
  vi.resetModules();
  const { act } = await import("react");
  // @ts-expect-error The app itself has no use for its types.
  const { createRoot } = await import("react-dom/client");
  const { ConvexSession } = await import("@/session/ConvexSession");
  const picker = await import("@/photos/picker");
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<ConvexSession>{null}</ConvexSession>));
  close = () => act(async () => root.unmount());
  return picker;
}
const cameraOpened = () =>
  vi.waitFor(() => expect(phone.camera).toHaveBeenCalledTimes(1));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  resetPhone();
});
afterEach(async () => {
  await close();
  close = async () => {};
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Ben's camera was open in version 380ef40 when the app was updated", () => {
  /** With or without a photo of Ana's that the phone failed to delete. */
  async function openInOldVersion(isAnaLeft: boolean) {
    vi.resetModules();
    const old = await import("../fixtures/app-380ef40/picker");
    const session = await import("../fixtures/app-380ef40/member-data");
    if (isAnaLeft) {
      photo("ana");
      phone.fails = (what, name) => what === "delete" && name === "ana.jpg";
    }
    const failed = await session.clearMemberData();
    expect(failed).toEqual(isAnaLeft ? ["picked photos"] : []);
    phone.fails = undefined;
    await wait(5);
    // The clock is set back a day, so Ana's photo seems newer than the camera.
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() - 24 * 60 * 60_000);
    void old.takePhoto(ben, draft());
    await cameraOpened();
    return old;
  }

  test("which would have shown Ben a photo of Ana's", async () => {
    await openInOldVersion(true);
    vi.resetModules();
    const old = await import("../fixtures/app-380ef40/picker");
    const found = await old.recoverPhoto("ben");
    expect(found?.photos.map(({ uri }) => uri)).toEqual([cached("ana")]);
  });

  test.each(["took a photo", "cancelled", "cancelled, leaving an empty file"])(
    "and Ben %s: only the draft comes back, and Ben is asked",
    async (what) => {
      await openInOldVersion(true);
      if (what === "took a photo") photo("ben-new");
      if (what.endsWith("file"))
        phone.files.set(cached("empty"), { text: "", modifiedAt: Date.now() });
      const app = await launch();
      const known = new Set<string>();
      const found = await app.recoverPhoto("ben", null, known);
      expect(found).toMatchObject({
        purpose: ben,
        photos: [],
        draft: { text: "ben's caption", photos: [{ uri: cached("ben") }] },
        retake: true,
      });
      // Still so if the app is closed before the chat has it.
      await close();
      const again = await launch();
      const same = await again.recoverPhoto("ben", null, new Set());
      expect(same).toEqual(found);
      await again.takeRecovered(same!.id);
      expect(hasPhoto("ben")).toBe(true);
      // Ana's goes once nothing of Ben's is waiting.
      await close();
      expect(await (await launch()).recoverPhoto("ben")).toBe(null);
      await wait();
      expect(hasPhoto("ana")).toBe(false);
      expect(phone.secure.size).toBe(0);
    },
  );

  test("and Ben took a photo with nothing written: Ben is still asked", async () => {
    await openInOldVersion(true);
    phone.files.delete("file:///cache/chat-draft.json");
    const found = await (await launch()).recoverPhoto("ben");
    expect(found).toMatchObject({ purpose: ben, photos: [], retake: true });
  });

  test("and there's no photo at all: Ben isn't asked", async () => {
    await openInOldVersion(false);
    const found = await (await launch()).recoverPhoto("ben");
    expect(found?.draft?.text).toBe("ben's caption");
    expect(found?.photos).toEqual([]);
    expect(found?.retake).toBe(undefined);
  });
});

describe("version acb1795 had already recovered it, before this one", () => {
  type Old = typeof import("../fixtures/app-acb1795/picker");
  /** Another launch of that version. */
  async function launchOld(): Promise<Old> {
    vi.resetModules();
    phone.gallery.mockClear();
    return await import("../fixtures/app-acb1795/picker");
  }
  const oldList = () => phone.files.get("file:///cache/chat-recovered.json")!.text;
  const namesIn = (list?: { uri: string }[]) => list?.map(({ uri }) => uri);

  /** Ana's photo is left behind, and Ben's camera is open in 380ef40. */
  async function openInFirstVersion(what: string) {
    vi.resetModules();
    const first = await import("../fixtures/app-380ef40/picker");
    photo("ana");
    await wait(5);
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() - 24 * 60 * 60_000);
    void first.takePhoto(ben, draft());
    await cameraOpened();
    if (what === "took a photo") photo("ben-new");
  }
  /** What's shown to Ben, and what's still stored after that. */
  async function expectNothingOfAna(
    expected: { text: string; photos: string[]; held?: object[] },
  ) {
    for (let i = 0; i < 2; i++) {
      const app = await launch();
      const found = await app.recoverPhoto("ben", null, new Set());
      expect(found).toMatchObject({
        purpose: { userId: "ben", to: "cat" },
        photos: [],
        draft: { text: expected.text },
        retake: true,
      });
      expect(namesIn(found?.draft?.photos)).toEqual(expected.photos);
      if (expected.held) expect(found?.draft?.held).toMatchObject(expected.held);
      expect(JSON.stringify(found)).not.toContain("ana");
      await close();
      if (i) {
        const last = await launch();
        const same = await last.recoverPhoto("ben", null, new Set());
        await last.takeRecovered(same!.id);
        expect(await last.recoverPhoto("ben")).toBe(null);
      }
    }
  }

  test.each(["took a photo", "cancelled"])(
    "and Ben %s: Ana's photo is left out of the stored draft",
    async (what) => {
      await openInFirstVersion(what);
      const old = await launchOld();
      const wrong = await old.recoverPhoto("ben", null, new Set());
      // The problem itself, and it's stored like that.
      expect(namesIn(wrong?.photos)).toEqual([cached("ana")]);
      expect(oldList()).toContain("ana");
      await expectNothingOfAna({
        text: "ben's caption",
        photos: [cached("ben")],
      });
    },
  );

  test.each(["took a photo", "cancelled"])(
    "and Ben %s: also if the chat had it, and another choice was interrupted",
    async (what) => {
      await openInFirstVersion(what);
      const old = await launchOld();
      const wrong = (await old.recoverPhoto("ben", null, new Set()))!;
      await old.takeRecovered(wrong.id);
      // The chat shows it with the message, and sets a copy aside.
      const shown = {
        text: "ben's caption",
        photos: [...wrong.draft!.photos, ...wrong.photos],
      };
      void old.pickPhotos({ ...ben, draft: "next" }, 5, {
        ...shown,
        held: [{ ...shown, text: "held" }],
      });
      await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
      expect(phone.files.get("file:///cache/chat-draft.json")!.text).toContain(
        "ana",
      );
      await expectNothingOfAna({
        text: "ben's caption",
        photos: [cached("ben")],
        held: [{ text: "held", photos: [{ uri: cached("ben") }] }],
      });
    },
  );

  test("Ben isn't asked about photos that came from the gallery", async () => {
    const old = await launchOld();
    void old.pickPhotos(ben, 5, draft());
    await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
    phone.pending = { assets: [photo("chosen")] };
    const again = await launchOld();
    await again.recoverPhoto("ben", null, new Set());
    phone.pending = null;
    const found = await (await launch()).recoverPhoto("ben");
    expect(namesIn(found?.photos)).toEqual([cached("chosen")]);
    expect(namesIn(found?.draft?.photos)).toEqual([cached("ben")]);
    expect(found?.retake).toBe(undefined);
  });

  test("a list that ab76e87 passed on isn't trusted either", async () => {
    await openInFirstVersion("cancelled");
    await (await launchOld()).recoverPhoto("ben", null, new Set());
    // That version stored it with a number, but as it was.
    phone.files.set("file:///cache/chat-recovered-2.json", {
      text: JSON.stringify({ number: 1, list: JSON.parse(oldList()) }),
      modifiedAt: 0,
    });
    await expectNothingOfAna({ text: "ben's caption", photos: [cached("ben")] });
  });
});

describe("in this version", () => {
  /** Ana's photo is there, and Ben opens the camera. */
  async function openCamera() {
    login.userId = "ben";
    const app = await launch();
    photo("ana");
    void app.takePhoto(ben, draft());
    await cameraOpened();
    await close();
  }

  test("a photo from the camera is recovered, and Ben isn't asked", async () => {
    await openCamera();
    photo("ben-new");
    const found = await (await launch()).recoverPhoto("ben");
    expect(found?.photos.map(({ uri }) => uri)).toEqual([cached("ben-new")]);
    expect(found?.retake).toBe(undefined);
  });

  test("a cancelled camera brings back only the draft", async () => {
    await openCamera();
    const found = await (await launch()).recoverPhoto("ben");
    expect(found?.photos).toEqual([]);
    expect(found?.draft?.text).toBe("ben's caption");
    expect(found?.retake).toBe(undefined);
  });

  test("Ben is asked if the list couldn't be written, even with an older one", async () => {
    const app = await launch();
    phone.files.set("file:///cache/camera-before.json", {
      text: JSON.stringify({ choice: "older", uris: [] }),
      modifiedAt: 0,
    });
    photo("ana");
    phone.fails = (what, name) =>
      what === "write" && name === "camera-before.json";
    void app.takePhoto(ben, draft());
    await cameraOpened();
    phone.fails = undefined;
    await close();
    const found = await (await launch()).recoverPhoto("ben");
    expect(found).toMatchObject({ photos: [], retake: true });
    expect(found?.draft?.text).toBe("ben's caption");
  });
});
