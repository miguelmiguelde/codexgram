// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forgetAlerts } from "@/alert";
import { useSavePhoto } from "@/photos/save-photo";
import { useSavePhotos } from "@/photos/save-photos";
import { phone, photo, resetPhone } from "./phone";

/** Saving all photos of a message, with a phone, login and gallery. */
const os = vi.hoisted(() => ({ OS: "ios", Version: 27 as number | string }));
const alert = vi.fn();
const openSettings = vi.fn();
vi.mock("react-native", () => ({
  Alert: { alert: (...args: unknown[]) => alert(...args) },
  Linking: { openSettings: () => openSettings() },
  Platform: os,
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove() {} }),
  },
}));
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
const ask = vi.fn();
const create = vi.fn();
vi.mock("expo-media-library", () => ({
  requestPermissionsAsync: (...args: unknown[]) => ask(...args),
  Asset: { create: (uri: string) => create(uri) },
}));
vi.mock("@/config", () => ({ config: { convexSiteUrl: "https://site" } }));
let session = new AbortController();
vi.mock("@/session/ConvexSession", () => ({
  useSessionState: () => ({
    signal: session.signal,
    photoToken: { get: async () => "token" },
  }),
}));

const path = (position: number) => `/chat-photos/m1/full/${position}`;
const ten = Array.from({ length: 10 }, (_, i) => i);
/** What goes wrong with each photo, by its position. */
let wrong: Record<number, string> = {};
/** The positions requested, without the second try for each. */
const requested = () => [
  ...new Set(
    phone.download.mock.calls.map(([url]) => Number(url.split("/").at(-1))),
  ),
];
const downloads = () =>
  [...phone.files.keys()].filter((uri) => uri.includes("SavingPhotos"));

let root: { render: (node: ReactNode) => void; unmount: () => void };
let hook: ReturnType<typeof useSavePhotos>;
let single: ReturnType<typeof useSavePhoto>;
/** Every step of the progress that was shown. */
let shown: string[] = [];
function Screen() {
  // eslint-disable-next-line react-hooks/globals -- For the tests to call.
  hook = useSavePhotos();
  // eslint-disable-next-line react-hooks/globals
  single = useSavePhoto();
  const saving = hook.progressOf("m1");
  if (saving) shown.push(`m1: ${saving.done}/${saving.total}`);
  return null;
}
const saveAll = (positions = ten, key = "m1") =>
  act(() => hook.saveAll(key, positions, (position) => ({ path: path(position) })));
type Button = { text: string; onPress?: () => void };
const last = () => alert.mock.lastCall!.slice(0, 2);
const options = () =>
  ((alert.mock.lastCall![2] ?? []) as Button[]).map(({ text }) => text);
const press = (text: string) =>
  act(async () =>
    (alert.mock.lastCall![2] as Button[])
      .find((one) => one.text === text)!
      .onPress?.(),
  );

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  resetPhone();
  forgetAlerts();
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200 }));
  Object.assign(os, { OS: "ios", Version: "27.3" });
  session = new AbortController();
  wrong = {};
  shown = [];
  for (const mock of [alert, openSettings]) mock.mockReset();
  ask.mockReset().mockResolvedValue({ granted: true, canAskAgain: true });
  create.mockReset().mockResolvedValue({});
  phone.download.mockImplementation(async (url: string, to: { uri: string }) => {
    const problem = wrong[Number(url.split("/").at(-1))];
    if (problem) throw new Error(problem);
    phone.files.set(to.uri, { text: url, modifiedAt: 0 });
  });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Screen />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each([
  ["ios", 1],
  ["android", 0],
])("all 10 are saved in order, with one question at most (%s)", async (OS, asked) => {
  Object.assign(os, { OS, Version: 36 });
  await saveAll();
  expect(requested()).toEqual(ten);
  expect(create).toHaveBeenCalledTimes(10);
  expect(ask).toHaveBeenCalledTimes(asked);
  expect([...new Set(shown)]).toEqual([...ten, 10].map((n) => `m1: ${n}/10`));
  expect(alert).toHaveBeenCalledTimes(1);
  expect(last()).toEqual([
    "10 photos saved",
    "You’ll find them in your photo gallery.",
  ]);
  expect(downloads()).toEqual([]);
  expect(hook.progressOf("m1")).toBe(undefined);
});

