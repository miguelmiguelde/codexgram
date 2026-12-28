import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { abortWith } from "@/abort-with";
import { OutboxQueue } from "@/chat/outbox-queue";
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
    mediaId?: string;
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
    queue.send(bob, "photo", photo);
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
    queue.send(bob, "one", photo);
    const last = queue.send(bob, "two", photo);
    expect(server.upload).toHaveBeenCalledTimes(2);
    two.resolve("m2" as Id<"media">);
    one.resolve("m1" as Id<"media">);
    await last;
    expect(texts()).toEqual(["one", "two"]);
  });

  test("a slow photo doesn't hold up a chat with someone else", async () => {
    const { queue, server, texts } = setup();
    server.upload.mockReturnValueOnce(deferred<Id<"media">>().promise);
    queue.send(bob, "photo", photo);
    await queue.send(carol, "hi carol");
    expect(texts()).toEqual(["hi carol"]);
  });

  test("a failed message steps aside, and is sent once retried", async () => {
    const { queue, server, texts, delivered } = setup();
    server.upload.mockRejectedValueOnce(new Error("offline"));
    queue.send(bob, "photo", photo);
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
    await queue.send(bob, "", photo);
    await queue.retry(queue.getState().items[0].clientId);
    expect(server.upload).toHaveBeenCalledTimes(1);
    expect(delivered[0].mediaId).toBe("media1");
  });

  test("a photo that may have arrived is offered again before another upload", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(new Error("offline"));
    await queue.send(bob, "photo", photo);
    const { clientId, mediaId } = queue.getState().items[0];
    // It did arrive, and was deleted. Only the server can tell, by the same photo.
    server.verify.mockRejectedValue(expired());
    server.upload.mockRejectedValue(new Error("no longer following"));
    await queue.retry(clientId);
    expect(delivered).toEqual([{ clientId, to: bob, text: "photo", mediaId }]);
    expect(server.upload).toHaveBeenCalledTimes(1);
    expect(queue.getState().items).toEqual([]);
  });

  test("one that didn't arrive and ran out is uploaded and checked again", async () => {
    const { queue, server, delivered } = setup();
    server.deliver
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(expired());
    await queue.send(bob, "photo", photo);
    // The new upload can't be checked at first, so it isn't offered unchecked.
    server.verify.mockRejectedValueOnce(new Error("busy"));
    const { clientId } = queue.getState().items[0];
    await queue.retry(clientId);
    expect(delivered).toEqual([]);
    expect(queue.getState().items[0]).toMatchObject({ mediaId: "media2" });
    await queue.retry(clientId);
    expect(server.verify.mock.lastCall).toEqual(["media2"]);
    expect(delivered).toMatchObject([{ clientId, mediaId: "media2" }]);
    expect(server.upload).toHaveBeenCalledTimes(2);
  });

  test("an expired photo is uploaded again under the same ID", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(new Error("down"));
    await queue.send(bob, "", photo);
    const { clientId } = queue.getState().items[0];
    server.deliver.mockRejectedValueOnce(expired());
    await queue.retry(clientId);
    expect(server.upload).toHaveBeenCalledTimes(2);
    expect(delivered).toEqual([
      { clientId, to: bob, text: "", mediaId: "media2" },
    ]);
  });

  test("a photo that runs out while waiting is uploaded again, once", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(expired());
    await queue.send(bob, "", photo);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].mediaId).toBe("media2");

    server.deliver.mockRejectedValue(expired());
    await queue.send(bob, "", photo);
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
    await queue.send(bob, "", photo);
    expect(queue.getState().sentPhotos).toEqual({ client1: photo.uri });
    queue.forgetPhoto("client1");
    expect(queue.getState().sentPhotos).toEqual({});
    const state = queue.getState();
    queue.forgetPhoto("client1");
    expect(queue.getState()).toBe(state);
  });

  test("a discarded message leaves none behind", async () => {
    const { queue, server } = setup();
    await queue.send(bob, "kept", photo);
    server.upload.mockRejectedValueOnce(new Error("offline"));
    await queue.send(bob, "discarded", photo);
    queue.discard("client2");
    expect(queue.getState()).toEqual({
      items: [],
      sentPhotos: { client1: photo.uri },
      delivered: { client1: "message1" },
    });
  });

  test("a delivered photo can be found by the ID it was sent with", async () => {
    const { queue } = setup();
    const seen: string[] = [];
    queue.subscribe(() => {
      const { items, delivered } = queue.getState();
      seen.push(`${items.length} sending, ${delivered.client1}`);
    });
    await queue.send(bob, "", photo);
    // Never in between, which would show a photo as unavailable.
    expect(seen).not.toContain("0 sending, undefined");
    expect(seen.at(-1)).toBe("0 sending, message1");
    await queue.send(bob, "a text needs no entry");
    expect(Object.keys(queue.getState().delivered)).toEqual(["client1"]);
  });

  test("only the latest are remembered, and never fewer than are unsent", async () => {
    const { queue, server } = setup();
    server.upload.mockRejectedValueOnce(new Error("offline"));
    await queue.send(bob, "failed", photo);
    for (let i = 0; i < 105; i++) await queue.send(bob, "", photo);
    const { sentPhotos, delivered } = queue.getState();
    expect(Object.keys(delivered)).toHaveLength(100);
    expect(delivered.client6).toBe(undefined);
    expect(delivered.client7).toBe("message6");
    expect(sentPhotos.client6).toBe(undefined);
    expect(Object.keys(sentPhotos)).toHaveLength(101);
    expect(sentPhotos.client1).toBe(photo.uri);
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
    await context.queue.send(bob, "photo", photo);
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
      delivered: {},
    });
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
    queue.send(bob, "photo", photo);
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
    const other = queue.send(bob, "other", photo);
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
