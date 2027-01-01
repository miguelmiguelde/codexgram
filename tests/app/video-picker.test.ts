import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  pickMedia,
  recordVideo,
  recoverPhoto,
  type Photo,
  type PickerPurpose,
} from "@/photos/picker";
import { claimPlayback, levels } from "@/video/playback";
import { endProcess, phone, resetPhone } from "./phone";

/** Each is read at once, unless a test keeps it open. */
const alert = vi.hoisted(() =>
  vi.fn((...[, , buttons]: [string, string, { onPress: () => void }[]]) =>
    buttons[0].onPress(),
  ),
);
const launched = vi.hoisted(() => vi.fn());
vi.mock("@/alert", () => ({ Alert: { alert } }));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Linking: {},
}));
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
vi.mock("expo-image-picker", async () => {
  const { imagePicker } = await import("./phone");
  return {
    ...imagePicker,
    VideoExportPreset: { H264_1280x720: 6 },
    launchImageLibraryAsync: (options: object) => {
      launched(options);
      return imagePicker.launchImageLibraryAsync();
    },
    launchCameraAsync: (options: object) => {
      launched(options);
      return imagePicker.launchCameraAsync();
    },
  };
});
vi.mock("expo-image", () => ({
  Image: {
    loadAsync: async () => {
      throw new Error("Not an image");
    },
  },
}));

const story: PickerPurpose = { kind: "story", userId: "u1" };
const asset = (name: string, more: Partial<Photo> = {}) =>
  ({
    uri: `file:///cache/ImagePicker/${name}`,
    width: 9,
    height: 16,
    type: "video",
    duration: 10_000,
    fileSize: 5_000_000,
    ...more,
  }) as Photo;

beforeEach(() => {
  resetPhone();
  vi.clearAllMocks();
});

describe("choosing videos", () => {
  test("removes rejected copies, preserving originals, photos and accepted URIs", async () => {
    const good = asset("good.mp4");
    const photo = asset("keep.jpg", { type: "image" });
    const long = asset("long.mp4", { duration: 61_000 });
    const large = asset("large.mov", { fileSize: 110_000_000 });
    const original = { ...long, uri: "file:///gallery/movie.mp4" };
    const other = { ...long, uri: "file:///cache-other/a.mp4" };
    const recorded = asset("recorded.mp4", { duration: 70_000 });
    const assets = [
      good,
      photo,
      long,
      large,
      original,
      other,
      { ...long, uri: good.uri },
    ];
    for (const { uri } of [...assets, recorded])
      phone.files.set(uri, { text: "copy", modifiedAt: Date.now() });
    phone.gallery.mockResolvedValue({ assets });
    expect(await pickMedia(story, 10)).toEqual([good, photo]);
    phone.camera.mockResolvedValue({ assets: [recorded] });
    expect(await recordVideo(story)).toBeUndefined();
    expect([...phone.files.keys()].sort()).toEqual(
      [good.uri, photo.uri, original.uri, other.uri].sort(),
    );
  });

  test("those that are too long or too large are left out, and it says why", async () => {
    const good = asset("good.mp4", { duration: 60_300 });
    const photo = asset("a.jpg", { type: "image", duration: null });
    const assets = [
      good,
      asset("long.mp4", { duration: 61_000 }),
      photo,
      asset("large.mp4", { fileSize: 101 * 1024 * 1024 }),
    ];
    phone.gallery.mockResolvedValue({ assets });
    expect(await pickMedia(story, 10)).toEqual([good, photo]);
    expect(launched.mock.lastCall![0]).toMatchObject({
      mediaTypes: ["images", "videos"],
      selectionLimit: 10,
    });
    expect(alert).toHaveBeenCalledExactlyOnceWith(
      "2 videos weren’t added",
      expect.stringContaining("60 seconds"),
      expect.anything(),
      expect.anything(),
    );
  });

  test("nothing opens on top of what it says", async () => {
    const good = asset("good.mp4");
    phone.gallery.mockResolvedValue({
      assets: [good, asset("long.mp4", { duration: 61_000 })],
    });
    let read!: () => void;
    alert.mockImplementationOnce((_title, _text, [{ onPress }]) => {
      read = onPress;
    });
    const done = vi.fn();
    const chosen = pickMedia(story, 10).then(done);
    await vi.waitFor(() => expect(alert).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).not.toHaveBeenCalled();
    read();
    await chosen;
    expect(done).toHaveBeenCalledWith([good]);
  });

  test("the camera is told to stop after a minute", async () => {
    const video = asset("new.mp4");
    phone.camera.mockResolvedValue({ assets: [video] });
    expect(await recordVideo(story)).toEqual(video);
    expect(launched.mock.lastCall![0]).toMatchObject({
      mediaTypes: ["videos"],
      videoMaxDuration: 60,
    });
    // Some cameras don't listen.
    phone.camera.mockResolvedValue({
      assets: [asset("new.mp4", { duration: 90_000 })],
    });
    expect(await recordVideo(story)).toBe(undefined);
    expect(alert.mock.lastCall![0]).toBe("Your video wasn’t added");
  });

  test("nothing plays while the gallery is open", async () => {
    let close!: (result: object) => void;
    phone.gallery.mockReturnValue(new Promise((resolve) => (close = resolve)));
    const [start, stop] = [vi.fn(), vi.fn()];
    const end = claimPlayback(levels.screen, { start, stop });
    const chosen = pickMedia(story, 1);
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    close({ canceled: true });
    await chosen;
    expect(start).toHaveBeenCalledTimes(2);
    end();
  });
});

test("a video recorded just before Android closed the app isn't lost", async () => {
  void recordVideo(story);
  await vi.waitFor(() => expect(phone.camera).toHaveBeenCalled());
  const { uri } = asset("recorded.mp4");
  phone.files.set(uri, { text: "a video", modifiedAt: Date.now() });
  endProcess();
  vi.resetModules();
  const restarted = await import("@/photos/picker");
  const found = await restarted.recoverPhoto("u1");
  expect(found).toMatchObject({
    purpose: story,
    photos: [{ uri, type: "video", duration: 12_000 }],
  });
  expect(typeof recoverPhoto).toBe("function");
});
