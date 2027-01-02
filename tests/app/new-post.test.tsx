// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forgetAlerts } from "@/alert";
import { FeedSessionProvider, useFeedSession } from "@/feed/FeedSession";
import { takePhoto, type Photo } from "@/photos/picker";
import { players } from "./expo-video";
import { phone, photo, resetPhone } from "./phone";

/** The real menu, picker, preview and queue. Only the phone is made up. */
const platform = vi.hoisted(() => ({ OS: "ios" }));
const openSettings = vi.hoisted(() => vi.fn());
const alert = vi.fn();
/** What the gallery or camera was opened with. */
const launched = vi.hoisted(() => vi.fn());
/** Whether the phone is too busy to open a photo. */
const cannotLoad = vi.hoisted(() => ({ value: false }));
const permission = vi.hoisted(() => vi.fn());
const app = vi.hoisted(() => ({
  currentState: "active",
  listeners: new Set<(state: string) => void>(),
  addEventListener(_: string, listener: (state: string) => void) {
    app.listeners.add(listener);
    return { remove: () => void app.listeners.delete(listener) };
  },
}));
vi.mock("react-native", async () => ({
  ...(await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
    platform,
    appState: app,
  }),
  StyleSheet: { create: (styles: object) => styles, absoluteFill: {} },
  Linking: { openSettings },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
vi.mock("expo-image-picker", async () => {
  const { imagePicker } = await import("./phone");
  return {
    ...imagePicker,
    VideoExportPreset: { H264_1280x720: 6 },
    requestCameraPermissionsAsync: () => permission(),
    launchImageLibraryAsync: (options: object) => {
      launched("gallery", options);
      return phone.gallery();
    },
    launchCameraAsync: (options: object) => {
      launched("camera", options);
      return phone.camera();
    },
  };
});
vi.mock("expo-image", () => ({
  Image: Object.assign(
    ({ testID, source }: { testID?: string; source?: unknown }) => (
      <div
        data-testid={testID}
        data-source={typeof source === "string" ? source : undefined}
      />
    ),
    {
      loadAsync: async (from: string | { uri: string }) => {
        const uri = typeof from === "string" ? from : from.uri;
        if (!phone.files.has(uri) || cannotLoad.value)
          throw new Error("Can't be read");
        if (uri.endsWith(".mp4")) throw new Error("Not an image");
        return { width: 3, height: 2 };
      },
    },
  ),
}));
vi.mock("react-native-reanimated", async () => ({
  default: { View: (await import("react-native")).View },
  Easing: {},
  ReduceMotion: {},
  cancelAnimation: () => {},
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
  useSharedValue: () => ({ get: () => 0, set: () => {} }),
  withTiming: () => 0,
}));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
const navigate = vi.fn();
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  router: { navigate: (to: unknown) => navigate(to) },
}));
vi.mock("@/session/ConvexSession", () => {
  const session = { photoToken: { peek: () => "token" } };
  return { useSessionState: () => session };
});
const user = { id: "u1" };
vi.mock("@clerk/expo", () => ({ useUser: () => ({ user }) }));
let me: object;
const create = vi.fn();
const page = { results: [], status: "Exhausted", loadMore: () => {} };
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: () => me,
  usePaginatedQuery: () => page,
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(mutation) === "posts:create" ? create : async () => null,
  useConvex: () => ({ query: async () => me }),
}));
vi.mock("convex-helpers/react", () => ({ usePaginatedQuery: () => page }));
/** Has tests of its own. See video-upload.test.ts. */
const send = vi.fn();
const verify = vi.fn();
vi.mock("@/feed/use-photo-upload", () => ({
  usePhotoUpload: () => ({ send, verify }),
}));

const clip = (name: string, more: Partial<Photo> = {}) => {
  const { uri } = photo(name);
  return {
    uri,
    width: 9,
    height: 16,
    type: "video",
    duration: 10_000,
    ...more,
  };
};
const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
/** Long enough for what's read from the phone. */
const settle = () =>
  vi.isFakeTimers()
    ? vi.advanceTimersByTimeAsync(20)
    : new Promise((resolve) => setTimeout(resolve, 20));
