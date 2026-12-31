import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { all, backend, page } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Member = Awaited<ReturnType<ReturnType<typeof backend>["join"]>>;

async function setup(limits = false) {
  const s = backend({ transactionLimits: limits });
  const [ana, ben] = [await s.join("ana"), await s.join("ben")];
  const save = (by: Member, postId: Id<"posts">, saved = true) => {
    vi.advanceTimersByTime(5);
    return by.as.mutation(api.saves.set, { postId, saved });
  };
  const list = async (by: Member) =>
    (await by.as.query(api.saves.list, page())).page.map(({ id }) => id);
  const stored = () =>
    s.t.run(async (ctx) => (await ctx.db.query("savedPosts").collect()).length);
  const settle = () => s.t.finishAllScheduledFunctions(vi.runAllTimers);
  return { ...s, ana, ben, save, list, stored, settle };
}

test("saved posts are listed with the last one saved first", async () => {
  const { ana, ben, save, list } = await setup();
  const [one, two, three] = [
    await ben.post("one"),
    await ben.post("two"),
    await ana.post("three"),
  ];
  await save(ana, two);
  await save(ana, three);
  await save(ana, one);
  expect(await list(ana)).toEqual([one, three, two]);
  // Letting go of one and saving it again moves it to the top.
  await save(ana, two, false);
  expect(await list(ana)).toEqual([one, three]);
  await save(ana, two);
  expect(await list(ana)).toEqual([two, one, three]);
});

test("every query tells the member, and only them, what they saved", async () => {
  const { ana, ben, save, list } = await setup();
  const id = await ben.post("hi");
  await ana.follow(ben.id);
  await save(ana, id);
  const seenBy = async ({ as }: Member) => [
    (await as.query(api.posts.get, { id }))!.saved,
    (await as.query(api.posts.feed, page())).page[0].saved,
    (await as.query(api.posts.explore, page())).page[0].saved,
    (await as.query(api.posts.byAuthor, { authorId: ben.id, ...page() }))
      .page[0].saved,
  ];
  expect(await seenBy(ana)).toEqual([true, true, true, true]);
  // Not even the author can tell.
  expect(await seenBy(ben)).toEqual([false, false, false, false]);
  expect(await list(ben)).toEqual([]);
  expect(
    JSON.stringify(await ben.as.query(api.posts.get, { id })),
  ).not.toContain(ana.id);
});

test("another device of the same member has the same saved posts", async () => {
  const { t, ana, ben, save } = await setup();
  const id = await ben.post();
  await save(ana, id);
  const tablet = t.withIdentity({
    subject: "ana",
    tokenIdentifier: "test|ana",
    sessionId: "tablet",
  });
  const { page: rows } = await tablet.query(api.saves.list, page());
  expect(rows).toMatchObject([{ id, saved: true }]);
  await tablet.mutation(api.saves.set, { postId: id, saved: false });
  expect((await ana.as.query(api.posts.get, { id }))!.saved).toBe(false);
});

test("repeated and quick taps leave one bookmark or none", async () => {
  const { ana, ben, save, stored } = await setup();
  const id = await ben.post();
  await save(ana, id, false);
  expect(await stored()).toBe(0);
  await Promise.all([save(ana, id), save(ana, id), save(ana, id)]);
  expect(await stored()).toBe(1);
  await Promise.all([false, true, false].map((saved) => save(ana, id, saved)));
  expect(await stored()).toBe(0);
});

test("only members can save or list, and only posts that are there", async () => {
  const { t, ana, ben, save, stored } = await setup();
  const [here, gone] = [await ben.post(), await ben.post()];
  await expect(
    t.mutation(api.saves.set, { postId: here, saved: true }),
  ).rejects.toThrow("Sign in");
  expect((await t.query(api.saves.list, page())).page).toEqual([]);
  await ben.as.mutation(api.posts.remove, { id: gone });
  await expect(save(ana, gone)).rejects.toThrow("no longer available");
  expect(await stored()).toBe(0);
});

test("a deleted post leaves everyone's saved posts at once, and its rows go too", async () => {
  const { ana, ben, save, list, stored, settle } = await setup();
  const [kept, gone] = [await ben.post(), await ben.post()];
  for (const by of [ana, ben])
    for (const id of [kept, gone]) await save(by, id);
  await ben.as.mutation(api.posts.remove, { id: gone });
  // Before the cleanup, a tap that comes too late is no error.
  expect(await list(ana)).toEqual([kept]);
  await save(ana, gone, false);
  await settle();
  expect(await stored()).toBe(2);
  expect(await list(ben)).toEqual([kept]);
});

test("a post that very many saved is cleaned up in batches", async () => {
  const { t, ben, seedProfiles, stored, settle } = await setup(true);
  const [postId, other] = [await ben.post(), await ben.post()];
  const people = await seedProfiles(450);
  await t.run(async (ctx) => {
    for (const profileId of people)
      await ctx.db.insert("savedPosts", { profileId, postId });
    await ctx.db.insert("savedPosts", { profileId: people[0], postId: other });
  });
  await ben.as.mutation(api.posts.remove, { id: postId });
  await settle();
  expect(await stored()).toBe(1);
});

test("pages with deleted posts come back short, and the rest follow", async () => {
  const { ana, ben, save } = await setup();
  const ids: Id<"posts">[] = [];
  for (let i = 0; i < 6; i++) ids.push(await ben.post());
  for (const id of ids) await save(ana, id);
  // The newest two, which are the whole first page.
  for (const id of ids.slice(4)) await ben.as.mutation(api.posts.remove, { id });
  const load = (opts: ReturnType<typeof page>) =>
    ana.as.query(api.saves.list, opts);
  expect((await load(page(2))).page).toEqual([]);
  const { rows } = await all(load, 2);
  expect(rows.map(({ id }) => id)).toEqual(ids.slice(0, 4).reverse());
});

test("saving uses no upload and stores nothing but who and what", async () => {
  const { t, ana, ben, save, calls, files } = await setup();
  const id = await ben.post();
  const before = [calls.length, files.size];
  await save(ana, id);
  await ana.as.query(api.saves.list, page());
  expect([calls.length, files.size]).toEqual(before);
  const [row] = await t.run((ctx) => ctx.db.query("savedPosts").collect());
  expect(Object.keys(row).sort()).toEqual([
    "_creationTime",
    "_id",
    "postId",
    "profileId",
  ]);
});

test("saving too often is refused, and liking goes on", async () => {
  const { ana, ben, save } = await setup();
  const id = await ben.post();
  // Not through `save`, which lets time pass.
  const quick = (saved: boolean) =>
    ana.as.mutation(api.saves.set, { postId: id, saved });
  for (let i = 0; i < 60; i++) await quick(i % 2 === 0);
  await expect(save(ana, id)).rejects.toThrow("too often");
  await ana.as.mutation(api.likes.set, { postId: id, liked: true });
});
