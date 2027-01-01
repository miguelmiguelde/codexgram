import { ConvexError } from "convex/values";
import { describe, expect, test, vi } from "vitest";
import { PublishQueue } from "@/feed/publish-queue";
import type { Photo } from "@/photos/picker";
import type { Id } from "../../convex/_generated/dataModel";

const newPhoto = () => ({ uri: "file:///a.jpg", width: 3, height: 2 }) as Photo;

type Server = ConstructorParameters<typeof PublishQueue>[0];
type UploadArgs = Parameters<Server["upload"]>;
type VerifyArgs = Parameters<Server["verify"]>;

/** Like the real server, makes one post for each uploaded photo. */
function setup() {
  const posts = new Map<string, string>();
  let uploads = 0;
  const server = {
    upload: vi.fn(
      async (..._: UploadArgs) => `media${++uploads}` as Id<"media">,
    ),
    verify: vi.fn(async (..._: VerifyArgs): Promise<unknown> => null),
    create: vi.fn(async (post: { mediaId: string; caption: string }) => {
      posts.set(post.mediaId, post.caption);
    }),
    abandon: vi.fn(async (_: Id<"media">) => null),
    onGone: vi.fn(),
  };
  return { queue: new PublishQueue(server), server, posts };
}

describe("sharing a post", () => {
  test("retrying a failed upload twice makes one post", async () => {
    const { queue, server, posts } = setup();
    server.upload.mockRejectedValueOnce(new Error("offline"));
    await queue.publish(newPhoto(), "hi");
    const [{ key, error }] = queue.getItems();
    expect(error).toBe("Check your connection and try again.");
    await Promise.all([queue.retry(key), queue.retry(key)]);
    // The button may be tapped once more before it disappears.
    await queue.retry(key);
    expect([...posts.values()]).toEqual(["hi"]);
    expect(server.upload).toHaveBeenCalledTimes(2);
    expect(queue.getItems()).toEqual([]);
  });

  test("a retry that fails can be retried, and reuses a finished upload", async () => {
    const { queue, server, posts } = setup();
    server.create
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new ConvexError("Busy"));
    await queue.publish(newPhoto(), "hi");
    const [{ key }] = queue.getItems();
    await queue.retry(key);
    expect(queue.getItems()[0].error).toBe("Busy");
    await queue.retry(key);
    expect(server.upload).toHaveBeenCalledTimes(1);
    expect(posts.size).toBe(1);
  });

  test("tapping Share twice makes one post, but the photo can be shared again", async () => {
    const { queue, posts } = setup();
    const photo = newPhoto();
    await Promise.all([queue.publish(photo, "hi"), queue.publish(photo, "hi")]);
    expect(posts.size).toBe(1);
    await Promise.all([
      queue.publish(newPhoto(), "again"),
      queue.publish(newPhoto(), "and again"),
    ]);
    expect(posts.size).toBe(3);
  });

  test("a discarded post isn't retried", async () => {
    const { queue, server, posts } = setup();
    server.upload.mockRejectedValueOnce(new Error("offline"));
    await queue.publish(newPhoto(), "hi");
    const [{ key }] = queue.getItems();
    queue.discard(key);
    await queue.retry(key);
    expect(posts.size).toBe(0);
  });

  test("discarding while a retry uploads publishes nothing", async () => {
    const { queue, server, posts } = setup();
    server.upload.mockRejectedValueOnce(new Error("offline"));
    await queue.publish(newPhoto(), "hi");
    const [{ key }] = queue.getItems();
    let finish!: (mediaId: Id<"media">) => void;
    server.upload.mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );
    const retried = queue.retry(key);
    queue.discard(key);
    finish("late" as Id<"media">);
    await retried;
    expect(server.verify).not.toHaveBeenCalled();
    expect(posts.size).toBe(0);
    expect(queue.getItems()).toEqual([]);
  });

  test("discarding while a retry is checked publishes nothing", async () => {
    const { queue, server, posts } = setup();
    server.create.mockRejectedValueOnce(new Error("offline"));
    await queue.publish(newPhoto(), "hi");
    const [{ key }] = queue.getItems();
    let finish!: (value: null) => void;
    server.verify.mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );
    const retried = queue.retry(key);
    queue.discard(key);
    finish(null);
    await retried;
    expect(posts.size).toBe(0);
  });

  test("a post already being created stays in the list until it's settled", async () => {
    const { queue, server } = setup();
    let fail!: (error: Error) => void;
    server.create.mockReturnValueOnce(
      new Promise((_, reject) => (fail = reject)),
    );
    const published = queue.publish(newPhoto(), "hi");
    await vi.waitFor(() => expect(server.create).toHaveBeenCalled());
    const [{ key }] = queue.getItems();
    queue.discard(key);
    expect(queue.getItems()).toHaveLength(1);
    fail(new Error("offline"));
    await published;
    queue.discard(key);
    expect(queue.getItems()).toEqual([]);
  });
});

