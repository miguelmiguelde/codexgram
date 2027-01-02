import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { abortWith } from "@/abort-with";
import { OutboxQueue } from "@/chat/outbox-queue";
import type { Profile } from "@/feed/profiles";
import type { Photo } from "@/photos/picker";
import { preparePhoto } from "@/photos/prepare";
import type { Id } from "../../convex/_generated/dataModel";

const bob = "bob" as Id<"profiles">;
const carol = "carol" as Id<"profiles">;
const photo = { uri: "file:///a.jpg", width: 3, height: 2 } as Photo;
const expired = () =>
  new ConvexError({ code: "photo_expired", message: "Expired" });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function setup() {
  const delivered: {
    clientId: string;
    to: string;
    text: string;
    mediaIds: string[];
  }[] = [];
  let ids = 0;
  let uploads = 0;
  const server = {
    upload: vi.fn(async () => `media${++uploads}` as Id<"media">),
    verify: vi.fn(async (_: Id<"media">): Promise<unknown> => null),
    deliver: vi.fn(async (message: (typeof delivered)[number]) => {
      delivered.push(message);
      return `message${delivered.length}` as Id<"messages">;
    }),
    abandon: vi.fn(async (_: Id<"media">[]): Promise<unknown> => null),
    onReplied: vi.fn(),
    newId: () => `client${++ids}`,
  };
  const queue = new OutboxQueue(server);
  const texts = () => delivered.map(({ text }) => text);
  return { queue, server, delivered, texts };
}

describe("outbox", () => {
  test("a text waits for the slow photo sent before it", async () => {
    const { queue, server, texts } = setup();
    const slow = deferred<Id<"media">>();
    server.upload.mockReturnValueOnce(slow.promise);
    queue.send(bob, "photo", [photo]);
    const second = queue.send(bob, "text");
    await Promise.resolve();
    expect(texts()).toEqual([]);
    slow.resolve("media" as Id<"media">);
    await second;
    expect(texts()).toEqual(["photo", "text"]);
    expect(queue.getState().items).toEqual([]);
  });

  test("photos arrive in order even if the second uploads first", async () => {
    const { queue, server, texts } = setup();
    const [one, two] = [deferred<Id<"media">>(), deferred<Id<"media">>()];
    server.upload
      .mockReturnValueOnce(one.promise)
      .mockReturnValueOnce(two.promise);
    queue.send(bob, "one", [photo]);
    const last = queue.send(bob, "two", [photo]);
    expect(server.upload).toHaveBeenCalledTimes(2);
    two.resolve("m2" as Id<"media">);
    one.resolve("m1" as Id<"media">);
    await last;
    expect(texts()).toEqual(["one", "two"]);
  });

  test("a slow photo doesn't hold up a chat with someone else", async () => {
    const { queue, server, texts } = setup();
    server.upload.mockReturnValueOnce(deferred<Id<"media">>().promise);
    queue.send(bob, "photo", [photo]);
    await queue.send(carol, "hi carol");
    expect(texts()).toEqual(["hi carol"]);
  });

  test("a failed message steps aside, and is sent once retried", async () => {
    const { queue, server, texts, delivered } = setup();
    server.upload.mockRejectedValueOnce(new Error("offline"));
    queue.send(bob, "photo", [photo]);
    await queue.send(bob, "text");
    expect(texts()).toEqual(["text"]);
    const [failed] = queue.getState().items;
    expect(failed.error).toBe("Check your connection and try again.");
    await queue.retry(failed.clientId);
    expect(texts()).toEqual(["text", "photo"]);
    expect(delivered[1].clientId).toBe(failed.clientId);
    expect(queue.getState().items).toEqual([]);
  });

  test("a retry reuses a finished upload", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(new Error("down"));
    await queue.send(bob, "", [photo]);
    await queue.retry(queue.getState().items[0].clientId);
    expect(server.upload).toHaveBeenCalledTimes(1);
    expect(delivered[0].mediaIds).toEqual(["media1"]);
  });

  test("a photo that may have arrived is offered again before another upload", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(new Error("offline"));
    await queue.send(bob, "photo", [photo]);
    const { clientId, photos } = queue.getState().items[0];
    // It did arrive, and was deleted. Only the server can tell, by the same photo.
    server.verify.mockRejectedValue(expired());
    server.upload.mockRejectedValue(new Error("no longer following"));
    await queue.retry(clientId);
    expect(delivered).toEqual([{ clientId, to: bob, text: "photo", mediaIds: [photos[0].mediaId] }]);
    expect(server.upload).toHaveBeenCalledTimes(1);
    expect(queue.getState().items).toEqual([]);
  });

  test("one that didn't arrive and ran out is uploaded and checked again", async () => {
    const { queue, server, delivered } = setup();
    server.deliver
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(expired());
    await queue.send(bob, "photo", [photo]);
    // The new upload can't be checked at first, so it isn't offered unchecked.
    server.verify.mockRejectedValueOnce(new Error("busy"));
    const { clientId } = queue.getState().items[0];
    await queue.retry(clientId);
    expect(delivered).toEqual([]);
    expect(queue.getState().items[0]).toMatchObject({
      photos: [{ mediaId: "media2" }],
    });
    await queue.retry(clientId);
    expect(server.verify.mock.lastCall).toEqual(["media2"]);
    expect(delivered).toMatchObject([{ clientId, mediaIds: ["media2"] }]);
    expect(server.upload).toHaveBeenCalledTimes(2);
  });

  test("an expired photo is uploaded again under the same ID", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(new Error("down"));
    await queue.send(bob, "", [photo]);
    const { clientId } = queue.getState().items[0];
    server.deliver.mockRejectedValueOnce(expired());
    await queue.retry(clientId);
    expect(server.upload).toHaveBeenCalledTimes(2);
    expect(delivered).toEqual([
      { clientId, to: bob, text: "", mediaIds: ["media2"] },
    ]);
  });

  test("a photo that runs out while waiting is uploaded again, once", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(expired());
    await queue.send(bob, "", [photo]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].mediaIds).toEqual(["media2"]);

    server.deliver.mockRejectedValue(expired());
    await queue.send(bob, "", [photo]);
    expect(server.upload).toHaveBeenCalledTimes(4);
    expect(queue.getState().items[0].error).toBe("Expired");
  });

  test("retrying twice quickly sends it once", async () => {
    const { queue, server, texts } = setup();
    server.deliver.mockRejectedValueOnce(new Error("down"));
    await queue.send(bob, "hi");
    const { clientId } = queue.getState().items[0];
    await Promise.all([queue.retry(clientId), queue.retry(clientId)]);
    expect(texts()).toEqual(["hi"]);
  });
});

