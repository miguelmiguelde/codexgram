import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { backend, page } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Member = Awaited<ReturnType<ReturnType<typeof backend>["join"]>>;

/** Ana and Ben follow each other. Cat follows Ana, who doesn't follow back. */
async function setup() {
  const s = backend();
  const [ana, ben] = await s.friends("ana", "ben");
  const cat = await s.join("cat");
  await cat.follow(ana.id);
  let shares = 0;
  const share = (
    by: Member,
    to: Member,
    postId: Id<"posts">,
    clientId = `s${shares++}`,
  ) => {
    vi.advanceTimersByTime(5);
    return by.as.mutation(api.messages.send, {
      to: to.id,
      text: "",
      mediaIds: [],
      postId,
      clientId,
    });
  };
  const chat = async (by: Member, other: Member) =>
    (await by.as.query(api.messages.list, { profileId: other.id, ...page() }))
      .page;
  const inbox = async (by: Member) =>
    (await by.as.query(api.messages.inbox, page())).page;
  const stored = () =>
    s.t.run(async (ctx) => (await ctx.db.query("sharedPosts").collect()).length);
  const settle = () => s.t.finishAllScheduledFunctions(vi.runAllTimers);
  return { ...s, ana, ben, cat, share, chat, inbox, stored, settle };
}

test("a shared post arrives as a reference to the original", async () => {
  const { t, ana, ben, cat, share, chat, inbox, calls, files } = await setup();
  const postId = await cat.post("by cat");
  const before = [calls.length, files.size];
  const id = await share(ana, ben, postId);
  const { photo } = (await ben.as.query(api.posts.get, { id: postId }))!;
  const post = {
    id: postId,
    author: { username: "cat" },
    photo,
    caption: "by cat",
  };
  expect(await chat(ben, ana)).toMatchObject([
    { id, outgoing: false, photos: [], post },
  ]);
  expect(await chat(ana, ben)).toMatchObject([{ id, outgoing: true, post }]);
  // No other file, and no media of its own.
  expect([calls.length, files.size]).toEqual(before);
  const media = await t.run((ctx) => ctx.db.query("media").collect());
  expect(media).toHaveLength(1);
  expect(await inbox(ben)).toMatchObject([
    { text: "Shared a post", photo: false, unread: 1 },
  ]);
  expect(await ben.as.query(api.messages.unreadTotal, {})).toBe(1);
});

test("only people who follow each other can share, whatever the app asks", async () => {
  const { t, ana, ben, cat, share, stored } = await setup();
  const postId = await ana.post();
  const refused = "once you both follow each other";
  await expect(share(cat, ana, postId)).rejects.toThrow(refused);
  await expect(share(ana, cat, postId)).rejects.toThrow(refused);
  await expect(share(ana, ana, postId)).rejects.toThrow(refused);
  await ben.follow(ana.id, false);
  await expect(share(ana, ben, postId)).rejects.toThrow(refused);
  await expect(
    t.mutation(api.messages.send, {
      to: ben.id,
      text: "",
      postId,
      clientId: "x",
    }),
  ).rejects.toThrow("Sign in");
  expect(await stored()).toBe(0);
});

test("nobody outside the chat can see what was shared", async () => {
  const { t, ana, ben, cat, share, chat, inbox } = await setup();
  const id = await share(ana, ben, await ana.post("between us"));
  for (const other of [ana, ben]) expect(await chat(cat, other)).toEqual([]);
  expect(await inbox(cat)).toEqual([]);
  expect(
    await cat.as.query(api.messages.photos, {
      profileId: ana.id,
      from: id,
      direction: "older",
      ...page(),
    }),
  ).toMatchObject({ page: [] });
  expect(
    (await t.query(api.messages.list, { profileId: ana.id, ...page() })).page,
  ).toEqual([]);
  await expect(
    cat.as.mutation(api.messages.remove, { id, scope: "me" }),
  ).rejects.toThrow("can’t be deleted");
});

test("a retry arrives once, also after the post or the follow is gone", async () => {
  const { ana, ben, share, chat } = await setup();
  const postId = await ana.post();
  const [id, again] = await Promise.all([
    share(ana, ben, postId, "same"),
    share(ana, ben, postId, "same"),
  ]);
  expect(again).toBe(id);
  await ben.follow(ana.id, false);
  await ana.as.mutation(api.posts.remove, { id: postId });
  expect(await share(ana, ben, postId, "same")).toBe(id);
  expect(await chat(ben, ana)).toHaveLength(1);
});

