import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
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

  test("an expired photo is uploaded again under the same ID", async () => {
    const { queue, server, delivered } = setup();
    server.deliver.mockRejectedValueOnce(new Error("down"));
    await queue.send(bob, "", photo);
    const { clientId } = queue.getState().items[0];
    server.verify.mockRejectedValueOnce(expired());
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
    });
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