describe("photos kept on this phone", () => {
  test("a sent one stays until its file is reported missing", async () => {
    const { queue } = setup();
    await queue.send(bob, "", [photo]);
    expect(queue.getState().sentPhotos).toEqual({ client1: [photo.uri] });
    queue.forgetPhoto("client1");
    expect(queue.getState().sentPhotos).toEqual({});
    const state = queue.getState();
    queue.forgetPhoto("client1");
    expect(queue.getState()).toBe(state);
  });

  test("a discarded message leaves none behind", async () => {
    const { queue, server } = setup();
    await queue.send(bob, "kept", [photo]);
    server.upload.mockRejectedValueOnce(new Error("offline"));
    await queue.send(bob, "discarded", [photo]);
    queue.discard("client2");
    expect(queue.getState()).toEqual({
      items: [],
      sentPhotos: { client1: [photo.uri] },
      delivered: { client1: "message1" },
      shared: new Set(),
    });
  });

  test("a delivered photo can be found by the ID it was sent with", async () => {
    const { queue } = setup();
    const seen: string[] = [];
    queue.subscribe(() => {
      const { items, delivered } = queue.getState();
      seen.push(`${items.length} sending, ${delivered.client1}`);
    });
    await queue.send(bob, "", [photo]);
    // Never in between, which would show a photo as unavailable.
    expect(seen).not.toContain("0 sending, undefined");
    expect(seen.at(-1)).toBe("0 sending, message1");
    await queue.send(bob, "a text needs no entry");
    expect(Object.keys(queue.getState().delivered)).toEqual(["client1"]);
  });

  test("only the latest are remembered, and never fewer than are unsent", async () => {
    const { queue, server } = setup();
    server.upload.mockRejectedValueOnce(new Error("offline"));
    await queue.send(bob, "failed", [photo]);
    for (let i = 0; i < 105; i++) await queue.send(bob, "", [photo]);
    const { sentPhotos, delivered } = queue.getState();
    expect(Object.keys(delivered)).toHaveLength(100);
    expect(delivered.client6).toBe(undefined);
    expect(delivered.client7).toBe("message6");
    expect(sentPhotos.client6).toBe(undefined);
    expect(Object.keys(sentPhotos)).toHaveLength(101);
    expect(sentPhotos.client1).toEqual([photo.uri]);
  });
});