test("a photo's own file is used while it's there, and stays", async () => {
  const { uri } = photo("mine");
  await act(() =>
    hook.saveAll("m1", [0, 1], (position) => ({
      file: position ? "file:///gone.jpg" : uri,
      path: path(position),
    })),
  );
  expect(create.mock.calls[0]).toEqual([uri]);
  expect(requested()).toEqual([1]);
  expect(phone.files.has(uri)).toBe(true);
  expect(alert.mock.lastCall![0]).toBe("2 photos saved");
});

describe("when some fail", () => {
  test("it says how many, and only those are tried again", async () => {
    wrong = { 3: "The connection was lost", 7: "response has status 502" };
    await saveAll();
    expect(create).toHaveBeenCalledTimes(8);
    expect(last()).toEqual([
      "8 of 10 photos saved",
      "2 couldn’t be saved. Check your connection and free space, then try again.",
    ]);
    expect(options()).toEqual(["Not now", "Try again"]);

    phone.download.mockClear();
    wrong = { 7: "response has status 502" };
    await press("Try again");
    expect(requested()).toEqual([3, 7]);
    expect(last()[0]).toBe("9 of 10 photos saved");

    phone.download.mockClear();
    wrong = {};
    await press("Try again");
    expect(requested()).toEqual([7]);
    expect(create).toHaveBeenCalledTimes(10);
    expect(last()[0]).toBe("10 photos saved");
  });

  test("ones the gallery refuses count too", async () => {
    create.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("No space"));
    await saveAll([0, 1, 2]);
    expect(last()[0]).toBe("2 of 3 photos saved");
    phone.download.mockClear();
    await press("Try again");
    expect(requested()).toEqual([1]);
    expect(downloads()).toEqual([]);
  });

  test("unavailable ones are told apart, and never tried again", async () => {
    wrong = {
      0: "response has status 404",
      1: "response has status: 404",
      2: "offline",
    };
    await saveAll([0, 1, 2, 3]);
    expect(last()).toEqual([
      "1 of 4 photos saved",
      "2 are no longer available. 1 couldn’t be saved. Check your connection and free space, then try again.",
    ]);
    phone.download.mockClear();
    wrong = {};
    await press("Try again");
    expect(requested()).toEqual([2]);
    expect(last()).toEqual([
      "2 of 4 photos saved",
      "2 are no longer available.",
    ]);
    expect(options()).toEqual([]);
  });

  test("all of them being unavailable leaves nothing to try", async () => {
    wrong = { 0: "response has status 404", 1: "response has status 404" };
    await saveAll([0, 1]);
    expect(last()).toEqual([
      "Photos not saved",
      "These photos are no longer available.",
    ]);
    expect(options()).toEqual([]);
  });

  test("without a connection it stops early, and goes on from there", async () => {
    wrong = Object.fromEntries(ten.slice(2).map((i) => [i, "offline"]));
    await saveAll();
    expect(requested()).toEqual([0, 1, 2, 3, 4]);
    expect(last()[0]).toBe("2 of 10 photos saved");
    expect(last()[1]).toContain("8 couldn’t be saved.");
    phone.download.mockClear();
    wrong = {};
    await press("Try again");
    expect(requested()).toEqual([5, 6, 7, 8, 9, 2, 3, 4]);
    expect(last()[0]).toBe("10 photos saved");
  });
});

