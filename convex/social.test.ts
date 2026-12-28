/// <reference types="vite/client" />
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sign } from "./model/cloudinary";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const firstPage = { numItems: 10, cursor: null };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ width: 1200, height: 800, version: 7, result: "ok" }),
    ),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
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
    async function upload(purpose: "post" | "avatar" = "post") {
      const { mediaId } = await as.mutation(api.media.authorizeUpload, {
        purpose,
      });
      await as.action(api.media.verify, { mediaId });
      return mediaId;
    }
    async function post(caption = "") {
      const mediaId = await upload();
      vi.advanceTimersByTime(5);
      return await as.mutation(api.posts.create, { mediaId, caption });
    }
    const me = async () => (await as.query(api.profiles.me))!;
    const get = async (postId: Id<"posts">) =>
      (await as.query(api.posts.get, { id: postId }))!;
    const follow = (profileId: Id<"profiles">, following = true) =>
      as.mutation(api.follows.set, { profileId, following });
    const feed = async () =>
      (await as.query(api.posts.feed, { paginationOpts: firstPage })).page.map(
        (row) => row.caption,
      );
    return { as, id, upload, post, me, get, follow, feed };
  }
  return { t, join };
}

test("signs parameters like Cloudinary's documented example", async () => {
  expect(
    await sign(
      {
        timestamp: "1315060510",
        public_id: "sample_image",
        eager: "w_400,h_300,c_pad|w_260,h_200,c_crop",
      },
      "abcd",
    ),
  ).toBe("bfd09f95f331f558cbd1320e67aa8d488770583e");
});

test("signed-out callers can't read or write", async () => {
  const { t, join } = setup();
  const ana = await join("ana");
  const postId = await ana.post("hi");
  expect(await t.query(api.posts.get, { id: postId })).toBeNull();
  expect(
    (await t.query(api.posts.explore, { paginationOpts: firstPage })).page,
  ).toEqual([]);
  expect(await t.query(api.profiles.search, { term: "ana" })).toEqual([]);
  await expect(
    t.mutation(api.likes.set, { postId, liked: true }),
  ).rejects.toThrow("Sign in");
  await expect(
    t.mutation(api.media.authorizeUpload, { purpose: "post" }),
  ).rejects.toThrow("Sign in");
});

test("sign-in creates one profile and usernames stay unique", async () => {
  const { t, join } = setup();
  const ana = await join("ana");
  const again = { username: "other", displayName: "Other", usePicture: false };
  await ana.as.mutation(api.profiles.create, again);
  expect((await ana.me()).username).toBe("ana");

  const twin = t.withIdentity({ subject: "2", tokenIdentifier: "test|2" });
  await expect(
    twin.mutation(api.profiles.create, { ...again, username: "ANA" }),
  ).rejects.toThrow("taken");
  await twin.mutation(api.profiles.create, again);
  expect((await twin.query(api.profiles.me))!.username).toBe("other");
  await expect(
    twin.mutation(api.profiles.update, {
      username: "Ana",
      displayName: "Twin",
      bio: "",
    }),
  ).rejects.toThrow("taken");
  expect(
    await twin.query(api.profiles.usernameAvailable, { username: "ANA" }),
  ).toBe(false);
});

test("publishing needs a verified upload owned by the caller, once", async () => {
  const { join } = setup();
  const ana = await join("ana");
  const ben = await join("ben");
  const { mediaId } = await ana.as.mutation(api.media.authorizeUpload, {
    purpose: "post",
  });
  const publish = { mediaId, caption: "hi" };
  await expect(ana.as.mutation(api.posts.create, publish)).rejects.toThrow(
    "didn’t finish",
  );
  await expect(ben.as.action(api.media.verify, { mediaId })).rejects.toThrow(
    "can’t be used",
  );
  await ana.as.action(api.media.verify, { mediaId });
  await expect(ben.as.mutation(api.posts.create, publish)).rejects.toThrow(
    "can’t be used",
  );
  const first = await ana.as.mutation(api.posts.create, publish);
  expect(await ana.as.mutation(api.posts.create, publish)).toBe(first);
  expect((await ana.me()).posts).toBe(1);
  const post = await ana.get(first);
  expect(post.ratio).toBe(1.5);
  expect(post.photo).toBe(`/photos/${mediaId}/full`);
});