describe("several photos in one message", () => {
  const photos = Array.from({ length: 10 }, (_, i) => ({
    ...photo,
    uri: `file:///${i}.jpg`,
  }));
  const ids = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => `media${from + i}`);

  test("are delivered once, in the order chosen, whichever is ready first", async () => {
    const { queue, server, delivered } = setup();
    const slow = deferred<Id<"media">>();
    server.upload.mockReturnValueOnce(slow.promise);
    const sent = queue.send(bob, "trip", photos.slice(0, 3));
    const next = queue.send(bob, "text");
    await vi.waitFor(() => expect(server.verify).toHaveBeenCalledTimes(2));
    expect(delivered).toEqual([]);
    slow.resolve("first" as Id<"media">);
    await Promise.all([sent, next]);
    expect(delivered).toMatchObject([
      { text: "trip", mediaIds: ["first", "media1", "media2"] },
      { text: "text", mediaIds: [] },
    ]);
    expect(queue.getState().sentPhotos.client1).toEqual(
      photos.slice(0, 3).map(({ uri }) => uri),
    );
  });

  test("upload three at a time, each with its own progress", async () => {
    const { queue, server, delivered } = setup();
    const waiting: ReturnType<typeof deferred<Id<"media">>>[] = [];
    let running = 0;
    let most = 0;
    server.upload.mockImplementation((...args: unknown[]) => {
      const one = deferred<Id<"media">>();
      waiting.push(one);
      most = Math.max(most, ++running);
      (args[2] as (fraction: number) => void)(waiting.length / 100);
      return one.promise.finally(() => running--);
    });
    const sent = queue.send(bob, "", photos);
    expect(waiting).toHaveLength(3);
    expect(
      queue.getState().items[0].photos.slice(0, 4).map(({ progress }) => progress),
    ).toEqual([0.01, 0.02, 0.03, 0]);
    for (let i = 0; i < 10; i++) {
      await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(i));
      waiting[i].resolve(`m${i}` as Id<"media">);
    }
    await sent;
    expect(most).toBe(3);
    expect(delivered[0].mediaIds).toEqual(photos.map((_, i) => `m${i}`));
  });

  test("a retry only uploads the ones that are missing", async () => {
    const { queue, server, delivered } = setup();
    server.upload
      .mockResolvedValueOnce("a" as Id<"media">)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce("c" as Id<"media">);
    await queue.send(bob, "trip", photos.slice(0, 5));
    // The rest aren't started once one has failed.
    const started = server.upload.mock.calls.length;
    expect(started).toBeLessThan(5);
    const [failed] = queue.getState().items;
    expect(failed.error).toBeDefined();
    expect(delivered).toEqual([]);
    const stored = failed.photos.filter(({ mediaId }) => mediaId).length;
    expect(stored).toBe(started - 1);

    await queue.retry(failed.clientId);
    expect(server.upload).toHaveBeenCalledTimes(started + 5 - stored);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].clientId).toBe(failed.clientId);
    expect(delivered[0].mediaIds[0]).toBe("a");
    expect(delivered[0].mediaIds[2]).toBe("c");
    expect(new Set(delivered[0].mediaIds).size).toBe(5);
  });

  test("one that may have arrived is offered again with the same photos", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(new Error("offline"));
    await queue.send(bob, "", photos.slice(0, 3));
    server.verify.mockRejectedValue(expired());
    await queue.retry("client1");
    expect(server.upload).toHaveBeenCalledTimes(3);
    expect(delivered).toMatchObject([
      { clientId: "client1", mediaIds: ids(1, 3) },
    ]);
  });

  test("only the ones that expired are uploaded again", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(
      new ConvexError({
        code: "photo_expired",
        message: "Expired",
        mediaIds: ["media2"],
      }),
    );
    await queue.send(bob, "", photos.slice(0, 3));
    expect(server.upload).toHaveBeenCalledTimes(4);
    expect(delivered).toMatchObject([
      { mediaIds: ["media1", "media4", "media3"] },
    ]);
  });

  test("cancelling stops every upload, and removes the finished ones", async () => {
    const { queue, server, texts } = setup();
    const late = deferred<Id<"media">>();
    const signals: AbortSignal[] = [];
    server.upload
      .mockResolvedValueOnce("done" as Id<"media">)
      .mockImplementationOnce((...args: unknown[]) => {
        signals.push(args[3] as AbortSignal);
        return late.promise;
      })
      .mockImplementation((...args: unknown[]) => {
        signals.push(args[3] as AbortSignal);
        return new Promise(() => {});
      });
    queue.send(bob, "photos", photos);
    const next = queue.send(bob, "next");
    await vi.waitFor(() => expect(signals).toHaveLength(3));
    queue.discard("client1");
    await next;
    expect(texts()).toEqual(["next"]);
    expect(signals.every(({ aborted }) => aborted)).toBe(true);
    expect(server.abandon.mock.calls).toEqual([[["done"]]]);
    // One that finished anyway, and none after it is started.
    late.resolve("late" as Id<"media">);
    await vi.waitFor(() =>
      expect(server.abandon.mock.lastCall).toEqual([["late"]]),
    );
    expect(server.upload).toHaveBeenCalledTimes(4);
  });

  test("nothing is removed for messages that were sent or are being delivered", async () => {
    const { queue, server } = setup();
    const delivery = deferred<Id<"messages">>();
    server.deliver.mockReturnValueOnce(delivery.promise);
    const sent = queue.send(bob, "", photos.slice(0, 2));
    await vi.waitFor(() => expect(server.deliver).toHaveBeenCalled());
    queue.discard("client1");
    delivery.resolve("message1" as Id<"messages">);
    await sent;
    queue.discard("client1");
    expect(server.abandon).not.toHaveBeenCalled();
  });
});

