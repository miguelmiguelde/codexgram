import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Photo } from "@/photos/picker";
import {
  canCancel,
  canRetry,
  isStuck,
  StoryQueue,
} from "@/stories/story-queue";
import type { Id } from "../../convex/_generated/dataModel";

type MediaId = Id<"media">;
const photos = (...names: string[]) =>
  names.map((uri) => ({ uri, width: 3, height: 2 })) as Photo[];
const settle = () => new Promise((done) => setTimeout(done));

/** Like the real server: one story for each key, and unused photos can go. */
let server: ReturnType<typeof newServer>;
let queue: StoryQueue;
function newServer() {
  const stories: { key: string; photo: string }[] = [];
  /** Uploaded and not removed. */
  const stored = new Set<string>();
  /** Uploads that only end when told to. */
  const held = new Map<string, () => void>();
  let active = 0;
  const all = {
    stories,
    stored,
    held,
    mostActive: 0,
    hold: new Set<string>(),
    upload: vi.fn(
      async (
        { uri }: Photo,
        _: (fraction: number) => void,
        signal: AbortSignal,
      ) => {
        all.mostActive = Math.max(all.mostActive, ++active);
        try {
          if (all.hold.has(uri))
            await new Promise<void>((done, fail) => {
              held.set(uri, done);
              signal.addEventListener("abort", () => fail(new Error("stop")));
            });
        } finally {
          active--;
        }
        stored.add(uri);
        return uri as MediaId;
      },
    ),
    verify: vi.fn(async (): Promise<unknown> => null),
    publish: vi.fn(async (mediaId: MediaId, key: string) => {
      if (!stories.some((story) => story.key === key))
        stories.push({ key, photo: mediaId });
    }),
    abandon: vi.fn(async (ids: MediaId[]) => {
      for (const id of ids)
        if (!stories.some(({ photo }) => photo === id)) stored.delete(id);
    }),
    onDone: vi.fn(),
    onGone: vi.fn(),
  };
  return all;
}
const shared = () => server.stories.map(({ photo }) => photo);
const release = async (uri: string) => {
  server.hold.delete(uri);
  server.held.get(uri)!();
  await settle();
};
const failOnce = (uri: string, error: Error = new Error("offline")) => {
  const { upload } = server;
  const real = upload.getMockImplementation()!;
  let isDone = false;
  upload.mockImplementation(async (photo, ...rest) => {
    if (photo.uri !== uri || isDone) return real(photo, ...rest);
    isDone = true;
    throw error;
  });
};
const statuses = () =>
  queue.getBatches().map(({ items }) => items.map(({ status }) => status));

beforeEach(() => {
  server = newServer();
  queue = new StoryQueue(server);
});

describe("several photos", () => {
  test("become stories in the order they were chosen, however long each takes", async () => {
    server.hold = new Set(["a", "b"]);
    queue.publish(photos("a", "b", "c", "d"));
    await settle();
    // Those that are stored wait for the ones before them.
    expect(shared()).toEqual([]);
    await release("b");
    expect(shared()).toEqual([]);
    await release("a");
    expect(shared()).toEqual(["a", "b", "c", "d"]);
    expect(new Set(server.stories.map(({ key }) => key)).size).toBe(4);
    expect(queue.getBatches()).toEqual([]);
    expect(server.onDone.mock.calls).toEqual([[4]]);
  });

  test("are uploaded three at a time, and published one at a time", async () => {
    let publishing = 0;
    let most = 0;
    const real = server.publish.getMockImplementation()!;
    server.publish.mockImplementation(async (...args) => {
      most = Math.max(most, ++publishing);
      await settle();
      publishing--;
      return real(...args);
    });
    const names = Array.from({ length: 10 }, (_, i) => `p${i}`);
    server.hold = new Set(names);
    queue.publish(photos(...names));
    await settle();
    expect(server.upload).toHaveBeenCalledTimes(3);
    for (const name of names) await release(name);
    await vi.waitFor(() => expect(shared()).toEqual(names));
    expect(server.mostActive).toBe(3);
    expect(most).toBe(1);
  });

  test("tapping Share twice shares them once", async () => {
    const chosen = photos("a", "b");
    queue.publish(chosen);
    queue.publish(chosen);
    await settle();
    expect(shared()).toEqual(["a", "b"]);
  });

  test("tell how far they are", async () => {
    server.hold = new Set(["b"]);
    queue.publish(photos("a", "b"));
    await settle();
    expect(queue.getBatches()).toMatchObject([
      { shared: 1, items: [{ photo: { uri: "b" }, status: "uploading" }] },
    ]);
    const [, onProgress] = server.upload.mock.calls[1];
    onProgress(0.5);
    expect(queue.getBatches()[0].items[0].progress).toBe(0.5);
  });
});