test("a missing upload can't be verified", async () => {
  const { join } = setup();
  const ana = await join("ana");
  vi.mocked(fetch).mockResolvedValueOnce(new Response("", { status: 404 }));
  await expect(ana.upload()).rejects.toThrow("didn’t finish");
});

test("likes are idempotent and per member", async () => {
  const { join } = setup();
  const ana = await join("ana");
  const ben = await join("ben");
  const postId = await ana.post();
  await ben.as.mutation(api.likes.set, { postId, liked: true });
  await ben.as.mutation(api.likes.set, { postId, liked: true });
  expect(await ben.get(postId)).toMatchObject({ likes: 1, liked: true });
  expect(await ana.get(postId)).toMatchObject({ likes: 1, liked: false });
  await ben.as.mutation(api.likes.set, { postId, liked: false });
  await ben.as.mutation(api.likes.set, { postId, liked: false });
  expect(await ben.get(postId)).toMatchObject({ likes: 0, liked: false });
});

test("follows drive the feed, newest first, without duplicates", async () => {
  const { join } = setup();
  const ana = await join("ana");
  const ben = await join("ben");
  const cam = await join("cam");
  await ben.post("ben 1");
  await ana.post("ana 1");
  await cam.post("cam 1");
  await ben.post("ben 2");
  expect(await ana.feed()).toEqual(["ana 1"]);

  await ana.follow(ben.id);
  await ana.follow(ben.id);
  expect(await ana.feed()).toEqual(["ben 2", "ana 1", "ben 1"]);
  expect((await ana.me()).followed).toBe(1);
  expect((await ben.me()).followers).toBe(1);
  await expect(ana.follow(ana.id)).rejects.toThrow("yourself");

  await ana.follow(ben.id, false);
  await ana.follow(ben.id, false);
  expect(await ana.feed()).toEqual(["ana 1"]);
  expect((await ben.me()).followers).toBe(0);
});

test("feed pages don't skip or repeat posts", async () => {
  const { join } = setup();
  const ana = await join("ana");
  const ben = await join("ben");
  await ana.follow(ben.id);
  for (let i = 0; i < 5; i++) await (i % 2 ? ana : ben).post(String(i));
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 5; page++) {
    const result: any = await ana.as.query(api.posts.feed, {
      paginationOpts: { numItems: 2, cursor },
    });
    seen.push(...result.page.map((row: any) => row.caption));
    cursor = result.continueCursor;
    if (result.isDone) break;
  }
  expect(seen).toEqual(["4", "3", "2", "1", "0"]);
});

test("comments thread, and only their author can change them", async () => {
  const { join } = setup();
  const ana = await join("ana");
  const ben = await join("ben");
  const postId = await ana.post();
  const add = (who: typeof ana, text: string, replyTo?: Id<"comments">) =>
    who.as.mutation(api.comments.add, { postId, text, replyTo });
  const texts = async () =>
    (
      await ana.as.query(api.comments.list, {
        postId,
        paginationOpts: firstPage,
      })
    ).page
      .reverse()
      .flatMap((row) => [row, ...row.replies.reverse()])
      .map((row) => row.text);

  const first = await add(ben, "first");
  await add(ana, "second");
  const reply = await add(ana, "reply", first);
  const nested = await add(ben, "nested", reply);
  expect(await texts()).toEqual(["first", "reply", "nested", "second"]);
  expect((await ana.get(postId)).comments).toBe(4);

  await expect(add(ana, "   ")).rejects.toThrow("Write a comment");
  await expect(
    ana.as.mutation(api.comments.edit, { id: first, text: "x" }),
  ).rejects.toThrow("can’t be changed");
  await expect(
    ana.as.mutation(api.comments.remove, { id: first }),
  ).rejects.toThrow("can’t be changed");

  // The deleted parent stays as a placeholder until its last reply goes.
  await ben.as.mutation(api.comments.remove, { id: first });
  expect(await texts()).toEqual(["", "reply", "nested", "second"]);
  await ana.as.mutation(api.comments.remove, { id: reply });
  await ben.as.mutation(api.comments.remove, { id: nested });
  expect(await texts()).toEqual(["second"]);
  expect((await ana.get(postId)).comments).toBe(1);
});