test("an upload stops with its session or its message, and lets go after", () => {
  const [session, message] = [new AbortController(), new AbortController()];
  const removed = vi.spyOn(session.signal, "removeEventListener");
  const first = abortWith(session.signal, message.signal);
  message.abort();
  expect(first.signal.aborted).toBe(true);
  expect(removed).toHaveBeenCalledTimes(1);

  const done = abortWith(session.signal, undefined);
  done.release();
  const second = abortWith(session.signal, undefined);
  session.abort();
  expect(done.signal.aborted).toBe(false);
  expect(second.signal.aborted).toBe(true);
  expect(abortWith(session.signal).signal.aborted).toBe(true);
});

describe("the line of messages for each person", () => {
  const line = (queue: OutboxQueue) =>
    (queue as unknown as { lastTurn: Map<string, unknown> }).lastTurn;

  test("is dropped once empty, also after a failure", async () => {
    const { queue, server, texts } = setup();
    server.deliver.mockRejectedValueOnce(new Error("down"));
    const first = queue.send(bob, "one");
    const second = queue.send(bob, "two");
    const other = queue.send(carol, "hi");
    expect([...line(queue).keys()]).toEqual([bob, carol]);
    await first;
    // Someone is still waiting.
    expect(line(queue).has(bob)).toBe(true);
    await Promise.all([second, other]);
    expect(line(queue).size).toBe(0);
    await queue.send(bob, "three");
    expect(texts()).toEqual(["hi", "two", "three"]);
  });
});