/** Ends with everything the tap leads to, also what's read from the phone. */
const tap = (testID: string) =>
  act(async () => {
    find(testID)!.click();
    await settle();
  });
const labels = () =>
  ["post-camera", "post-record", "post-gallery", "menu-cancel"].flatMap(
    (testID) => find(testID)?.textContent ?? [],
  );
const onShared = vi.fn();
function NewPost() {
  const { createPost, uploads, retry } = useFeedSession();
  return (
    <>
      <i data-testid="new-post" onClick={() => createPost(onShared)} />
      {uploads.map(({ key }) => (
        <i key={key} data-testid="retry" onClick={() => retry(key)} />
      ))}
    </>
  );
}
/** Nothing opens on iOS until the menu is out of the way. */
async function choose(testID: string) {
  await tap("new-post");
  await tap(testID);
  if (platform.OS !== "ios") return;
  expect(launched).not.toHaveBeenCalled();
  await tap("modal-gone");
}
/** The app is still there, and another post can be made. */
async function isReady() {
  expect(find("share-post")).toBe(null);
  expect(send).not.toHaveBeenCalled();
  await tap("new-post");
  expect(find("post-camera")).not.toBe(null);
}

let root: { render: (node: ReactNode) => void; unmount: () => void };
const start = () =>
  act(async () => {
    root.render(
      <FeedSessionProvider>
        <NewPost />
      </FeedSessionProvider>,
    );
    await settle();
  });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetPhone();
  vi.clearAllMocks();
  me = { id: "p1", username: "ana", hasVideos: true };
  permission.mockReset().mockResolvedValue({ granted: true });
  send.mockReset().mockResolvedValue("media1");
  verify.mockReset().mockResolvedValue(null);
  create.mockReset().mockResolvedValue("post1");
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  forgetAlerts();
  vi.useRealTimers();
  cannotLoad.value = false;
  vi.unstubAllGlobals();
});

