/// <reference types="vite/client" />
import presence from "@convex-dev/presence/test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const firstPage = { numItems: 20, cursor: null };
const modules = import.meta.glob("./**/*.ts");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  presence.register(t);
  let sent = 0;
  async function join(name: string) {
    const as = t.withIdentity({
      subject: name,
      tokenIdentifier: `test|${name}`,
    });
    await as.mutation(api.profiles.create, {
      username: name,
      displayName: name,
      usePicture: false,
    });
    const { id } = (await as.query(api.profiles.me))!;
    return {
      as,
      id,
      follow: (profileId: Id<"profiles">, following = true) =>
        as.mutation(api.follows.set, { profileId, following }),
      send(to: Id<"profiles">, text: string, clientId = `c${sent++}`) {
        vi.advanceTimersByTime(5);
        return as.mutation(api.messages.send, { to, text, clientId });
      },
      inbox: async () =>
        (await as.query(api.messages.inbox, { paginationOpts: firstPage }))
          .page,
      thread: (profileId: string) =>
        as.query(api.messages.thread, { profileId }),
      list: (profileId: string, numItems = 20, cursor: string | null = null) =>
        as.query(api.messages.list, {
          profileId,
          paginationOpts: { numItems, cursor },
        }),
      read: (profileId: Id<"profiles">, through: Id<"messages">) =>
        as.mutation(api.messages.markRead, { profileId, through }),
    };
  }
  const [ana, ben, cat] = [
    await join("ana"),
    await join("ben"),
    await join("cat"),
  ];
  await ana.follow(ben.id);
  await ben.follow(ana.id);
  return { t, ana, ben, cat };
}

const texts = (result: { page: { text: string }[] }) =>
  result.page.map((row) => row.text);

test("two members share one live conversation", async () => {
  const { t, ana, ben } = await setup();
  await Promise.all([ana.send(ben.id, " hi "), ben.send(ana.id, "hey")]);
  await ana.send(ben.id, "how are you?");
  expect(await t.run((ctx) => ctx.db.query("conversations").take(5))).toHaveLength(1);
  expect(texts(await ana.list(ben.id))).toEqual(texts(await ben.list(ana.id)));
  expect(texts(await ana.list(ben.id))[0]).toBe("how are you?");
  const [mine, theirs] = [await ana.list(ben.id), await ben.list(ana.id)];
  expect(mine.page[0]).toMatchObject({ outgoing: true, clientId: "c2" });
  expect(theirs.page[0].outgoing).toBe(false);
  expect(theirs.page[0].clientId).toBeUndefined();
});

test("a retried send is delivered once, even after an unfollow", async () => {
  const { ana, ben } = await setup();
  const first = await ana.send(ben.id, "hi", "same");
  await ben.follow(ana.id, false);
  expect(await ana.send(ben.id, "hi", "same")).toBe(first);
  expect((await ana.list(ben.id)).page).toHaveLength(1);
  expect((await ben.inbox())[0].unread).toBe(1);
});

test("only mutual followers can send, and history stays readable", async () => {
  const { ana, ben, cat } = await setup();
  await expect(ana.send(cat.id, "hi")).rejects.toThrow("both follow");
  await cat.follow(ana.id);
  await expect(cat.send(ana.id, "hi")).rejects.toThrow("both follow");
  await expect(ana.send(ana.id, "me")).rejects.toThrow("both follow");
  expect(await ana.inbox()).toEqual([]);

  await ana.send(ben.id, "hi");
  await ben.follow(ana.id, false);
  for (const [me, other] of [[ana, ben], [ben, ana]]) {
    await expect(me.send(other.id, "again")).rejects.toThrow("both follow");
    expect((await me.thread(other.id))?.canSend).toBe(false);
    expect(texts(await me.list(other.id))).toEqual(["hi"]);
  }
  await ben.follow(ana.id);
  await ben.send(ana.id, "back");
  expect(texts(await ana.list(ben.id))).toEqual(["back", "hi"]);
});

test("unread counts are private and clear when read", async () => {
  const { ana, ben } = await setup();
  await ana.send(ben.id, "one");
  const two = await ana.send(ben.id, "two");
  expect(await ben.inbox()).toMatchObject([
    { text: "two", outgoing: false, unread: 2, person: { username: "ana" } },
  ]);
  expect(await ana.inbox()).toMatchObject([{ outgoing: true, unread: 0 }]);
  expect((await ben.thread(ana.id))?.unread).toBe(2);
  const before = await ana.thread(ben.id);
  await ben.read(ana.id, two);
  expect((await ben.inbox())[0].unread).toBe(0);
  expect(await ana.thread(ben.id)).toEqual(before);
});

