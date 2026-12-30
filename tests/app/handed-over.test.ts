import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Photo, PickerPurpose } from "@/photos/picker";
import { endProcess, phone, photo, resetPhone } from "./phone";

/**
 * What Android hands over after closing the app, which it does only once: on a
 * phone that writes slowly, only claims to have written, or can't read it.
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
const copy = "chat-handed-over.json";
const purpose = (draft: string, userId = "u1"): PickerPurpose => ({
  kind: "chat",
  to: "bob",
  userId,
  draft,
});
const uris = (photos: Photo[] = []) => photos.map(({ uri }) => uri);
const isList = (name: string) => name.startsWith("chat-recovered");
const ticks = () => new Promise((done) => setTimeout(done, 5));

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
/** Android closes the app after 2 photos were added to one, as message A. */
async function interruptA() {
  const app = await restart();
  const kept = photo("a");
  void app.pickPhotos(purpose("a"), 9, { text: "A", photos: [kept] });
  await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
  const chosen = [photo("a1"), photo("a2")];
  phone.pending = { assets: chosen };
  return uris([kept, ...chosen]);
}
/** Everything that's recovered, as `caption: photos`, and taken. */
async function recoverAll(app: App) {
  const known = new Set<string>();
  const all: Record<string, string[]> = {};
  for (;;) {
    const one = await app.recoverPhoto("u1", null, known);
    if (!one) return all;
    all[one.draft?.text ?? ""] = uris([
      ...(one.draft?.photos ?? []),
      ...one.photos,
    ]);
    await app.takeRecovered(one.id);
  }
}
/** As a hand does: again if the last tap opened nothing. */
async function tapUntilOpen(app: App, draft: string) {
  await vi.waitFor(async () => {
    void app.pickPhotos(purpose(draft), 9, { text: "B", photos: [] });
    await ticks();
    expect(phone.gallery).toHaveBeenCalledTimes(1);
  });
}

