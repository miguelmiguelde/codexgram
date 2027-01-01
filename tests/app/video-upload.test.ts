import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { usePhotoUpload } from "@/feed/use-photo-upload";
import { errorMessage, isVideoRefused } from "@/errors";
import type { Photo } from "@/photos/picker";
import { clockLength } from "@/video/length";
import { dropCopy } from "@/video/local";
import type { Id } from "../../convex/_generated/dataModel";

const MB = 1024 * 1024;
const session = new AbortController();
const server = vi.hoisted(() => ({}) as Record<string, (args: any) => any>);
const phone = vi.hoisted(() => ({
  size: 5_000_000,
  exists: true,
  upload: null as unknown as (url: string, options: any) => Promise<object>,
  deleted: [] as string[],
}));
vi.mock("convex/react", () => {
  const call =
    (name: Parameters<typeof getFunctionName>[0]) => (args: object) =>
      server[getFunctionName(name)](args);
  return { useMutation: call, useAction: call };
});
vi.mock("@/session/client", () => ({ SessionEnded: class {} }));
vi.mock("@/session/ConvexSession", () => ({
  useSessionState: () => ({ signal: session.signal }),
}));
vi.mock("expo-file-system", () => ({
  UploadType: { MULTIPART: 1 },
  Paths: { cache: { uri: "file:///cache/" } },
  File: class {
    constructor(public uri: string) {}
    get exists() {
      return phone.exists;
    }
    get size() {
      return phone.size;
    }
    upload = (url: string, options: object) => phone.upload(url, options);
    delete = () => void phone.deleted.push(this.uri);
  },
}));

const video = {
  uri: "file:///cache/ImagePicker/a.mp4",
  width: 9,
  height: 16,
  type: "video",
  duration: 12_500,
} as Photo;
const id = "m1" as Id<"media">;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(phone, {
    size: 5_000_000,
    exists: true,
    upload: vi.fn(async () => ({ status: 200 })),
    deleted: [],
  });
  Object.assign(server, {
    "videos:authorize": vi.fn(async () => ({
      mediaId: id,
      url: "https://up/video/upload",
      fields: { eager: "x" },
    })),
    "media:authorizeUpload": vi.fn(async () => ({
      mediaId: id,
      url: "https://up/image/upload",
      fields: {},
    })),
    "media:abandon": vi.fn(async () => null),
    "media:verify": vi.fn(async () => null),
    "videos:verify": vi.fn(async () => ({ isReady: true })),
  });
});
afterEach(() => void vi.useRealTimers());

// It uses no state, so it doesn't need a component.
// eslint-disable-next-line react-hooks/rules-of-hooks
const uploads = () => usePhotoUpload();
const failure = (sent: Promise<unknown>): Promise<Error> =>
  sent.then(
    () => {
      throw new Error("It was sent");
    },
    (error) => error,
  );