describe("saves at the same time", () => {
  /** Holds up the next photo to reach the gallery. */
  function holdUp() {
    let end = (_?: Error) => {};
    create.mockReturnValueOnce(
      new Promise<void>((done, fail) => {
        end = (error) => (error ? fail(error) : done());
      }),
    );
    return (error?: Error) => act(async () => end(error));
  }
  const start = (positions: number[], key = "m1") =>
    act(async () => {
      void hook.saveAll(key, positions, (position) => ({ path: path(position) }));
    });
  const startOne = (position: number) =>
    act(async () => {
      void single.save(`m1/${position}`, () => ({ path: path(position) }));
    });
  const saved = () => create.mock.calls.length;
  const titles = () => alert.mock.calls.map(([title]) => title);

  test("a message isn't saved twice at once, and another one doesn't wait", async () => {
    const finish = holdUp();
    await start([0, 1]);
    await saveAll([0, 1]);
    expect(last()[0]).toBe("Still saving these photos");
    await saveAll([0, 1], "m2");
    expect(last()[0]).toBe("2 photos saved");
    await finish();
    expect(last()[0]).toBe("2 photos saved");
    expect(saved()).toBe(4);
    // A deliberate repeat.
    await saveAll([0, 1]);
    expect(saved()).toBe(6);
  });

  test("a photo that's part of one can't be saved alone until it's done", async () => {
    const finish = holdUp();
    await start([0, 1]);
    for (const position of [0, 1]) {
      await startOne(position);
      expect(last()[0]).toBe("Still saving this photo");
    }
    // Any other can.
    await startOne(5);
    expect(last()[0]).toBe("Photo saved");
    expect(requested()).toEqual([0, 5]);
    await finish();
    expect(saved()).toBe(3);
    await startOne(1);
    expect(saved()).toBe(4);
  });

  test("a photo that's being saved alone isn't repeated, but counts", async () => {
    const finish = holdUp();
    await startOne(1);
    await start([0, 1, 2]);
    expect(requested()).toEqual([1, 0]);
    await finish();
    expect(saved()).toBe(3);
    expect(titles()).toEqual(["Photo saved", "3 photos saved"]);
  });

  test("also if it's saved before its turn", async () => {
    const [finishOne, finishFirst] = [holdUp(), holdUp()];
    await startOne(1);
    await start([0, 1]);
    await finishOne();
    await finishFirst();
    expect(saved()).toBe(2);
    expect(last()[0]).toBe("2 photos saved");
  });

  test("but it's tried again if that failed", async () => {
    const finish = holdUp();
    await startOne(1);
    await start([0, 1]);
    await finish(new Error("No space"));
    // The one that failed, and both of the message.
    expect(saved()).toBe(3);
    expect(last()[0]).toBe("2 photos saved");
  });

  describe("as a message ends early", () => {
    /** Photo 5 is being saved alone, and nothing else gets an answer. */
    async function startOffline() {
      const finish = holdUp();
      await startOne(5);
      wrong = Object.fromEntries(ten.map((i) => [i, "offline"]));
      await start(ten);
      phone.download.mockClear();
      return finish;
    }

    test("one that's saved alone isn't among those to try again", async () => {
      const finish = await startOffline();
      // Nothing is reported before that's known.
      expect(alert).not.toHaveBeenCalled();
      await finish();
      expect(last()[0]).toBe("1 of 10 photos saved");
      expect(last()[1]).toContain("9 couldn’t be saved.");
      wrong = {};
      await press("Try again");
      expect(requested()).toEqual([3, 4, 6, 7, 8, 9, 0, 1, 2]);
      expect(last()[0]).toBe("10 photos saved");
      expect(saved()).toBe(10);
    });

    test("one that couldn't be saved alone either is", async () => {
      const finish = await startOffline();
      await finish(new Error("No space"));
      expect(last()[0]).toBe("Couldn’t save the photos");
      wrong = {};
      await press("Try again");
      expect(requested()).toEqual([3, 4, 5, 6, 7, 8, 9, 0, 1, 2]);
      expect(last()[0]).toBe("10 photos saved");
    });
  });

  test("one saved alone while the message waits for another counts too", async () => {
    wrong = { 0: "offline", 1: "offline", 2: "offline" };
    const finishLast = holdUp();
    await startOne(4);
    // Stops after the first three, and waits for the last.
    await start([0, 1, 2, 3, 4]);
    expect(alert).not.toHaveBeenCalled();
    // One that was skipped, one that failed, and one that ends after the last.
    await startOne(3);
    wrong = { 1: "offline", 2: "offline" };
    await startOne(0);
    wrong = {};
    const finishOther = holdUp();
    await startOne(1);
    await finishLast();
    expect(titles()).toEqual(["Photo saved", "Photo saved", "Photo saved"]);
    await finishOther();
    expect(last()).toEqual([
      "4 of 5 photos saved",
      "1 couldn’t be saved. Check your connection and free space, then try again.",
    ]);
    phone.download.mockClear();
    await press("Try again");
    expect(requested()).toEqual([2]);
    expect(last()[0]).toBe("5 photos saved");
    expect(saved()).toBe(5);
  });

  test("one that failed and was then saved alone isn't tried again", async () => {
    wrong = { 0: "response has status 502", 2: "response has status 502" };
    const finish = holdUp();
    await start([0, 1, 2]);
    wrong = { 2: "response has status 502" };
    await startOne(0);
    expect(last()[0]).toBe("Photo saved");
    await finish();
    expect(last()[0]).toBe("2 of 3 photos saved");
    phone.download.mockClear();
    wrong = {};
    await press("Try again");
    expect(requested()).toEqual([2]);
    expect(last()[0]).toBe("3 photos saved");
    // On purpose, all of them again.
    await saveAll([0, 1, 2]);
    expect(saved()).toBe(6);
  });
});