describe("discarding a message that's being retried", () => {
  async function failed() {
    const context = setup();
    context.server.upload.mockRejectedValueOnce(new Error("offline"));
    await context.queue.send(bob, "photo", [photo]);
    return context;
  }

  test("stops it before delivery", async () => {
    const { queue, server, texts } = await failed();
    const upload = deferred<Id<"media">>();
    server.upload.mockReturnValueOnce(upload.promise);
    const retried = queue.retry("client1");
    const next = queue.send(bob, "next");
    queue.discard("client1");
    upload.resolve("media" as Id<"media">);
    await Promise.all([retried, next]);
    expect(texts()).toEqual(["next"]);
    expect(server.verify).not.toHaveBeenCalled();
    expect(queue.getState()).toEqual({
      items: [],
      sentPhotos: {},
      delivered: {}, shared: new Set() });
  });

  /** An upload that never finishes. Returns the signal it was given. */
  function stall(server: ReturnType<typeof setup>["server"]) {
    let signal!: AbortSignal;
    server.upload.mockImplementationOnce((...args: unknown[]) => {
      signal = args[3] as AbortSignal;
      return new Promise(() => {});
    });
    return () => signal;
  }

  test("a stuck upload no longer holds up later messages", async () => {
    const { queue, server, texts } = await failed();
    const signal = stall(server);
    const retried = queue.retry("client1");
    const next = queue.send(bob, "next");
    await new Promise((resolve) => setTimeout(resolve));
    expect(texts()).toEqual([]);
    expect(signal().aborted).toBe(false);

    queue.discard("client1");
    await Promise.all([retried, next]);
    expect(texts()).toEqual(["next"]);
    expect(signal().aborted).toBe(true);
    expect(queue.getState().items).toEqual([]);
  });

  test("nor does one that's stuck in its second upload", async () => {
    const { queue, server, texts } = setup();
    server.deliver.mockRejectedValueOnce(expired());
    server.upload.mockResolvedValueOnce("media" as Id<"media">);
    const signal = stall(server);
    queue.send(bob, "photo", [photo]);
    const next = queue.send(bob, "next");
    await vi.waitFor(() => expect(signal()).toBeDefined());
    queue.discard("client1");
    await next;
    expect(texts()).toEqual(["next"]);
  });

  test("other uploads go on", async () => {
    const { queue, server, texts } = await failed();
    const one = stall(server);
    const upload = deferred<Id<"media">>();
    server.upload.mockReturnValueOnce(upload.promise);
    queue.retry("client1");
    const other = queue.send(bob, "other", [photo]);
    queue.discard("client1");
    expect(one().aborted).toBe(true);
    upload.resolve("media" as Id<"media">);
    await other;
    expect(texts()).toEqual(["other"]);
  });

  test("is too late once it's being delivered", async () => {
    const { queue, server } = await failed();
    const delivery = deferred<Id<"messages">>();
    server.deliver.mockReturnValueOnce(delivery.promise);
    const retried = queue.retry("client1");
    await vi.waitFor(() => expect(server.deliver).toHaveBeenCalled());
    queue.discard("client1");
    // Still shown, because it's about to arrive.
    expect(queue.getState().items).toHaveLength(1);
    delivery.reject(new Error("down"));
    await retried;
    queue.discard("client1");
    expect(queue.getState().items).toEqual([]);
  });
});

describe("times of messages being sent", () => {
  beforeEach(() => vi.useFakeTimers({ now: 1000 }));
  afterEach(() => vi.useRealTimers());

  test("stay in order, and after what's on screen if the clock is slow", () => {
    const { queue } = setup();
    queue.send(bob, "a", undefined, 5000);
    queue.send(bob, "b", undefined, 5000);
    queue.send(carol, "c");
    expect(
      queue.getState().items.map(({ text, createdAt }) => [text, createdAt]),
    ).toEqual([
      ["c", 1000],
      ["b", 5002],
      ["a", 5001],
    ]);
  });
});

describe("preparing a photo", () => {
  test("only an expired upload is replaced", async () => {
    const upload = vi.fn(async () => "new" as Id<"media">);
    const mediaId = "old" as Id<"media">;
    const offline = async () => {
      throw new Error("offline");
    };
    await expect(
      preparePhoto({ upload, verify: offline, mediaId }),
    ).rejects.toThrow("offline");
    expect(upload).not.toHaveBeenCalled();

    const onUploaded = vi.fn();
    const verify = vi.fn(async (id: string) => {
      if (id === "old") throw expired();
    });
    expect(await preparePhoto({ upload, verify, mediaId, onUploaded })).toBe(
      "new",
    );
    expect(onUploaded).toHaveBeenCalledWith("new");
  });
});