test("online status is only for mutual followers, and can't be faked", async () => {
  const { ana, ben, cat } = await setup();
  await ana.send(ben.id, "hi");
  const online = async () => (await ana.inbox())[0].online;
  const beat = (who: typeof ana, userId: string) =>
    who.as.mutation(api.presence.heartbeat, {
      roomId: userId,
      userId,
      sessionId: "phone",
      interval: 30000,
    });
  expect(await online()).toBe(false);
  await beat(cat, ben.id);
  expect(await online()).toBe(false);
  const { sessionToken } = await beat(ben, ben.id);
  expect(await online()).toBe(true);
  await ben.follow(ana.id, false);
  expect(await online()).toBe(false);
  await ben.follow(ana.id);
  await ben.as.mutation(api.presence.disconnect, { sessionToken });
  expect(await online()).toBe(false);
});

test("contacts are the people who follow back", async () => {
  const { ana, ben, cat } = await setup();
  await ana.follow(cat.id);
  const contacts = await ana.as.query(api.messages.contacts, {
    paginationOpts: firstPage,
  });
  expect(contacts.page.map((person) => person.id)).toEqual([ben.id]);
});

test("nobody else can reach a conversation", async () => {
  const { t, ana, ben, cat } = await setup();
  await ana.send(ben.id, "secret");
  for (const other of [ana, ben]) {
    expect((await cat.list(other.id)).page).toEqual([]);
    expect((await cat.thread(other.id))?.unread).toBe(0);
  }
  expect(await cat.inbox()).toEqual([]);
  const inbox = await t.query(api.messages.inbox, { paginationOpts: firstPage });
  expect(inbox.page).toEqual([]);
  expect(await t.query(api.messages.thread, { profileId: ana.id })).toBeNull();
  await expect(
    t.mutation(api.messages.send, { to: ana.id, text: "x", clientId: "x" }),
  ).rejects.toThrow("Sign in");
  expect(await ana.thread("nonsense")).toBeNull();
  expect(await ana.thread(ana.id)).toBeNull();
  expect((await ana.list("nonsense")).page).toEqual([]);
});

test("messages are validated, paginated and rate limited", async () => {
  const { ana, ben } = await setup();
  await expect(ana.send(ben.id, "  ")).rejects.toThrow("Write a message");
  await expect(ana.send(ben.id, "x".repeat(2001))).rejects.toThrow("2,000");
  for (let i = 0; i < 5; i++) await ana.send(ben.id, String(i));
  const first = await ben.list(ana.id, 3);
  const second = await ben.list(ana.id, 3, first.continueCursor);
  expect([...texts(first), ...texts(second)]).toEqual(["4", "3", "2", "1", "0"]);
  await expect(
    (async () => {
      for (let i = 0; i < 70; i++) await ana.send(ben.id, "spam");
    })(),
  ).rejects.toThrow("too often");
});

test("the profile offers messaging only between mutual followers", async () => {
  const { ana, ben, cat } = await setup();
  const canMessage = async (id: string) =>
    (await ana.as.query(api.profiles.get, { id }))?.canMessage;
  expect(await canMessage(ben.id)).toBe(true);
  expect(await canMessage(cat.id)).toBe(false);
  expect(await canMessage(ana.id)).toBe(false);
});

/** A stand-in for Cloudinary that remembers which files exist. */
function fakeCloudinary() {
  const files = new Set<string>();
  const calls: string[] = [];
  const details = { width: 1200, height: 800, version: 7 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: { body?: URLSearchParams }) => {
      calls.push(input);
      if (input.endsWith("/image/rename")) {
        const from = init!.body!.get("from_public_id")!;
        if (!files.delete(from)) return new Response("", { status: 404 });
        files.add(init!.body!.get("to_public_id")!);
        return Response.json(details);
      }
      if (input.endsWith("/image/destroy")) {
        files.delete(init!.body!.get("public_id")!);
        return Response.json({ result: "ok" });
      }
      const id = input.slice(input.indexOf("codexgram/"));
      if (!files.has(id)) return new Response("", { status: 404 });
      return input.includes("/resources/")
        ? Response.json(details)
        : new Response("pixels", { headers: { "Content-Type": "image/webp" } });
    }),
  );
  return { files, calls };
}
afterEach(() => void vi.unstubAllGlobals());

type Member = Awaited<ReturnType<typeof setup>>["ana"];

async function authorize(
  who: Member,
  to: Id<"profiles">,
  files: Set<string>,
) {
  const { mediaId, fields } = await who.as.mutation(api.media.authorizeUpload, {
    purpose: "message",
    to,
  });
  files.add(fields.public_id);
  return mediaId;
}

async function upload(who: Member, to: Id<"profiles">, files: Set<string>) {
  const mediaId = await authorize(who, to, files);
  await who.as.action(api.media.verify, { mediaId });
  return mediaId;
}

const sendPhoto = (
  who: Member,
  to: Id<"profiles">,
  mediaId: Id<"media">,
  text = "",
  clientId = "photo",
) => who.as.mutation(api.messages.send, { to, text, mediaId, clientId });

