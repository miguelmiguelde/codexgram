import { ConvexError } from "convex/values";
import { describe, expect, test, vi } from "vitest";
import { PublishQueue } from "@/feed/publish-queue";
import type { Photo } from "@/photos/picker";
import type { Id } from "../../convex/_generated/dataModel";

const newPhoto = () => ({ uri: "file:///a.jpg", width: 3, height: 2 }) as Photo;

/** Like the real server, makes one post for each uploaded photo. */
function setup() {
  const posts = new Map<string, string>();
  let uploads = 0;
  const server = {
    upload: vi.fn(async () => `media${++uploads}` as Id<"media">),
    verify: vi.fn(async (): Promise<unknown> => null),
    create: vi.fn(async (post: { mediaId: string; caption: string }) => {
      posts.set(post.mediaId, post.caption);
    }),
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