describe("replies to a story", () => {
  const person = { id: bob, username: "bob" } as Profile;
  const story = {
    id: "story1" as Id<"stories">,
    photo: "/story-photos/story1/full",
    isVideo: false,
    expiresAt: 1,
  };
  const gone = "This story is no longer available.";

  test("goes out in turn, names its story, and says that it arrived", async () => {
    const { queue, server, delivered } = setup();
    queue.send(bob, "before");
    const sent = queue.reply(person, story, "Nice!");
    expect(queue.getState().items[0]).toMatchObject({
      text: "Nice!",
      reply: { storyId: "story1", preview: story },
    });
    expect(server.onReplied).not.toHaveBeenCalled();
    await sent;
    expect(delivered).toEqual([
      // An older backend would refuse a field it doesn't know.
      { clientId: "client1", to: bob, text: "before", mediaIds: [] },
      {
        clientId: "client2",
        to: bob,
        text: "Nice!",
        mediaIds: [],
        storyId: "story1",
      },
    ]);
    expect(server.onReplied.mock.calls).toEqual([[person, true, false]]);
    expect(queue.getState().items).toEqual([]);
  });

  test("one that fails is kept, and a retry is the same message", async () => {
    const { queue, server } = setup();
    server.deliver.mockRejectedValueOnce(new ConvexError("Nope."));
    await queue.reply(person, story, "Nice!");
    expect(server.onReplied.mock.calls).toEqual([[person, false, false]]);
    expect(queue.getState().items).toMatchObject([
      { text: "Nice!", error: "Nope." },
    ]);
    await Promise.all([queue.retry("client1"), queue.retry("client1")]);
    expect(server.deliver.mock.calls.map(([{ clientId }]) => clientId)).toEqual([
      "client1",
      "client1",
    ]);
    expect(server.onReplied).toHaveBeenLastCalledWith(person, true, false);
  });

  test("nothing of a story that's gone is kept, and only the text can go", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(new ConvexError("Nope."));
    await queue.reply(person, story, "Nice!");
    queue.forgetStory("another" as Id<"stories">);
    expect(queue.getState().items[0].reply!.preview).toBe(story);
    queue.forgetStory(story.id);
    const [item] = queue.getState().items;
    expect(item).toMatchObject({ text: "Nice!", error: gone });
    expect(item.reply!.preview).toBe(null);
    expect(JSON.stringify(item)).not.toContain("story-photos");
    await queue.retry("client1");
    expect(server.deliver).toHaveBeenCalledTimes(1);
    const sent = queue.sendAlone("client1", person);
    expect(queue.sendAlone("client1", person)).toBe(undefined);
    await sent;
    expect(delivered).toEqual([
      { clientId: "client2", to: bob, text: "Nice!", mediaIds: [] },
    ]);
    expect(queue.getState().items).toEqual([]);
  });

  test("one that waits for its turn isn't sent once the story is gone", async () => {
    const { queue, server, texts } = setup();
    const slow = deferred<Id<"media">>();
    server.upload.mockReturnValueOnce(slow.promise);
    queue.send(bob, "photo", [photo]);
    const sent = queue.reply(person, story, "Nice!");
    queue.forgetStory(story.id);
    slow.resolve("media" as Id<"media">);
    await sent;
    expect(texts()).toEqual(["photo"]);
    expect(server.onReplied.mock.calls).toEqual([[person, false, false]]);
  });

  test("the server decides about one it may have already", async () => {
    const { queue, server } = setup();
    const answer = deferred<Id<"messages">>();
    server.deliver.mockReturnValueOnce(answer.promise);
    const sent = queue.reply(person, story, "Nice!");
    await vi.waitFor(() => expect(server.deliver).toHaveBeenCalled());
    queue.forgetStory(story.id);
    expect(queue.getState().items).toMatchObject([
      { delivering: true, reply: { preview: null } },
    ]);
    expect(queue.getState().items[0].error).toBe(undefined);
    // It could arrive twice.
    expect(queue.sendAlone("client1", person)).toBe(undefined);
    answer.resolve("m" as Id<"messages">);
    await sent;
    expect(queue.getState().items).toEqual([]);
    expect(server.onReplied.mock.calls).toEqual([[person, true, false]]);
  });

  test("one that was discarded says nothing", async () => {
    const { queue, server } = setup();
    const slow = deferred<Id<"media">>();
    server.upload.mockReturnValueOnce(slow.promise);
    queue.send(bob, "photo", [photo]);
    const sent = queue.reply(person, story, "Nice!");
    queue.discard("client2");
    slow.resolve("media" as Id<"media">);
    await sent;
    expect(server.onReplied).not.toHaveBeenCalled();
  });

  test("one sent by itself is kept if it's refused, and isn't sent twice", async () => {
    const { queue, server, delivered } = setup();
    const id = queue.keepReply(person, story.id, "Nice!");
    expect(queue.getState().items).toMatchObject([
      { clientId: id, text: "Nice!", error: gone, reply: { preview: null } },
    ]);
    // It's only kept. The member decides.
    await queue.retry(id);
    expect(server.deliver).not.toHaveBeenCalled();
    server.deliver.mockRejectedValueOnce(new ConvexError("Nope."));
    await Promise.all([queue.sendAlone(id, person), queue.sendAlone(id, person)]);
    expect(server.deliver).toHaveBeenCalledTimes(1);
    const [item, ...others] = queue.getState().items;
    expect(others).toEqual([]);
    expect(item).toMatchObject({ text: "Nice!", error: "Nope.", alone: person });
    expect(item.reply).toBe(undefined);
    expect(server.onReplied.mock.calls).toEqual([[person, false, true]]);
    await Promise.all([
      queue.retry(item.clientId),
      queue.retry(item.clientId),
      queue.sendAlone(item.clientId, person),
    ]);
    // The same message both times, and nothing an older backend doesn't know.
    const message = {
      clientId: item.clientId,
      to: bob,
      text: "Nice!",
      mediaIds: [],
    };
    expect(server.deliver.mock.calls).toEqual([[message], [message]]);
    expect(delivered).toEqual([message]);
    expect(server.onReplied).toHaveBeenLastCalledWith(person, true, true);
    expect(queue.getState().items).toEqual([]);
  });

  test("goes to the account it was for, by whatever name that has now", async () => {
    const { queue, server, delivered } = setup();
    const id = queue.keepReply(person, story.id, "Nice!");
    // Another member who took the name.
    queue.sendAlone(id, { ...person, id: carol });
    expect(server.deliver).not.toHaveBeenCalled();
    expect(queue.find(id)).toMatchObject({ text: "Nice!", error: gone });
    server.deliver.mockRejectedValueOnce(new ConvexError("Nope."));
    await queue.sendAlone(id, { ...person, username: "bobby" });
    const [item] = queue.getState().items;
    expect(item.alone!.username).toBe("bobby");
    await queue.sendAlone(item.clientId, { ...person, id: carol });
    expect(delivered).toEqual([]);
    server.deliver.mockRejectedValueOnce(new ConvexError("Nope."));
    await queue.sendAlone(item.clientId, { ...person, username: "rob" });
    expect(queue.find(item.clientId)!.alone!.username).toBe("rob");
    await queue.sendAlone(item.clientId, { ...person, username: "rob" });
    expect(delivered).toMatchObject([{ to: bob, text: "Nice!" }]);
  });

  test("one that's tried again as a reply stays the same, for the same account", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(new ConvexError("Too fast."));
    await queue.reply(person, story, "Nice!");
    // Another member who took the name.
    queue.resendReply("client1", { ...person, id: carol });
    expect(server.deliver).toHaveBeenCalledTimes(1);
    const bobby = { ...person, username: "bobby" };
    await Promise.all([
      queue.resendReply("client1", bobby),
      queue.resendReply("client1", bobby),
    ]);
    expect(delivered).toEqual([
      {
        clientId: "client1",
        to: bob,
        text: "Nice!",
        mediaIds: [],
        storyId: story.id,
      },
    ]);
    expect(server.onReplied).toHaveBeenLastCalledWith(bobby, true, false);
    // Without its story it's no reply any more.
    const id = queue.keepReply(person, story.id, "Late");
    expect(queue.resendReply(id, person)).toBe(undefined);
    expect(server.deliver).toHaveBeenCalledTimes(2);
  });

  test("kept ones are told apart, whichever is answered first", async () => {
    const { queue, texts } = setup();
    const ids = ["one", "two", "three"].map((text) =>
      queue.keepReply(person, story.id, text),
    );
    queue.discard(ids[0]);
    await queue.sendAlone(ids[2], person);
    expect(texts()).toEqual(["three"]);
    expect(queue.getState().items.map(({ text }) => text)).toEqual(["two"]);
  });
});