test("photos arrive with an optional caption, and once when retried", async () => {
  const { files } = fakeCloudinary();
  const { ana, ben } = await setup();
  const mediaId = await upload(ana, ben.id, files);
  const id = await sendPhoto(ana, ben.id, mediaId);
  expect(await sendPhoto(ana, ben.id, mediaId)).toBe(id);
  expect((await ben.list(ana.id)).page).toMatchObject([
    { id, text: "", photo: { ratio: 1.5 }, outgoing: false },
  ]);
  expect(await ben.inbox()).toMatchObject([{ photo: true, unread: 1 }]);
  await sendPhoto(ana, ben.id, await upload(ana, ben.id, files), " Look ", "second");
  expect(texts(await ben.list(ana.id))).toEqual(["Look", ""]);
  await expect(ana.send(ben.id, " ")).rejects.toThrow("Write a message");
});

test("only the two members can open a photo or its thumbnail", async () => {
  const { files } = fakeCloudinary();
  const { t, ana, ben, cat } = await setup();
  const id = await sendPhoto(ana, ben.id, await upload(ana, ben.id, files));
  // Being friends with a member, or in another chat with them, isn't enough.
  await cat.follow(ana.id);
  await ana.follow(cat.id);
  await cat.send(ana.id, "hi");
  for (const size of ["thumbnail", "full"]) {
    const path = `/chat-photos/${id}/${size}`;
    for (const who of [ana, ben]) {
      const response = await who.as.fetch(path);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("pixels");
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    }
    expect((await t.fetch(path)).status).toBe(401);
    const refused = await cat.as.fetch(path);
    expect(refused.status).toBe(404);
    expect(await refused.text()).toBe("");
  }
  for (const path of [`${id}/original`, `${id}`, "nonsense/full"])
    expect((await ana.as.fetch(`/chat-photos/${path}`)).status).toBe(404);
  // History, photos included, stays readable after an unfollow.
  await ben.follow(ana.id, false);
  expect((await ben.as.fetch(`/chat-photos/${id}/full`)).status).toBe(200);
});

test("no Cloudinary link reaches a phone, and the uploader's stops working", async () => {
  const { files } = fakeCloudinary();
  const { ana, ben } = await setup();
  const mediaId = await upload(ana, ben.id, files);
  expect([...files]).toEqual([`codexgram/chat/${mediaId}`]);
  const id = await sendPhoto(ana, ben.id, mediaId, "hi");
  const seen = [
    await ben.list(ana.id),
    await ana.list(ben.id),
    await ben.inbox(),
    await ben.thread(ana.id),
    [...(await ben.as.fetch(`/chat-photos/${id}/full`)).headers],
  ];
  expect(JSON.stringify(seen)).not.toMatch(/cloudinary|codexgram\//);
  expect(JSON.stringify(seen)).not.toContain(mediaId);
});

test("a photo must be the sender's own, verified, unused and meant for chat", async () => {
  const { files } = fakeCloudinary();
  const { ana, ben } = await setup();
  const refused = (who: Member, to: Id<"profiles">, id: Id<"media">, key: string) =>
    expect(sendPhoto(who, to, id, "", key)).rejects.toThrow("can’t be used");
  await refused(ana, ben.id, await authorize(ana, ben.id, files), "unverified");
  const mediaId = await upload(ana, ben.id, files);
  await refused(ben, ana.id, mediaId, "not mine");
  await expect(
    ben.as.action(api.media.verify, { mediaId: await authorize(ana, ben.id, files) }),
  ).rejects.toThrow("can’t be used");
  await sendPhoto(ana, ben.id, mediaId);
  await refused(ana, ben.id, mediaId, "used twice");

  const post = await ana.as.mutation(api.media.authorizeUpload, { purpose: "post" });
  files.add(post.fields.public_id);
  await ana.as.action(api.media.verify, { mediaId: post.mediaId });
  await refused(ana, ben.id, post.mediaId, "a post's");
  // The other way round would publish a private photo.
  const secret = await upload(ana, ben.id, files);
  await expect(
    ana.as.mutation(api.posts.create, { mediaId: secret, caption: "" }),
  ).rejects.toThrow();
  await expect(
    ana.as.mutation(api.profiles.update, {
      username: "ana",
      displayName: "Ana",
      bio: "",
      avatarMediaId: secret,
    }),
  ).rejects.toThrow();
});

test("verifying again after an interruption finds the moved photo", async () => {
  const { files } = fakeCloudinary();
  const { ana, ben } = await setup();
  const mediaId = await authorize(ana, ben.id, files);
  files.clear();
  await expect(ana.as.action(api.media.verify, { mediaId })).rejects.toThrow(
    "didn’t finish uploading",
  );
  files.add(`codexgram/chat/${mediaId}`);
  vi.advanceTimersByTime(3000);
  await ana.as.action(api.media.verify, { mediaId });
  await sendPhoto(ana, ben.id, mediaId);
  expect((await ben.list(ana.id)).page).toHaveLength(1);
});

test("unsent photos are deleted after a day, and sent ones are kept", async () => {
  const { files } = fakeCloudinary();
  const { t, ana, ben } = await setup();
  const sent = await upload(ana, ben.id, files);
  await sendPhoto(ana, ben.id, sent);
  await upload(ana, ben.id, files);
  await authorize(ana, ben.id, files);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect([...files]).toEqual([`codexgram/chat/${sent}`]);
});
