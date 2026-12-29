// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useSavePhoto, type PhotoPlaces } from "@/photos/save-photo";
import { clearMemberData, finishClearing } from "@/session/member-data";
import { phone, photo, resetPhone } from "./phone";

/** Saving a photo to the gallery, with a phone, login and gallery to test it. */
const os = vi.hoisted(() => ({ OS: "ios", Version: 27 as number | string }));
const alert = vi.fn();
const openSettings = vi.fn();
vi.mock("react-native", () => ({
  Alert: { alert: (...args: unknown[]) => alert(...args) },
  Linking: { openSettings: () => openSettings() },
  Platform: os,
}));
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
vi.mock("expo-image-picker", async () => (await import("./phone")).imagePicker);
vi.mock("expo-image", () => ({
  Image: { clearMemoryCache: async () => true, clearDiskCache: async () => true },
}));
const ask = vi.fn();
const create = vi.fn();
vi.mock("expo-media-library", () => ({
  requestPermissionsAsync: (...args: unknown[]) => ask(...args),
  Asset: { create: (uri: string) => create(uri) },
}));
vi.mock("@/config", () => ({ config: { convexSiteUrl: "https://site" } }));
const getToken = vi.fn();
let session = new AbortController();
vi.mock("@/session/ConvexSession", () => ({
  useSessionState: () => ({
    signal: session.signal,
    photoToken: { get: (skipCache: boolean) => getToken(skipCache) },
  }),
}));

const path = "/chat-photos/m1/full/2";
const downloads = () =>
  [...phone.files.keys()].filter((uri) => uri.includes("SavingPhotos"));
const write = async (_: string, to: { uri: string }) => {
  phone.files.set(to.uri, { text: "photo", modifiedAt: 0 });
};

let root: { render: (node: ReactNode) => void; unmount: () => void };
let hook: ReturnType<typeof useSavePhoto>;
function Screen() {
  // eslint-disable-next-line react-hooks/globals -- For the tests to call.
  hook = useSavePhoto();
  return null;
}
type Button = { text: string; onPress?: () => void };
const buttons = () => (alert.mock.lastCall![2] ?? []) as Button[];
const press = (text: string) =>
  act(async () => buttons().find((one) => one.text === text)!.onPress?.());