beforeEach(() => {
  resetPhone();
  alert.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

describe("a write that's still under way when the gallery fails to open", () => {
  /** The first of these takes until it's released. */
  function hold(name: string) {
    let release = () => {};
    let isHeld = false;
    const wait = (asked: string) => {
      if (asked !== name || isHeld) return undefined;
      isHeld = true;
      return new Promise<void>((done) => (release = done));
    };
    return { wait, release: () => release(), isHeld: () => isHeld };
  }
  /** The record can be read to see whose it is, but not after that. */
  const failOnceHeld = (
    slow: ReturnType<typeof hold>,
    more: NonNullable<typeof phone.fails> = () => false,
  ) => {
    phone.fails = (what, name) =>
      more(what, name) ||
      (what === "read" && name === recordKey && slow.isHeld());
  };

  test("doesn't go over the record of the next choice", async () => {
    const a = await interruptA();
    const app = await restart();
    const slow = hold(recordKey);
    phone.storing = slow.wait;
    failOnceHeld(slow);
    void app.pickPhotos(purpose("b"), 9, { text: "B", photos: [] });
    await vi.waitFor(() => expect(slow.isHeld()).toBe(true));
    await ticks();
    expect(phone.gallery).not.toHaveBeenCalled();
    phone.fails = undefined;
    phone.pending = null;
    // Tapped again before that's written.
    void app.pickPhotos(purpose("b"), 9, { text: "B", photos: [] });
    await ticks();
    slow.release();
    await ticks();
    if (!phone.gallery.mock.calls.length) await tapUntilOpen(app, "b");
    expect(JSON.parse(phone.secure.get(recordKey)!)).toMatchObject({
      draft: "b",
    });
    expect(await recoverAll(await restart())).toEqual({ B: [], A: a });
  });

  test("doesn't go over the next choice's photos in the file", async () => {
    const a = await interruptA();
    const app = await restart();
    const slow = hold(copy);
    phone.writing = slow.wait;
    // Only the file is left for what Android hands over.
    const isFull: NonNullable<typeof phone.fails> = (what, name) =>
      what === "write" && name === recordKey;
    failOnceHeld(slow, isFull);
    void app.pickPhotos(purpose("b"), 9, { text: "B", photos: [] });
    await vi.waitFor(() => expect(slow.isHeld()).toBe(true));
    await ticks();
    phone.fails = undefined;
    phone.pending = null;
    void app.pickPhotos(purpose("b"), 9, { text: "B", photos: [] });
    await ticks();
    if (!phone.gallery.mock.calls.length) {
      slow.release();
      await ticks();
      await tapUntilOpen(app, "b");
    }
    // Android closes only the screen, so the app goes on with B's photos.
    const chosen = [photo("b1"), photo("b2")];
    phone.pending = { assets: chosen };
    phone.fails = (what, name) =>
      isFull(what, name) || (what === "write" && isList(name));
    const { currentChoice } = await import("@/photos/picker-lock");
    await app.recoverPhoto("u1", currentChoice(), new Set());
    slow.release();
    await ticks();
    phone.pending = null;
    const last = await restart();
    phone.fails = undefined;
    expect(await recoverAll(last)).toEqual({ B: uris(chosen), A: a });
  });
});

describe("the secure store says it has the photos, but they aren't on the disk", () => {
  const pretend = () => (phone.pretends = (name) => name === recordKey);

  test.each<[string, NonNullable<typeof phone.fails>]>([
    ["the list can't be written", (what, name) => what === "write" && isList(name)],
    [
      "the consumed IDs can't be read",
      (what, name) => what === "read" && name === "photo-picker-taken",
    ],
    [
      "the draft can't be read",
      (what, name) => what === "read" && name === "chat-draft.json",
    ],
  ])("they survive more restarts while %s", async (_, fails) => {
    const a = await interruptA();
    const second = await restart();
    pretend();
    phone.fails = fails;
    await find(second);
    phone.pending = null;
    // It really isn't there any more.
    const third = await restart();
    expect(phone.secure.get(recordKey)).not.toContain("a1.jpg");
    await find(third);
    const fourth = await restart();
    phone.fails = phone.pretends = undefined;
    expect(await recoverAll(fourth)).toEqual({ A: a });
    // Once a chat has it, closing the app discards it as always.
    expect(await recoverAll(await restart())).toEqual({});
    expect(phone.secure.size).toBe(0);
    expect(
      [...phone.files.keys()].filter((uri) => uri.endsWith(".json")),
    ).toEqual([]);
  });

  test("the copy is no good for another member", async () => {
    await interruptA();
    const second = await restart();
    pretend();
    phone.fails = (what, name) =>
      what === "read" && name === "photo-picker-taken";
    await find(second);
    phone.pending = null;
    const third = await restart();
    phone.fails = phone.pretends = undefined;
    expect(await find(third, "u2")).toBe(null);
    await third.forgetOthers("u2");
    expect(phone.files.has(`file:///cache/${copy}`)).toBe(false);
    expect(await find(await restart(), "u2")).toBe(null);
  });
});

test("a list that's cut short, although the phone says it's written, isn't relied on", async () => {
  const a = await interruptA();
  const second = await restart();
  phone.pretends = isList;
  await find(second);
  // Everything it was made from is still there.
  expect(phone.secure.has(recordKey)).toBe(true);
  expect(phone.files.has("file:///cache/chat-draft.json")).toBe(true);
  expect(phone.files.has(`file:///cache/${copy}`)).toBe(true);
  phone.pending = null;
  const third = await restart();
  phone.pretends = undefined;
  expect(await recoverAll(third)).toEqual({ A: a });
});

describe("photos that were chosen, but can't be read after a restart", () => {
  test.each(["thrown", "returned"] as const)(
    "aren't taken for a gallery that was closed (error %s)",
    async (how) => {
      const [kept] = await interruptA();
      phone.unreadable = how;
      const found = await find(await restart());
      expect(found).toMatchObject({ isLost: true, photos: [], draft: { text: "A" } });
      expect(uris(found?.draft?.photos)).toEqual([kept]);
      // Still so if the app is closed before the chat has it.
      const again = await restart();
      expect(await find(again)).toEqual(found);
      await again.takeRecovered(found!.id);
      expect(await find(await restart())).toBe(null);
      expect(phone.secure.size).toBe(0);
    },
  );

  test.each([
    ["the store", recordKey],
    ["the file", copy],
  ])("are still known to be missing after another one, with only %s left", async (_, place) => {
    await interruptA();
    phone.unreadable = "thrown";
    const second = await restart();
    phone.fails = (what, name) =>
      (what === "read" && name === "photo-picker-taken") ||
      (what === "write" && name !== place);
    expect(await find(second)).toBe(null);
    const third = await restart();
    phone.fails = undefined;
    expect(await find(third)).toMatchObject({ isLost: true });
  });

  test("are asked for even if the message was empty", async () => {
    const app = await restart();
    void app.pickPhotos(purpose("a"), 9, { text: "", photos: [] });
    await vi.waitFor(() => expect(phone.gallery).toHaveBeenCalledTimes(1));
    phone.unreadable = "thrown";
    expect(await find(await restart())).toMatchObject({ isLost: true });
  });

  test("closing the gallery gives no warning", async () => {
    await interruptA();
    phone.pending = null;
    const found = await find(await restart());
    expect(found?.draft?.text).toBe("A");
    expect(found).not.toHaveProperty("isLost");
  });

  test("another member isn't told", async () => {
    await interruptA();
    phone.unreadable = "thrown";
    const second = await restart();
    expect(await find(second, "u2")).toBe(null);
    expect(await find(await restart(), "u2")).toBe(null);
  });

  test("the camera's photo is still found by its file", async () => {
    const app = await restart();
    void app.takePhoto(purpose("a"), { text: "A", photos: [] });
    await vi.waitFor(() => expect(phone.camera).toHaveBeenCalledTimes(1));
    const taken = photo("taken");
    phone.unreadable = "thrown";
    const found = await find(await restart());
    expect(uris(found?.photos)).toEqual([taken.uri]);
    expect(found).not.toHaveProperty("isLost");
  });
});

describe("while the app stays open", () => {
  const titles = () => alert.mock.calls.map(([title]) => title);
  const draft = { text: "A", photos: [] };

  test("a gallery that fails, or hands over nothing, isn't taken for closed", async () => {
    const app = await restart();
    phone.gallery.mockRejectedValueOnce(new Error("Failed to write a file"));
    expect(await app.pickPhotos(purpose("a"), 9, draft)).toEqual([]);
    phone.gallery.mockResolvedValueOnce({ canceled: false, assets: [] });
    expect(await app.pickPhotos(purpose("a"), 9, draft)).toEqual([]);
    expect(titles()).toEqual(["Nothing was added", "Nothing was added"]);
  });

  test("closing the gallery or camera says nothing", async () => {
    const app = await restart();
    const closed = { canceled: true, assets: null };
    phone.gallery.mockResolvedValueOnce(closed);
    phone.camera.mockResolvedValueOnce(closed);
    expect(await app.pickPhotos(purpose("a"), 9, draft)).toEqual([]);
    expect(await app.takePhoto(purpose("a"), draft)).toBe(undefined);
    expect(alert).not.toHaveBeenCalled();
  });

  test("the camera tells a lost photo from not opening at all", async () => {
    const app = await restart();
    phone.camera.mockRejectedValueOnce(new Error("Failed to write a file"));
    await app.takePhoto(purpose("a"), draft);
    phone.camera.mockRejectedValueOnce(
      Object.assign(new Error("No camera"), {
        code: "ERR_MISSING_ACTIVITY_TO_HANDLE_INTENT",
      }),
    );
    await app.takePhoto(purpose("a"), draft);
    expect(titles()).toEqual([
      "Your photo wasn’t added",
      "Couldn’t open the camera",
    ]);
  });

  test("a gallery that can't be opened yet says that", async () => {
    const app = await restart();
    phone.fails = (what, name) => what === "read" && name === recordKey;
    await app.pickPhotos(purpose("a"), 9, draft);
    expect(phone.gallery).not.toHaveBeenCalled();
    expect(titles()).toEqual(["Couldn’t open your photos"]);
  });
});