test("the same client ID can't stand for another post, or a text", async () => {
  const { ana, ben, share } = await setup();
  const [one, two] = [await ana.post(), await ana.post()];
  await share(ana, ben, one, "same");
  const different = "already sent differently";
  await expect(share(ana, ben, two, "same")).rejects.toThrow(different);
  await expect(
    ana.send(ben.id, "Shared a post", { clientId: "same" }),
  ).rejects.toThrow(different);
  await ana.send(ben.id, "Shared a post", { clientId: "text" });
  await expect(share(ana, ben, one, "text")).rejects.toThrow(different);
});

test("a shared post comes by itself", async () => {
  const { ana, ben, stored } = await setup();
  const postId = await ana.post();
  const send = (extra: object) =>
    ana.as.mutation(api.messages.send, {
      to: ben.id,
      text: "",
      postId,
      clientId: "x",
      ...extra,
    });
  const mediaIds = [await ana.upload("message", ben.id)];
  for (const extra of [{ text: "look" }, { mediaIds }])
    await expect(send(extra)).rejects.toThrow("message of their own");
  expect(await stored()).toBe(0);
});

test("a deleted post is unavailable to both, and nothing of it is left", async () => {
  const { ana, ben, cat, share, chat, settle } = await setup();
  const postId = await cat.post("a secret caption");
  await share(ana, ben, postId);
  await cat.as.mutation(api.posts.remove, { id: postId });
  for (const [by, other] of [
    [ana, ben],
    [ben, ana],
  ] as const) {
    const rows = await chat(by, other);
    expect(rows).toMatchObject([{ post: null }]);
    expect(JSON.stringify(rows)).not.toMatch(/secret|\/photos\/|cat/);
  }
  await settle();
  expect(await chat(ben, ana)).toMatchObject([{ post: null }]);
  await expect(share(ana, ben, postId)).rejects.toThrow("no longer available");
});

test("the preview follows the original", async () => {
  const { ana, ben, share, chat } = await setup();
  await share(ana, ben, await ana.post());
  await ana.as.mutation(api.profiles.update, { username: "ana2" });
  expect(await chat(ben, ana)).toMatchObject([
    { post: { author: { username: "ana2" } } },
  ]);
});

test("deleting the message keeps the post, and a retry can't bring it back", async () => {
  const { ana, ben, share, chat, inbox, stored } = await setup();
  const postId = await ana.post();
  await ana.send(ben.id, "before");
  const id = await share(ana, ben, postId, "same");
  await ben.as.mutation(api.messages.remove, { id, scope: "me" });
  expect(await chat(ben, ana)).toHaveLength(1);
  expect(await inbox(ben)).toMatchObject([{ text: "before", unread: 1 }]);
  expect(await chat(ana, ben)).toMatchObject([{ post: { id: postId } }, {}]);
  await ana.as.mutation(api.messages.remove, { id, scope: "everyone" });
  expect(await stored()).toBe(0);
  expect(await share(ana, ben, postId, "same")).toBe(id);
  await expect(share(ana, ben, await ana.post(), "same")).rejects.toThrow(
    "already sent differently",
  );
  expect(await chat(ana, ben)).toHaveLength(1);
  expect(await ben.as.query(api.posts.get, { id: postId })).not.toBe(null);
});

test("texts and photos are as they were, next to a shared post", async () => {
  const { ana, ben, share, chat } = await setup();
  await ana.send(ben.id, "hello");
  const mediaId = await ana.upload("message", ben.id);
  await ana.send(ben.id, "caption", { mediaIds: [mediaId] });
  await share(ana, ben, await ana.post());
  // Written by hand, so it's only a text.
  await ana.send(ben.id, "Shared a post");
  const rows = await chat(ben, ana);
  expect(rows.map(({ text, photos }) => [text, photos.length])).toEqual([
    ["Shared a post", 0],
    ["Shared a post", 0],
    ["caption", 1],
    ["hello", 0],
  ]);
  expect(rows.map((row) => "post" in row && row.post !== undefined)).toEqual([
    false,
    true,
    false,
    false,
  ]);
});
