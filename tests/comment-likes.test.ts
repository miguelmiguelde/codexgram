import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { backend, page } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Member = Awaited<ReturnType<ReturnType<typeof backend>["join"]>>;

async function setup(limits = false) {
  const s = backend({ transactionLimits: limits });
  const [ana, ben] = [await s.join("ana"), await s.join("ben")];
  const postId = await ana.post();
  const comment = (by: Member, replyTo?: Id<"comments">) =>
    by.as.mutation(api.comments.add, { postId, text: "hi", replyTo });
  const like = (by: Member, commentId: Id<"comments">, liked = true) =>
    by.as.mutation(api.likes.setForComment, { commentId, liked });
  /** What a member sees below a comment or reply. */
  async function seen(by: Member, id: Id<"comments">) {
    const list = await by.as.query(api.comments.list, { postId, ...page() });
    const row = list.page
      .flatMap((thread) => [thread, ...thread.replies])
      .find((one) => one.id === id);
    return row && [row.likes, row.liked];
  }
  const stored = () =>
    s.t.run(async (ctx) => ({
      likes: (await ctx.db.query("commentLikes").collect()).length,
      counts: (await ctx.db.query("commentLikeCounts").collect()).map(
        (row) => row.likes,
      ),
    }));
  /** Likes by many others, as if each had tapped. */
  async function crowd(commentId: Id<"comments">, count: number) {
    const ids = await s.seedProfiles(count, `x${commentId}`);
    await s.t.run(async (ctx) => {
      for (const profileId of ids)
        await ctx.db.insert("commentLikes", { commentId, profileId });
      await ctx.db.insert("commentLikeCounts", { commentId, likes: count });
    });
  }
  const settle = () => s.t.finishAllScheduledFunctions(vi.runAllTimers);
  return { ...s, ana, ben, postId, comment, like, seen, stored, crowd, settle };
}
const none = { likes: 0, counts: [] };

test("comments and replies are liked per member, and everyone sees the count", async () => {
  const { ana, ben, comment, like, seen } = await setup();
  const root = await comment(ana);
  const reply = await comment(ben, root);
  expect(await seen(ana, root)).toEqual([0, false]);
  await like(ana, root);
  await like(ben, root);
  await like(ana, reply);
  expect(await seen(ana, root)).toEqual([2, true]);
  expect(await seen(ana, reply)).toEqual([1, true]);
  expect(await seen(ben, reply)).toEqual([1, false]);
  await like(ana, root, false);
  expect(await seen(ana, root)).toEqual([1, false]);
  expect(await seen(ben, root)).toEqual([1, true]);
});

test("replies that are loaded later have their likes too", async () => {
  const { ana, ben, comment, like } = await setup();
  const root = await comment(ana);
  const reply = await comment(ana, root);
  await like(ben, reply);
  const { page: rows } = await ben.as.query(api.comments.replies, {
    parentId: root,
    ...page(),
  });
  expect(rows).toMatchObject([{ id: reply, likes: 1, liked: true }]);
});

test("repeating a like or an unlike changes nothing", async () => {
  const { ana, comment, like, stored } = await setup();
  const id = await comment(ana);
  await like(ana, id, false);
  expect(await stored()).toEqual(none);
  await Promise.all([like(ana, id), like(ana, id), like(ana, id)]);
  expect(await stored()).toEqual({ likes: 1, counts: [1] });
  await Promise.all([like(ana, id, false), like(ana, id, false)]);
  expect(await stored()).toEqual(none);
});

test("a run of quick taps ends with the last one", async () => {
  const { ana, ben, comment, like, seen, stored } = await setup();
  const id = await comment(ana);
  await like(ben, id);
  await Promise.all(
    [true, false, true, false, true].map((liked) => like(ana, id, liked)),
  );
  expect(await seen(ana, id)).toEqual([2, true]);
  expect(await stored()).toEqual({ likes: 2, counts: [2] });
});

test("liking too often is refused, and liking posts goes on", async () => {
  const { ana, postId, comment, like, stored } = await setup();
  const id = await comment(ana);
  for (let i = 0; i < 60; i++) await like(ana, id, i % 2 === 0);
  await expect(like(ana, id)).rejects.toThrow("too often");
  expect(await stored()).toEqual(none);
  await ana.as.mutation(api.likes.set, { postId, liked: true });
});