describe("a session that has ended", () => {
  /** Signs out while photos of m1 are saved, and in again. */
  async function replaceSession() {
    const ends: (() => void)[] = [];
    create.mockImplementation(() => new Promise<void>((done) => ends.push(done)));
    const start = () =>
      act(async () => {
        void hook.saveAll("m1", [0, 1], (position) => ({ path: path(position) }));
      });
    await start();
    session.abort();
    session = new AbortController();
    await act(async () => root.render(<Screen key="next" />));
    return { ends, start };
  }

  test("doesn't show or block anything in the next one", async () => {
    const { start } = await replaceSession();
    expect(hook.progressOf("m1")).toBe(undefined);
    expect(single.isSaving("m1/1")).toBe(false);
    await start();
    expect(alert).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(2);
  });

  test("doesn't end what the next one is saving when it ends late", async () => {
    const { ends, start } = await replaceSession();
    await start();
    await act(async () => ends[0]());
    expect(hook.progressOf("m1")).toEqual({ done: 0, total: 2 });
    expect(single.isSaving("m1/0")).toBe(true);
    // Still refused, so it isn't saved twice.
    await start();
    expect(last()[0]).toBe("Still saving these photos");
    await act(async () => ends[1]());
    await act(async () => ends[2]());
    expect(create).toHaveBeenCalledTimes(3);
    expect(last()[0]).toBe("2 photos saved");
  });
});

describe("without permission", () => {
  test("nothing is downloaded, it's said once, and works after Settings", async () => {
    ask.mockResolvedValue({ granted: false, canAskAgain: false });
    await saveAll();
    expect(phone.download).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(last()[0]).toBe("Photos not saved");
    expect(hook.progressOf("m1")).toBe(undefined);
    await press("Open Settings");
    expect(openSettings).toHaveBeenCalledTimes(1);
    ask.mockResolvedValue({ granted: true, canAskAgain: true });
    await saveAll();
    expect(last()[0]).toBe("10 photos saved");
  });

  test("a request that fails can be tried again", async () => {
    ask.mockRejectedValueOnce(new Error("no"));
    await saveAll([0, 1]);
    expect(last()[0]).toBe("Couldn’t save the photos");
    await press("Try again");
    expect(last()[0]).toBe("2 photos saved");
  });
});

test("signing out stops it without a word, and leaves no copy", async () => {
  create.mockImplementationOnce(async () => session.abort());
  await saveAll();
  expect(create).toHaveBeenCalledTimes(1);
  expect(requested()).toEqual([0]);
  expect(alert).not.toHaveBeenCalled();
  expect(downloads()).toEqual([]);
  expect(hook.progressOf("m1")).toBe(undefined);
});