describe.each(["ios", "android"])("New post on %s", (os) => {
  beforeEach(async () => {
    platform.OS = os;
    await start();
  });

  test("offers the camera, a video, the gallery and a way out", async () => {
    await tap("new-post");
    expect(labels()).toEqual([
      "Take a photo",
      "Record a video",
      "Choose from gallery",
      "Cancel",
    ]);
    expect(launched).not.toHaveBeenCalled();
  });

  test.each(["menu-cancel", "menu-outside", "modal-back"])(
    "%s opens nothing",
    async (how) => {
      await tap("new-post");
      await tap(how);
      if (os === "ios") await tap("modal-gone");
      expect(find("modal")).toBe(null);
      expect(permission).not.toHaveBeenCalled();
      expect(launched).not.toHaveBeenCalled();
      await isReady();
    },
  );

  test("a photo from the camera is shown first, and shared once", async () => {
    const taken = photo("taken");
    phone.camera.mockResolvedValue({ assets: [taken] });
    await choose("post-camera");
    expect(launched.mock.calls).toEqual([
      ["camera", expect.objectContaining({ mediaTypes: ["images"] })],
    ]);
    expect(find("post-photo")!.dataset.source).toBe(taken.uri);
    expect(send).not.toHaveBeenCalled();
    await act(async () => {
      const share = find("share-post")!;
      share.click();
      share.click();
    });
    expect(find("post-photo")).toBe(null);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0].slice(0, 2)).toEqual([
      taken,
      { purpose: "post" },
    ]);
    expect(create.mock.calls).toEqual([[{ mediaId: "media1", caption: "" }]]);
    expect(navigate).toHaveBeenCalledWith("/home");
    expect(onShared).toHaveBeenCalledTimes(1);
  });

  test("a recorded video can be played before it's shared", async () => {
    const recorded = clip("recorded");
    phone.camera.mockResolvedValue({ assets: [recorded] });
    await choose("post-record");
    // The phone's own camera records the sound, and stops after a minute.
    expect(launched.mock.calls).toEqual([
      [
        "camera",
        expect.objectContaining({
          mediaTypes: ["videos"],
          videoMaxDuration: 60,
        }),
      ],
    ]);
    expect(find("post-photo")).toBe(null);
    expect(find("post-video")).not.toBe(null);
    expect(find("post-video-sound")).not.toBe(null);
    await tap("post-video");
    expect(players.some(({ source }) => source?.uri === recorded.uri)).toBe(
      true,
    );
    await tap("share-post");
    expect(send.mock.calls[0][0]).toBe(recorded);
    expect(verify.mock.calls[0].slice(0, 2)).toEqual(["media1", recorded]);
    expect(create).toHaveBeenCalledTimes(1);
    // The phone's copy isn't needed any more.
    expect(phone.files.has(recorded.uri)).toBe(false);
  });

  test.each([
    ["long", { duration: 61_000 }, "60 seconds"],
    ["large", { fileSize: 101 * 1024 * 1024 }, "100 MB"],
  ])("a video that's too %s is refused, from either", async (_, more, why) => {
    for (const from of ["post-record", "post-gallery"]) {
      launched.mockClear();
      const assets = [clip("big", more)];
      phone.camera.mockResolvedValue({ assets });
      phone.gallery.mockResolvedValue({ assets });
      await choose(from);
      const [title, text, buttons] = alert.mock.lastCall!;
      expect(title).toBe("Your video wasn’t added");
      expect(text).toContain(why);
      await act(async () => buttons[0].onPress());
      expect(find("share-post")).toBe(null);
      expect(phone.files.has(assets[0].uri)).toBe(false);
    }
    await isReady();
  });

  test("the gallery has one photo or video to choose", async () => {
    for (const chosen of [photo("a"), clip("b")]) {
      launched.mockClear();
      phone.gallery.mockResolvedValue({ assets: [chosen] });
      await choose("post-gallery");
      const [from, options] = launched.mock.lastCall!;
      expect(from).toBe("gallery");
      expect(options.mediaTypes).toEqual(["images", "videos"]);
      expect(options.allowsMultipleSelection).toBeFalsy();
      await tap("share-post");
      expect(send.mock.lastCall![0]).toBe(chosen);
    }
    // It needs no access to the camera.
    expect(permission).not.toHaveBeenCalled();
  });

  test.each(["post-camera", "post-record", "post-gallery"])(
    "closing what %s opens changes nothing",
    async (from) => {
      phone.camera.mockResolvedValue({ canceled: true, assets: null });
      phone.gallery.mockResolvedValue({ canceled: true, assets: null });
      await choose(from);
      expect(launched).toHaveBeenCalledTimes(1);
      expect(alert).not.toHaveBeenCalled();
      await isReady();
    },
  );

  test.each([
    ["post-camera", "take photos"],
    ["post-record", "record videos"],
  ])(
    "without access to the camera, %s leads to Settings",
    async (from, what) => {
      permission.mockResolvedValue({ granted: false, canAskAgain: false });
      await choose(from);
      expect(launched).not.toHaveBeenCalled();
      const [title, text, buttons] = alert.mock.lastCall!;
      expect(title).toBe("Camera access is off");
      expect(text).toContain(what);
      expect(buttons[1].text).toBe("Open Settings");
      await act(async () => buttons[1].onPress());
      expect(openSettings).toHaveBeenCalledTimes(1);
      await isReady();
    },
  );

  test("declining just now needs no dialog on top", async () => {
    permission.mockResolvedValue({ granted: false, canAskAgain: true });
    await choose("post-camera");
    expect(launched).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    await isReady();
  });

  test.each(["post-camera", "post-record"])(
    "a camera that fails says so, for %s",
    async (from) => {
      phone.camera.mockRejectedValue(new Error("Camera not available"));
      await choose(from);
      expect(alert.mock.lastCall![0]).toMatch(
        /^Your (photo|video) wasn’t added$/,
      );
      await isReady();
    },
  );

  test("closing the preview shares nothing, and drops a video's copy", async () => {
    const recorded = clip("recorded");
    phone.camera.mockResolvedValue({ assets: [recorded] });
    await choose("post-record");
    await tap("modal-back");
    expect(phone.files.has(recorded.uri)).toBe(false);
    await isReady();
  });

  test("two quick taps open the camera once", async () => {
    phone.camera.mockResolvedValue({ canceled: true, assets: null });
    await tap("new-post");
    await act(async () => {
      const camera = find("post-camera")!;
      camera.click();
      camera.click();
    });
    if (os === "ios") await tap("modal-gone");
    await isReady();
    expect(launched).toHaveBeenCalledTimes(1);
  });
});