test("a reply can't point at a comment on another post", async () => {
  const { join } = setup();
  const ana = await join("ana");
  const one = await ana.post();
  const two = await ana.post();
  const replyTo = await ana.as.mutation(api.comments.add, {
    postId: one,
    text: "hi",
  });
  await expect(
    ana.as.mutation(api.comments.add, { postId: two, text: "hey", replyTo }),
  ).rejects.toThrow("deleted");
});

test("only the owner deletes a post, and its records go with it", async () => {
  const { t, join } = setup();
  const ana = await join("ana");
  const ben = await join("ben");
  const postId = await ana.post();
  await ben.as.mutation(api.likes.set, { postId, liked: true });
  await ben.as.mutation(api.comments.add, { postId, text: "nice" });
  await expect(
    ben.as.mutation(api.posts.remove, { id: postId }),
  ).rejects.toThrow("your own");
  await ana.as.mutation(api.posts.remove, { id: postId });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect((await ana.me()).posts).toBe(0);
  const left = await t.run(async (ctx) => [
    ...(await ctx.db.query("likes").collect()),
    ...(await ctx.db.query("comments").collect()),
    ...(await ctx.db.query("media").collect()),
  ]);
  expect(left).toEqual([]);
  expect(vi.mocked(fetch).mock.lastCall?.[0]).toContain("/image/destroy");
});

test("cleanup drops abandoned uploads but keeps published photos", async () => {
  const { t, join } = setup();
  const ana = await join("ana");
  const abandoned = await ana.upload();
  const kept = (await t.run(async (ctx) =>
    ctx.db.get("posts", await ana.post()),
  ))!.mediaId;
  await t.mutation(internal.media.expire, { mediaId: abandoned });
  await t.mutation(internal.media.expire, { mediaId: kept });
  const media = await t.run((ctx) => ctx.db.query("media").collect());
  expect(media.map((row) => row._id)).toEqual([kept]);
});

test("an avatar must be the member's own avatar upload", async () => {
  const { join } = setup();
  const ana = await join("ana");
  const ben = await join("ben");
  const save = (avatarMediaId: Id<"media">) =>
    ana.as.mutation(api.profiles.update, {
      username: "ana",
      displayName: "Ana",
      bio: "",
      avatarMediaId,
    });
  await expect(save(await ben.upload("avatar"))).rejects.toThrow("can’t");
  await expect(save(await ana.upload("post"))).rejects.toThrow("can’t");
  await save(await ana.upload("avatar"));
  expect((await ana.me()).avatar).toMatch(/^\/photos\/.+\/avatar$/);
});

test("rapid comments are rate limited", async () => {
  const { join } = setup();
  const ana = await join("ana");
  const postId = await ana.post();
  const add = () => ana.as.mutation(api.comments.add, { postId, text: "x" });
  for (let i = 0; i < 20; i++) await add();
  await expect(add()).rejects.toThrow("too often");
});

test("profiles load by their real ID, and a bad ID isn't an error", async () => {
  const { t, join } = setup();
  const ana = await join("ana");
  const ben = await join("ben");
  await ana.follow(ben.id);
  expect(await ana.as.query(api.profiles.get, { id: ben.id })).toMatchObject({
    id: ben.id,
    username: "ben",
    own: false,
    following: true,
    followers: 1,
  });
  const missing = await ana.post();
  for (const id of ["nope", missing])
    expect(await ana.as.query(api.profiles.get, { id })).toBeNull();
  expect(await t.query(api.profiles.get, { id: ben.id })).toBeNull();
});