describe("sending a video", () => {
  test("goes to the address for videos, as what it is", async () => {
    expect(await uploads().send(video, { purpose: "post" })).toBe(id);
    expect(server["videos:authorize"]).toHaveBeenCalledWith({
      duration: 12.5,
      size: 5_000_000,
    });
    expect(server["media:authorizeUpload"]).not.toHaveBeenCalled();
    expect(phone.upload).toHaveBeenCalledWith(
      "https://up/video/upload",
      expect.objectContaining({
        mimeType: "video/mp4",
        parameters: { eager: "x" },
      }),
    );
    expect(server["media:abandon"]).not.toHaveBeenCalled();
  });

  test.each([
    ["too long", { ...video, duration: 61_000 }, 5 * MB, "60 seconds"],
    ["too large", video, 101 * MB, "100 MB"],
  ])("one that's %s isn't sent at all", async (_, photo, size, problem) => {
    phone.size = size;
    const error = await failure(uploads().send(photo, { purpose: "post" }));
    expect(error.message).toContain(problem);
    expect(isVideoRefused(error)).toBe(true);
    expect(server["videos:authorize"]).not.toHaveBeenCalled();
  });

  test("what arrived of a cancelled one is removed", async () => {
    const cancel = new AbortController();
    phone.upload = vi.fn(
      (_, { signal }) =>
        new Promise<object>((_, reject) =>
          signal.addEventListener("abort", () => reject(new Error("stopped"))),
        ),
    );
    const sent = uploads().send(
      video,
      { purpose: "post" },
      undefined,
      cancel.signal,
    );
    await vi.waitFor(() => expect(phone.upload).toHaveBeenCalled());
    cancel.abort();
    await expect(sent).rejects.toThrow("stopped");
    expect(server["media:abandon"]).toHaveBeenCalledWith({ mediaIds: [id] });
  });

  test("so is one that Cloudinary refuses", async () => {
    phone.upload = vi.fn(async () => ({ status: 400 }));
    const error = await failure(uploads().send(video, { purpose: "post" }));
    expect(errorMessage(error)).toContain("This video can’t be used");
    expect(isVideoRefused(error)).toBe(true);
    expect(server["media:abandon"]).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["a busy Cloudinary", 503, ""],
    ["a used up quota", 420, ""],
    ["a slow upload", 400, '{"error":{"message":"Stale request - reported"}}'],
  ])("%s isn't a refusal", async (_, status, body) => {
    phone.upload = vi.fn(async () => ({ status, body }));
    const error = await failure(uploads().send(video, { purpose: "post" }));
    expect(errorMessage(error)).toContain("Please try again");
    expect(isVideoRefused(error)).toBe(false);
  });

  test("one that's gone from the phone can only be chosen again", async () => {
    phone.exists = false;
    const error = await failure(uploads().send(video, { purpose: "post" }));
    expect(errorMessage(error)).toContain("choose it again");
    expect(isVideoRefused(error)).toBe(true);
  });

  test("a photo goes the way it did", async () => {
    const photo = { ...video, uri: "file:///a.jpg", type: "image" } as Photo;
    await uploads().send(photo, { purpose: "post" });
    expect(server["media:authorizeUpload"]).toHaveBeenCalledWith({
      purpose: "post",
    });
    await uploads().verify(id, photo);
    expect(server["media:verify"]).toHaveBeenCalledWith({ mediaId: id });
    expect(server["videos:verify"]).not.toHaveBeenCalled();
  });
});

describe("waiting for the conversion", () => {
  const check = () => server["videos:verify"] as ReturnType<typeof vi.fn>;

  test("asks until it's ready", async () => {
    for (let i = 0; i < 3; i++)
      check().mockResolvedValueOnce({ isReady: false });
    const done = vi.fn();
    uploads().verify(id, video).then(done);
    await vi.advanceTimersByTimeAsync(4000);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(done).toHaveBeenCalled();
    expect(check()).toHaveBeenCalledTimes(4);
  });

  test("a lost connection isn't the end, but what the server says is", async () => {
    check()
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce({ isReady: false })
      .mockRejectedValueOnce(new ConvexError("This video can’t be used."));
    const waited = expect(uploads().verify(id, video)).rejects.toThrow(
      "can’t be used",
    );
    await vi.advanceTimersByTimeAsync(20_000);
    await waited;
    expect(check()).toHaveBeenCalledTimes(3);
  });

  test("without any connection it gives up, to be tried again", async () => {
    check().mockRejectedValue(new Error("Connection lost"));
    const waited = expect(uploads().verify(id, video)).rejects.toThrow("lost");
    await vi.advanceTimersByTimeAsync(60_000);
    await waited;
  });

  test("stops asking once it's cancelled", async () => {
    check().mockResolvedValue({ isReady: false });
    const cancel = new AbortController();
    const waited = expect(
      uploads().verify(id, video, cancel.signal),
    ).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(3000);
    cancel.abort();
    await waited;
    const { length } = check().mock.calls;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(check()).toHaveBeenCalledTimes(length);
  });
});

test("only this app's own copies of videos are deleted", () => {
  dropCopy(video);
  dropCopy({ ...video, type: "image" });
  dropCopy({ ...video, uri: "file:///gallery/mine.mp4" });
  expect(phone.deleted).toEqual([video.uri]);
});

test("a length reads like on a clock", () => {
  expect([0, 6.6, 12.5, 59.7].map(clockLength)).toEqual([
    "0:00",
    "0:07",
    "0:13",
    "1:00",
  ]);
});