test.each(["ios", "android"])(
  "a backend from before videos only takes photos (%s)",
  async (os) => {
    platform.OS = os;
    me = { id: "p1", username: "ana" };
    await start();
    await tap("new-post");
    expect(labels()).toEqual(["Take a photo", "Choose from gallery", "Cancel"]);
    await tap("menu-cancel");
    if (os === "ios") await tap("modal-gone");
    const chosen = photo("a");
    phone.gallery.mockResolvedValue({ assets: [chosen] });
    await choose("post-gallery");
    expect(launched.mock.lastCall![1].mediaTypes).toEqual(["images"]);
    expect(find("post-photo")!.dataset.source).toBe(chosen.uri);
  },
);

test.each(["photo", "video"] as const)(
  "a %s from just before Android closed the app opens in the preview",
  async (kind) => {
    platform.OS = "android";
    vi.resetModules();
    const before = await import("@/photos/picker");
    void before.takePhoto({ kind: "post", userId: "u1" }, undefined, kind);
    await vi.waitFor(() => expect(phone.camera).toHaveBeenCalled());
    const uri = `file:///cache/ImagePicker/new.${kind === "video" ? "mp4" : "jpg"}`;
    phone.files.set(uri, { text: "new", modifiedAt: Date.now() });
    await start();
    await act(() =>
      vi.waitFor(() => expect(find("share-post")).not.toBe(null)),
    );
    if (kind === "photo") expect(find("post-photo")!.dataset.source).toBe(uri);
    else expect(find("post-video")).not.toBe(null);
    await tap("share-post");
    expect(send.mock.calls[0][0]).toMatchObject({ uri });
  },
);

/**
 * Android brings the app back before the camera has answered, so a recovery
 * finds the capture first. Then the camera's answer still comes.
 */