describe("a photo that fails", () => {
  test("holds up the ones after it, and a retry keeps the order", async () => {
    failOnce("b");
    queue.publish(photos("a", "b", "c", "d"));
    await settle();
    expect(shared()).toEqual(["a"]);
    const [batch] = queue.getBatches();
    expect(isStuck(batch)).toBe(true);
    expect(batch.items[0].error).toBe("Check your connection and try again.");
    queue.retry(batch.key);
    // A second tap, before the button is gone.
    queue.retry(batch.key);
    await settle();
    expect(shared()).toEqual(["a", "b", "c", "d"]);
    // Only the one that failed was sent again.
    expect(server.upload).toHaveBeenCalledTimes(5);
    expect(server.onDone.mock.calls).toEqual([[4]]);
  });

  test("can be skipped, and the rest goes on", async () => {
    failOnce("b", new ConvexError("Choose a photo smaller than 10 MB."));
    queue.publish(photos("a", "b", "c"));
    await settle();
    const [{ key, items }] = queue.getBatches();
    expect(items[0].error).toBe("Choose a photo smaller than 10 MB.");
    queue.discard(key, items[0].key);
    await settle();
    expect(shared()).toEqual(["a", "c"]);
    expect(server.onDone.mock.calls).toEqual([[2]]);
  });

  test("isn't stuck while others are still being sent", async () => {
    failOnce("a");
    server.hold = new Set(["b"]);
    queue.publish(photos("a", "b"));
    await settle();
    expect(isStuck(queue.getBatches()[0])).toBe(false);
    await release("b");
    expect(isStuck(queue.getBatches()[0])).toBe(true);
  });

  test("one retry sends all that failed", async () => {
    for (const name of ["a", "b", "c"]) failOnce(name);
    queue.publish(photos("a", "b", "c"));
    await settle();
    expect(statuses()).toEqual([["failed", "failed", "failed"]]);
    queue.retry(queue.getBatches()[0].key);
    await settle();
    expect(shared()).toEqual(["a", "b", "c"]);
  });

  test("being refused by the server is tried again as the same story", async () => {
    server.publish
      .mockRejectedValueOnce(new ConvexError("up to 30"))
      .mockRejectedValueOnce(new ConvexError("up to 30"));
    queue.publish(photos("a", "b"));
    await settle();
    expect(statuses()).toEqual([["failed", "ready"]]);
    const { key } = queue.getBatches()[0];
    queue.retry(key);
    await settle();
    queue.retry(key);
    await settle();
    expect(shared()).toEqual(["a", "b"]);
    expect(server.upload).toHaveBeenCalledTimes(2);
    const keys = server.publish.mock.calls.map(([, one]) => one);
    expect(keys.slice(0, 3)).toEqual([keys[0], keys[0], keys[0]]);
  });

  test("one the server dropped after a day is sent again", async () => {
    server.publish.mockRejectedValueOnce(new Error("offline"));
    queue.publish(photos("a", "b"));
    await settle();
    server.verify.mockRejectedValueOnce(
      new ConvexError({ code: "photo_expired", message: "uploaded again" }),
    );
    queue.retry(queue.getBatches()[0].key);
    await settle();
    expect(server.upload).toHaveBeenCalledTimes(3);
    expect(shared()).toEqual(["a", "b"]);
  });
});