const titles = () => alert.mock.calls.map(([title]) => title);
/** Taps the arrow and agrees. */
async function save(places: PhotoPlaces | null) {
  hook.askSave(() => places);
  await press("Save");
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  resetPhone();
  Object.assign(os, { OS: "ios", Version: "27.3" });
  session = new AbortController();
  alert.mockReset();
  openSettings.mockReset();
  ask.mockReset().mockResolvedValue({ granted: true, canAskAgain: true });
  create.mockReset().mockResolvedValue({});
  getToken.mockReset().mockImplementation(async (fresh) => (fresh ? "new" : "old"));
  phone.download.mockImplementation(write);
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Screen />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("nothing happens until the member agrees, or if they don't", async () => {
  hook.askSave(() => ({ path }));
  expect(titles()).toEqual(["Save this photo?"]);
  expect(buttons().map(({ text }) => text)).toEqual(["Cancel", "Save"]);
  await press("Cancel");
  for (const mock of [ask, getToken, phone.download, create])
    expect(mock).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledTimes(1);
});

test("a photo is requested as the member, saved, and leaves no copy", async () => {
  create.mockImplementation(async (uri) => {
    expect(uri).toMatch(/^file:\/\/\/cache\/SavingPhotos\/codexgram-.+\.webp$/);
    expect(downloads()).toEqual([uri]);
  });
  await save({ path });
  // To add photos only, not to see them.
  expect(ask.mock.calls).toEqual([[true, ["photo"]]]);
  expect(phone.download).toHaveBeenCalledTimes(1);
  expect(phone.download.mock.calls[0]).toMatchObject([
    `https://site${path}`,
    {},
    { headers: { Authorization: "Bearer old" }, signal: session.signal },
  ]);
  expect(create).toHaveBeenCalledTimes(1);
  expect(titles()).toEqual(["Save this photo?", "Photo saved"]);
  expect(downloads()).toEqual([]);
});

test("a photo sent from this phone is saved from its file, which stays", async () => {
  const { uri } = photo("mine");
  await save({ file: uri, path });
  expect(create.mock.calls).toEqual([[uri]]);
  expect(phone.download).not.toHaveBeenCalled();
  expect(phone.files.has(uri)).toBe(true);
});

test("once that file is gone, it's downloaded", async () => {
  await save({ file: "file:///cache/ImagePicker/gone.jpg", path });
  expect(phone.download).toHaveBeenCalledTimes(1);
  expect(titles().at(-1)).toBe("Photo saved");
});

describe("permission", () => {
  test.each([
    [30, 0],
    [36, 0],
    [29, 1],
  ])("Android %i asks %i times", async (Version, times) => {
    Object.assign(os, { OS: "android", Version });
    await save({ path });
    expect(ask).toHaveBeenCalledTimes(times);
    expect(titles().at(-1)).toBe("Photo saved");
  });

  test("without it nothing is downloaded, and Settings is a tap away", async () => {
    ask.mockResolvedValue({ granted: false, canAskAgain: false });
    await save({ path });
    expect(titles().at(-1)).toBe("Photo not saved");
    expect(phone.download).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    await press("Open Settings");
    expect(openSettings).toHaveBeenCalledTimes(1);
    // Allowed there.
    ask.mockResolvedValue({ granted: true, canAskAgain: true });
    await save({ path });
    expect(titles().at(-1)).toBe("Photo saved");
  });

  test("Settings isn't offered while it can still be asked for", async () => {
    ask.mockResolvedValue({ granted: false, canAskAgain: true });
    await save({ path });
    expect(titles().at(-1)).toBe("Photo not saved");
    expect(buttons()).toEqual([]);
  });
});

describe("a failure", () => {
  test("of an old token is tried once more with a new one", async () => {
    phone.download.mockRejectedValueOnce(new Error("status 401"));
    await save({ path });
    expect(getToken.mock.calls).toEqual([[false], [true]]);
    expect(phone.download.mock.lastCall![2]).toMatchObject({
      headers: { Authorization: "Bearer new" },
    });
    expect(titles().at(-1)).toBe("Photo saved");
  });

  test.each<[string, () => void]>([
    [
      "the download, halfway",
      () =>
        phone.download.mockImplementation(async (url, to) => {
          await write(url, to);
          throw new Error("offline");
        }),
    ],
    ["the gallery", () => create.mockRejectedValue(new Error("No space"))],
    ["the login", () => getToken.mockResolvedValue(null)],
    ["the permission request", () => ask.mockRejectedValue(new Error("no"))],
  ])("of %s says so, leaves no copy, and can be tried again", async (_, fail) => {
    fail();
    await save({ path });
    expect(titles()).toEqual(["Save this photo?", "Couldn’t save the photo"]);
    expect(downloads()).toEqual([]);
    expect(hook.isSaving).toBe(false);
    phone.download.mockImplementation(write);
    create.mockResolvedValue({});
    getToken.mockResolvedValue("token");
    ask.mockResolvedValue({ granted: true });
    await save({ path });
    expect(titles().at(-1)).toBe("Photo saved");
  });

  test("to find it after agreeing says it's gone", async () => {
    await save(null);
    expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
      "Photo not saved",
      "This photo is no longer available.",
    ]);
    expect(create).not.toHaveBeenCalled();
  });
});

test("agreeing twice saves it once, and shows that it's busy", async () => {
  let finish = () => {};
  create.mockReturnValue(new Promise<void>((done) => (finish = done)));
  hook.askSave(() => ({ path }));
  hook.askSave(() => ({ path }));
  const [first, second] = alert.mock.calls.map(
    ([, , list]) => (list as Button[])[1].onPress!,
  );
  await act(async () => first());
  await act(async () => second());
  expect(hook.isSaving).toBe(true);
  await act(async () => finish());
  expect(hook.isSaving).toBe(false);
  expect(create).toHaveBeenCalledTimes(1);
  expect(titles().filter((title) => title === "Photo saved")).toHaveLength(1);
});

describe("signing out", () => {
  test("while it's downloading stops it without a word", async () => {
    phone.download.mockImplementation(async (url, to) => {
      await write(url, to);
      session.abort();
    });
    await save({ path });
    expect(create).not.toHaveBeenCalled();
    expect(downloads()).toEqual([]);
    expect(titles()).toEqual(["Save this photo?"]);
  });

  test("while the question is open makes agreeing do nothing", async () => {
    hook.askSave(() => ({ path }));
    session.abort();
    await press("Save");
    expect(ask).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  test.each([
    ["signing out", () => clearMemberData()],
    ["the next launch", () => finishClearing("u1")],
  ])("a copy that a closed app left is gone after %s", async (_, clear) => {
    await write("", { uri: "file:///cache/SavingPhotos/left.webp" });
    const { uri } = photo("picked");
    await clear();
    expect(downloads()).toEqual([]);
    // The launch leaves this member's own choices alone.
    expect(phone.files.has(uri)).toBe(clear.toString().includes("finish"));
  });
});