describe.each(["photo", "video"] as const)("a %s answered late", (kind) => {
  const folder = "file:///cache/ImagePicker";
  const type = kind === "video" ? "mp4" : "jpg";
  const preview = `post-${kind}`;
  const put = (uri: string, text: string) =>
    phone.files.set(uri, { text, modifiedAt: Date.now() });
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  async function turn(state: string) {
    await act(async () => {
      app.currentState = state;
      app.listeners.forEach((listener) => listener(state));
    });
  }
  /**
   * Opens the camera and leaves its file, as Expo does. That one is deleted once
   * the camera answers, with a copy of it.
   */
  async function capture(name: string) {
    let answer!: (result: object) => void;
    let fail!: (error: Error) => void;
    phone.camera.mockReturnValue(
      new Promise((resolve, reject) => {
        answer = resolve;
        fail = reject;
      }),
    );
    await tap("new-post");
    await tap(kind === "video" ? "post-record" : "post-camera");
    const original = `${folder}/${name}.${type}`;
    put(original, name);
    const copy = `${folder}/${name}-copy.${type}`;
    return {
      copy,
      answer: (more: Partial<Photo> = {}) =>
        act(async () => {
          put(copy, name);
          phone.files.delete(original);
          const asset =
            kind === "video"
              ? { ...clip(name), ...more, uri: copy }
              : { ...photo(name), uri: copy };
          answer({ assets: [asset] });
          await settle();
        }),
      /** Closed without a picture, as far as the camera says. */
      cancel: () =>
        act(async () => {
          phone.files.delete(original);
          answer({ canceled: true, assets: null });
          await settle();
        }),
      fail: () =>
        act(async () => {
          phone.files.delete(original);
          fail(new Error("Failed to read a file"));
          await settle();
        }),
    };
  }
  /** The app comes to the front, and the recovery has waited long enough. */
  async function comeBack() {
    await turn("background");
    await turn("active");
    await pass(2100);
  }
  /** What was in each file when it was sent. */
  let sent: (string | undefined)[];
  const textOf = (one: Photo) => phone.files.get(one.uri)?.text;
  /** Nothing opens, however often the app comes back. */
  async function staysClosed() {
    for (let times = 0; times < 2; times++) {
      await comeBack();
      await pass(60_000);
      expect(find("share-post")).toBe(null);
    }
    expect(alert).not.toHaveBeenCalled();
  }
  beforeEach(async () => {
    vi.useFakeTimers();
    platform.OS = "android";
    app.currentState = "active";
    sent = [];
    send.mockImplementation(async (one: Photo) => {
      sent.push(textOf(one));
      return "media1";
    });
    await start();
  });

  test.each([
    ["close", 0],
    ["share-post", 1],
  ])("doesn't open again after %s", async (how, posts) => {
    const late = await capture("one");
    await comeBack();
    expect(find(preview)).not.toBe(null);
    await tap(how === "close" ? "modal-back" : how);
    expect(find("share-post")).toBe(null);
    await late.answer();
    expect(find("share-post")).toBe(null);
    await staysClosed();
    expect(sent).toEqual(posts ? ["one"] : []);
    expect(create).toHaveBeenCalledTimes(posts);
    // Nothing of a video stays behind.
    if (kind === "video") expect(phone.files.has(late.copy)).toBe(false);
  });

  test("leaves an open preview as it is, which can still be shared", async () => {
    const late = await capture("one");
    await comeBack();
    const before = find(preview);
    const shown = before!.dataset.source;
    await late.answer();
    expect(find(preview)).toBe(before);
    expect(find(preview)!.dataset.source).toBe(shown);
    await tap("share-post");
    expect(sent).toEqual(["one"]);
    await staysClosed();
    expect(create).toHaveBeenCalledTimes(1);
  });

  test("doesn't take the file of an upload that's tried again", async () => {
    const late = await capture("one");
    await comeBack();
    send.mockRejectedValueOnce(new Error("No connection"));
    await tap("share-post");
    expect(create).not.toHaveBeenCalled();
    await late.answer();
    expect(find("share-post")).toBe(null);
    await tap("retry");
    expect(sent).toEqual(["one"]);
    expect(create).toHaveBeenCalledTimes(1);
    await staysClosed();
  });

  test("says nothing if the camera fails after all", async () => {
    const late = await capture("one");
    await comeBack();
    await late.fail();
    expect(alert).not.toHaveBeenCalled();
    await tap("share-post");
    expect(sent).toEqual(["one"]);
    await staysClosed();
  });

  test.each(["before", "after"])(
    "a new capture, started %s the answer, opens as usual",
    async (when) => {
      const late = await capture("one");
      await comeBack();
      await tap("modal-back");
      if (when === "after") await late.answer();
      const next = await capture("two");
      if (when === "before") await late.answer();
      expect(find("share-post")).toBe(null);
      await next.answer();
      expect(find(preview)).not.toBe(null);
      await tap("share-post");
      expect(sent).toEqual(["two"]);
      await staysClosed();
      expect(create).toHaveBeenCalledTimes(1);
    },
  );

  test("opens if the recovery couldn't read it, and isn't recovered later", async () => {
    const late = await capture("one");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    if (kind === "photo") cannotLoad.value = true;
    else phone.fails = (what, name) => what === "write" && /^rec/.test(name);
    await comeBack();
    expect(find("share-post")).toBe(null);
    cannotLoad.value = false;
    phone.fails = undefined;
    await late.answer();
    expect(find(preview)).not.toBe(null);
    await tap("modal-back");
    await staysClosed();
    expect(send).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  /**
   * The recovery has its own copy by then, but can't tell what it has to
   * return: the list of those can't be read.
   */
  async function failToRecover() {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    put(
      "file:///cache/chat-recovered.json",
      JSON.stringify({ number: 1, isChecked: true, list: [] }),
    );
    phone.fails = (what, name) =>
      what === "read" && name.startsWith("chat-recovered");
    await comeBack();
    expect(find("share-post")).toBe(null);
    expect(copies()).toHaveLength(1);
    warn.mockClear();
    return () => {
      phone.fails = undefined;
      warn.mockRestore();
    };
  }
  /** Those a recovery made. Of photos, they're left to the phone. */
  const copies = () =>
    [...phone.files.keys()].filter((uri) => uri.includes("/recovered-"));
  const noCopies = () => {
    if (kind === "video") expect(copies()).toEqual([]);
  };

  test.each(["close", "share-post"])(
    "a failed recovery leaves no copy after %s",
    async (how) => {
      const late = await capture("one");
      const recoverAgain = await failToRecover();
      recoverAgain();
      await late.answer();
      noCopies();
      expect(find(preview)).not.toBe(null);
      expect(phone.files.has(late.copy)).toBe(true);
      if (how === "share-post") {
        send.mockRejectedValueOnce(new Error("No connection"));
        await tap(how);
        await comeBack();
        expect(phone.files.has(late.copy)).toBe(true);
        await tap("retry");
        expect(sent).toEqual(["one"]);
      } else await tap("modal-back");
      await staysClosed();
      expect(create).toHaveBeenCalledTimes(how === "share-post" ? 1 : 0);
      if (kind === "video") expect(phone.files.has(late.copy)).toBe(false);
    },
  );

  test("its copy goes later if the phone can't tell yet whether it's used", async () => {
    const late = await capture("one");
    const recoverAgain = await failToRecover();
    await late.answer();
    expect(copies()).toHaveLength(1);
    await tap("modal-back");
    recoverAgain();
    await staysClosed();
    noCopies();
  });

  test("its copy stays for a recovery that's tried again", async () => {
    const late = await capture("one");
    const recoverAgain = await failToRecover();
    const [copy] = copies();
    recoverAgain();
    await pass(60_000);
    expect(find(preview)).not.toBe(null);
    await late.answer();
    expect(copies()).toEqual([copy]);
    send.mockRejectedValueOnce(new Error("No connection"));
    await tap("share-post");
    await comeBack();
    expect(copies()).toEqual([copy]);
    await tap("retry");
    expect(sent).toEqual(["one"]);
    await staysClosed();
    expect(create).toHaveBeenCalledTimes(1);
    noCopies();
  });

  test.each(["before", "after"])(
    "a capture after a failed recovery, started %s the answer, is the only one left",
    async (when) => {
      const late = await capture("one");
      const recoverAgain = await failToRecover();
      recoverAgain();
      if (when === "after") {
        await late.answer();
        await tap("modal-back");
      }
      const next = await capture("two");
      if (when === "before") {
        await late.answer();
        await tap("modal-back");
      }
      // This one is recovered, while the first is cleaned up.
      await comeBack();
      expect(find(preview)).not.toBe(null);
      await next.answer();
      if (kind === "video") expect(copies()).toHaveLength(1);
      await tap("share-post");
      expect(sent).toEqual(["two"]);
      await staysClosed();
      expect(create).toHaveBeenCalledTimes(1);
      noCopies();
    },
  );

  describe.each(["cancel", "fail"] as const)("then a camera's %s", (how) => {
    /** Says so if it failed, and only then. */
    async function dismissAlert() {
      expect(alert).toHaveBeenCalledTimes(how === "fail" ? 1 : 0);
      if (how === "fail")
        await act(async () => alert.mock.lastCall![2]?.[0]?.onPress?.());
      forgetAlerts();
      alert.mockClear();
    }

    test.each(["before", "after"])(
      "leaves no copy once the phone can read again, %s it",
      async (when) => {
        const late = await capture("one");
        const recoverAgain = await failToRecover();
        if (when === "before") recoverAgain();
        await late[how]();
        await dismissAlert();
        if (when === "after") {
          // It can't be told yet whether it's used.
          expect(copies()).toHaveLength(1);
          recoverAgain();
          // By itself, while the app stays open.
          await pass(60_000);
        }
        noCopies();
        await staysClosed();
        expect(send).not.toHaveBeenCalled();
      },
    );

    test.each(["before", "after"])(
      "a capture started %s it is posted, and no copy is left",
      async (when) => {
        const late = await capture("one");
        const recoverAgain = await failToRecover();
        recoverAgain();
        if (when === "after") {
          await late[how]();
          await dismissAlert();
        }
        const next = await capture("two");
        if (when === "before") {
          await late[how]();
          await dismissAlert();
        }
        await comeBack();
        expect(find(preview)).not.toBe(null);
        if (kind === "video") expect(copies()).toHaveLength(1);
        await next.answer();
        send.mockRejectedValueOnce(new Error("No connection"));
        await tap("share-post");
        await comeBack();
        if (kind === "video") expect(copies()).toHaveLength(1);
        await tap("retry");
        expect(sent).toEqual(["two"]);
        await staysClosed();
        expect(create).toHaveBeenCalledTimes(1);
        noCopies();
      },
    );

    test("a capture that's listed already is still recovered", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const late = await capture("one");
      // It's stored and read back, and only then can't be read any more.
      let reads = 0;
      phone.fails = (what, name) =>
        what === "read" && name.startsWith("chat-recovered") && ++reads > 1;
      await comeBack();
      expect(find("share-post")).toBe(null);
      const [copy] = copies();
      await late[how]();
      await dismissAlert();
      phone.fails = undefined;
      warn.mockRestore();
      await pass(60_000);
      expect(find(preview)).not.toBe(null);
      expect(copies()).toEqual([copy]);
      await tap("share-post");
      expect(sent).toEqual(["one"]);
      await staysClosed();
      noCopies();
    });
  });

  test("its copy stays while the camera hasn't answered", async () => {
    const late = await capture("one");
    const recoverAgain = await failToRecover();
    const [copy] = copies();
    const { modifiedAt } = phone.files.get(copy)!;
    await pass(30_000);
    recoverAgain();
    await pass(60_000);
    expect(find(preview)).not.toBe(null);
    // The same one, not made again.
    expect(phone.files.get(copy)!.modifiedAt).toBe(modifiedAt);
    await late.cancel();
    await tap("share-post");
    expect(sent).toEqual(["one"]);
    await staysClosed();
    noCopies();
  });

  test("a restart deletes a copy that was cut short, and recovers the capture", async () => {
    await act(async () => root.unmount());
    vi.resetModules();
    const before = await import("@/photos/picker");
    void before.takePhoto({ kind: "post", userId: "u1" }, undefined, kind);
    await vi.waitFor(() => expect(phone.camera).toHaveBeenCalled());
    const { choice } = JSON.parse(phone.secure.get("photo-picker-purpose")!);
    const copy = `recovered-${choice.replace(/\W/g, "-")}.${type}`;
    put(`${folder}/${copy}`, "o");
    await pass(1);
    put(`${folder}/one.${type}`, "one");
    vi.resetModules();
    const now = await import("@/photos/picker");
    const found = await now.recoverPhoto("u1", null, new Set());
    expect(found?.photos[0].uri).toBe(`${folder}/one.${type}`);
    noCopies();
  });

  test("a restart keeps the copy of a preview that wasn't finished with", async () => {
    await capture("one");
    await comeBack();
    expect(find(preview)).not.toBe(null);
    const [copy] = copies();
    await act(async () => root.unmount());
    vi.resetModules();
    const now = await import("@/photos/picker");
    const found = await now.recoverPhoto("u1", null, new Set());
    expect(found?.photos[0].uri).toBe(copy);
    expect(copies()).toEqual([copy]);
  });

  test("still reaches a story, as before", async () => {
    let answer!: (result: object) => void;
    phone.camera.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const taken = takePhoto({ kind: "story", userId: "u1" }, undefined, kind);
    await pass(20);
    const uri = `${folder}/story.${type}`;
    put(uri, "story");
    await comeBack();
    expect(find("share-post")).toBe(null);
    const asset = { uri, width: 3, height: 2 };
    answer({ assets: [asset] });
    await pass(20);
    expect(await taken).toBe(asset);
    expect(phone.files.has(uri)).toBe(true);
  });
});