describe("a video that's refused", () => {
  const refused = new ConvexError({
    code: "video_refused",
    message: "Videos can be up to 60 seconds long.",
  });

  test("is never sent again, while a retry still sends the others", async () => {
    failOnce("a", refused);
    failOnce("b");
    const chosen = photos("a", "b", "c");
    queue.publish(chosen);
    await settle();
    const [{ key, items }] = queue.getBatches();
    expect(items[0]).toMatchObject({
      isRefused: true,
      error: "Videos can be up to 60 seconds long.",
    });
    expect(server.onGone.mock.calls).toEqual([[chosen[0]]]);
    expect(canRetry(queue.getBatches()[0])).toBe(true);
    queue.retry(key);
    await settle();
    expect(statuses()).toEqual([["failed", "ready", "ready"]]);
    expect(canRetry(queue.getBatches()[0])).toBe(false);
    queue.retry(key);
    await settle();
    expect(server.upload.mock.calls.map(([{ uri }]) => uri)).toEqual([
      "a",
      "b",
      "c",
      "b",
    ]);
    queue.discard(key, items[0].key);
    await settle();
    expect(shared()).toEqual(["b", "c"]);
    expect(server.onGone.mock.calls.map(([{ uri }]) => uri)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  test("after it was uploaded leaves nothing to remove or to use again", async () => {
    server.verify.mockRejectedValueOnce(refused);
    queue.publish(photos("a"));
    await settle();
    const [{ key, items }] = queue.getBatches();
    expect(items[0].mediaId).toBe(undefined);
    queue.discard(key);
    expect(server.abandon).not.toHaveBeenCalled();
    expect(server.onGone).toHaveBeenCalledTimes(1);
    expect(queue.getBatches()).toEqual([]);
  });

  test("just as it's cancelled leaves nothing either", async () => {
    let refuse!: () => void;
    server.verify.mockReturnValueOnce(
      new Promise((_, fail) => (refuse = () => fail(refused))),
    );
    queue.publish(photos("a"));
    await settle();
    queue.discard(queue.getBatches()[0].key);
    refuse();
    await settle();
    expect(queue.getBatches()).toEqual([]);
    expect(server.onGone).toHaveBeenCalledTimes(1);
  });
});

describe("cancelling", () => {
  test("keeps what's shared, and removes every other upload", async () => {
    server.hold = new Set(["b"]);
    queue.publish(photos("a", "b", "c", "d", "e"));
    await settle();
    expect(shared()).toEqual(["a"]);
    expect([...server.stored]).toEqual(["a", "c", "d", "e"]);
    queue.discard(queue.getBatches()[0].key);
    expect(queue.getBatches()).toEqual([]);
    await settle();
    expect(shared()).toEqual(["a"]);
    expect([...server.stored]).toEqual(["a"]);
    // The upload under way was stopped.
    expect(server.upload.mock.calls[1][2].aborted).toBe(true);
    expect(server.onDone.mock.calls).toEqual([[1]]);
  });

  test("sends nothing that hasn't started", async () => {
    server.hold = new Set(["a", "b", "c"]);
    queue.publish(photos("a", "b", "c", "d", "e"));
    await settle();
    queue.discard(queue.getBatches()[0].key);
    await settle();
    expect(server.upload).toHaveBeenCalledTimes(3);
    expect(server.publish).not.toHaveBeenCalled();
    expect(server.onDone).not.toHaveBeenCalled();
  });

  test("removes an upload that finished at that very moment", async () => {
    let finish!: (id: MediaId) => void;
    server.upload.mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    );
    queue.publish(photos("a"));
    await settle();
    queue.discard(queue.getBatches()[0].key);
    finish("a" as MediaId);
    await settle();
    expect(server.abandon).toHaveBeenLastCalledWith(["a"]);
    expect(server.publish).not.toHaveBeenCalled();
  });

  test("leaves the one being published, which may have arrived", async () => {
    let finish!: () => void;
    server.publish.mockReturnValueOnce(
      new Promise<void>((done) => {
        finish = done;
      }),
    );
    queue.publish(photos("a", "b"));
    await settle();
    queue.discard(queue.getBatches()[0].key);
    expect(statuses()).toEqual([["publishing"]]);
    expect(canCancel(queue.getBatches()[0])).toBe(false);
    expect(server.abandon).toHaveBeenLastCalledWith(["b"]);
    finish();
    await settle();
    expect(queue.getBatches()).toEqual([]);
    expect(server.publish).toHaveBeenCalledTimes(1);
    expect(server.onDone.mock.calls).toEqual([[1]]);
  });
});

describe("two batches", () => {
  test("don't mix, and go in the order they were shared", async () => {
    server.hold = new Set(["b"]);
    queue.publish(photos("a", "b", "c"));
    queue.publish(photos("x", "y"));
    await settle();
    expect(shared()).toEqual(["a"]);
    await release("b");
    expect(shared()).toEqual(["a", "b", "c", "x", "y"]);
  });

  test("one that's held up lets the other go first, in one piece", async () => {
    failOnce("a");
    server.hold = new Set(["y"]);
    queue.publish(photos("a", "b"));
    queue.publish(photos("x", "y"));
    await settle();
    expect(shared()).toEqual(["x"]);
    // It's older, but doesn't get in between.
    queue.retry(queue.getBatches()[1].key);
    await settle();
    expect(shared()).toEqual(["x"]);
    await release("y");
    expect(shared()).toEqual(["x", "y", "a", "b"]);
  });
});