test("only members can like, and only comments that are there", async () => {
  const { t, ana, ben, postId, comment, like, stored } = await setup();
  const [root, gone] = [await comment(ana), await comment(ana)];
  await expect(
    t.mutation(api.likes.setForComment, { commentId: root, liked: true }),
  ).rejects.toThrow("Sign in");
  await ana.as.mutation(api.comments.remove, { id: gone });
  await expect(like(ben, gone)).rejects.toThrow("no longer available");
  // Its post is gone, but the cleanup hasn't got to the comment.
  await ana.as.mutation(api.posts.remove, { id: postId });
  await expect(like(ben, root)).rejects.toThrow("no longer available");
  expect(await stored()).toEqual(none);
});

test("editing a comment keeps its likes", async () => {
  const { ana, ben, comment, like, seen } = await setup();
  const id = await comment(ana);
  await like(ben, id);
  await ana.as.mutation(api.comments.edit, { id, text: "changed" });
  expect(await seen(ben, id)).toEqual([1, true]);
});

describe("deleting", () => {
  test("a comment or reply removes its likes, and no others", async () => {
    const { ana, ben, comment, like, seen, stored } = await setup();
    const [root, other] = [await comment(ana), await comment(ana)];
    const reply = await comment(ana, root);
    for (const id of [root, other, reply]) await like(ben, id);
    await ana.as.mutation(api.comments.remove, { id: reply });
    expect(await stored()).toEqual({ likes: 2, counts: [1, 1] });
    await ana.as.mutation(api.comments.remove, { id: root });
    expect(await stored()).toEqual({ likes: 1, counts: [1] });
    expect(await seen(ben, other)).toEqual([1, true]);
  });

  test("a comment that has replies loses its likes, and they keep theirs", async () => {
    const { t, ana, ben, comment, like, seen, stored } = await setup();
    const root = await comment(ana);
    const reply = await comment(ben, root);
    await like(ben, root);
    await like(ana, reply);
    await ana.as.mutation(api.comments.remove, { id: root });
    expect(await seen(ben, root)).toEqual([0, false]);
    expect(await seen(ana, reply)).toEqual([1, true]);
    await expect(like(ben, root)).rejects.toThrow("no longer available");
    // With its last reply, the comment itself goes as well.
    await ben.as.mutation(api.comments.remove, { id: reply });
    expect(await stored()).toEqual(none);
    expect(await t.run((ctx) => ctx.db.query("comments").collect())).toEqual(
      [],
    );
  });

  test("a comment with very many likes is cleaned up in batches", async () => {
    const { ana, comment, crowd, seen, stored, settle } = await setup(true);
    const id = await comment(ana);
    await comment(ana, id);
    await crowd(id, 1250);
    expect(await seen(ana, id)).toEqual([1250, false]);
    await ana.as.mutation(api.comments.remove, { id });
    // The likes may still be going, but nobody sees them.
    expect(await seen(ana, id)).toEqual([0, false]);
    expect((await stored()).likes).toBeGreaterThan(0);
    await settle();
    expect(await stored()).toEqual(none);
  });

  test("a post removes the likes of all its comments and replies", async () => {
    const { t, ana, ben, postId, comment, like, crowd, stored, settle } =
      await setup(true);
    const root = await comment(ana);
    await like(ben, root);
    await like(ana, await comment(ben, root));
    // Exactly a batch, more than one, and some after those.
    await crowd(await comment(ana), 200);
    await crowd(await comment(ana), 450);
    await like(ben, await comment(ana));
    // Another post's are left alone.
    const elsewhere = await ben.as.mutation(api.comments.add, {
      postId: await ben.post(),
      text: "hi",
    });
    await like(ana, elsewhere);
    await ana.as.mutation(api.posts.remove, { id: postId });
    await settle();
    expect(await stored()).toEqual({ likes: 1, counts: [1] });
    expect(
      await t.run((ctx) => ctx.db.query("comments").collect()),
    ).toMatchObject([{ _id: elsewhere }]);
  });
});

test("a full page of busy comments stays within Convex's limits", async () => {
  const { t, ana, postId } = await setup(true);
  await t.run(async (ctx) => {
    const add = async (parentId?: Id<"comments">) => {
      const row = { postId, authorId: ana.id, text: "hi", parentId };
      const commentId = await ctx.db.insert("comments", row);
      await ctx.db.insert("commentLikes", { commentId, profileId: ana.id });
      await ctx.db.insert("commentLikeCounts", { commentId, likes: 1 });
      return commentId;
    };
    for (let i = 0; i < 40; i++) {
      const root = await add();
      for (let j = 0; j < 11; j++) await add(root);
    }
  });
  // Twice what a phone asks for, as pages on it can grow.
  const list = await ana.as.query(api.comments.list, { postId, ...page(40) });
  const rows = list.page.flatMap((thread) => [thread, ...thread.replies]);
  expect(rows).toHaveLength(440);
  expect(rows.every(({ likes, liked }) => likes === 1 && liked)).toBe(true);
});