describe("a video that's refused", () => {
  const refused = new ConvexError({
    code: "video_refused",
    message: "Videos can be up to 60 seconds long.",
  });
  test.each(["upload", "verify"] as const)(
    "on %s isn't sent again, and its copy is deleted",
    async (step) => {
      const { queue, server } = setup();
      server[step].mockRejectedValueOnce(refused);
      const photo = newPhoto();
      await queue.publish(photo, "hi");
      const [item] = queue.getItems();
      expect(item).toMatchObject({
        error: "Videos can be up to 60 seconds long.",
        isRefused: true,
      });
      expect(item.mediaId).toBe(undefined);
      expect(server.onGone).toHaveBeenCalledExactlyOnceWith(photo);
      await queue.retry(item.key);
      expect(server.upload).toHaveBeenCalledTimes(1);
      expect(server.create).not.toHaveBeenCalled();
      queue.discard(item.key);
      expect(queue.getItems()).toEqual([]);
      // The server removed it itself.
      expect(server.abandon).not.toHaveBeenCalled();
      expect(server.onGone).toHaveBeenCalledTimes(1);
    },
  );

  test("can still be tried again if it was only busy", async () => {
    const { queue, server, posts } = setup();
    server.verify.mockRejectedValueOnce(
      new ConvexError("Videos are busy right now. Try again later."),
    );
    await queue.publish(newPhoto(), "hi");
    expect(queue.getItems()[0].isRefused).toBe(undefined);
    expect(server.onGone).not.toHaveBeenCalled();
    await queue.retry(queue.getItems()[0].key);
    expect(posts.size).toBe(1);
    expect(server.upload).toHaveBeenCalledTimes(1);
  });
});

describe("cancelling a post", () => {
  const isAborted = (call: unknown[]) => (call.at(-1) as AbortSignal).aborted;

  test("during the upload stops it, and keeps nothing", async () => {
    const { queue, server, posts } = setup();
    server.upload.mockImplementationOnce(
      (_photo, _progress, signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(new Error("stopped"))),
        ),
    );
    const photo = newPhoto();
    const published = queue.publish(photo, "hi");
    queue.discard(queue.getItems()[0].key);
    await published;
    expect(isAborted(server.upload.mock.calls[0])).toBe(true);
    expect(queue.getItems()).toEqual([]);
    expect(posts.size).toBe(0);
    expect(server.onGone).toHaveBeenCalledExactlyOnceWith(photo);
  });

  test("just as the upload finishes removes it from the server", async () => {
    const { queue, server, posts } = setup();
    let finish!: (mediaId: Id<"media">) => void;
    server.upload.mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );
    const published = queue.publish(newPhoto(), "hi");
    queue.discard(queue.getItems()[0].key);
    finish("late" as Id<"media">);
    await published;
    expect(server.abandon).toHaveBeenCalledExactlyOnceWith("late");
    expect(server.verify).not.toHaveBeenCalled();
    expect(posts.size).toBe(0);
  });

  test("while a video is converted removes it from the server", async () => {
    const { queue, server, posts } = setup();
    let finish!: (value: null) => void;
    server.verify.mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );
    const published = queue.publish(newPhoto(), "hi");
    await vi.waitFor(() => expect(server.verify).toHaveBeenCalled());
    queue.discard(queue.getItems()[0].key);
    expect(isAborted(server.verify.mock.calls[0])).toBe(true);
    expect(server.abandon).toHaveBeenCalledExactlyOnceWith("media1");
    finish(null);
    await published;
    expect(server.create).not.toHaveBeenCalled();
    expect(posts.size).toBe(0);
  });

  test("is too late once the server may have the post", async () => {
    const { queue, server, posts } = setup();
    let create!: () => void;
    server.create.mockImplementationOnce(
      ({ mediaId, caption }) =>
        new Promise((resolve) => {
          create = () => resolve(void posts.set(mediaId, caption));
        }),
    );
    const published = queue.publish(newPhoto(), "hi");
    await vi.waitFor(() => expect(queue.getItems()[0].isCreating).toBe(true));
    queue.discard(queue.getItems()[0].key);
    expect(server.abandon).not.toHaveBeenCalled();
    create();
    await published;
    expect(posts.size).toBe(1);
    expect(queue.getItems()).toEqual([]);
  });

  test("the phone's copy stays as long as it can be tried again", async () => {
    const { queue, server } = setup();
    server.upload.mockRejectedValueOnce(new Error("offline"));
    await queue.publish(newPhoto(), "hi");
    expect(server.onGone).not.toHaveBeenCalled();
    await queue.retry(queue.getItems()[0].key);
    expect(server.onGone).toHaveBeenCalledTimes(1);
  });
});
