import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { photoRatio } from "../src/feed/home-layout";
import { backend } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The post as every list and screen gets it, with this photo size stored. */
async function posted(size: { width?: number; height?: number }) {
  const { t, join } = backend();
  const ana = await join("ana");
  const id = await ana.post("old");
  const stored = () =>
    t.run(async (ctx) => {
      const { mediaId } = (await ctx.db.get("posts", id))!;
      return (await ctx.db.get("media", mediaId))!;
    });
  const { _id } = await stored();
  // Undefined removes what's stored.
  await t.run((ctx) =>
    ctx.db.patch("media", _id, {
      width: undefined,
      height: undefined,
      ...size,
    }),
  );
  const before = await stored();
  const paginationOpts = { numItems: 5, cursor: null };
  const post = (await ana.as.query(api.posts.get, { id }))!;
  const feed = await ana.as.query(api.posts.feed, { paginationOpts });
  const own = await ana.as.query(api.posts.byAuthor, {
    authorId: ana.id,
    paginationOpts,
  });
  expect(feed.page).toEqual([post]);
  expect(own.page).toEqual([post]);
  // Showing it changes nothing that's stored.
  expect(await stored()).toEqual(before);
  return post;
}

test.each([
  ["width", { height: 1620 }],
  ["height", { width: 1920 }],
  ["height, with a width of 20", { width: 20 }],
  ["width, with a height of 20", { height: 20 }],
  ["height, with a width of 2", { width: 2 }],
  ["width and height", {}],
  ["real width", { width: 0, height: 1620 }],
])("a photo without its %s gets a square, not a sliver", async (_, size) => {
  const post = await posted(size);
  expect(post.measured).toBe(false);
  expect(photoRatio(post)).toBe(1);
});

test.each([
  [1080, 1620],
  [1, 1],
  [64, 2048],
  [20, 2048],
  [100, 2000],
  [2048, 64],
  [2000, 100],
  [2048, 1],
])("a photo of %i by %i keeps its shape", async (width, height) => {
  const post = await posted({ width, height });
  expect(post.measured).toBe(true);
  expect(photoRatio(post)).toBe(width / height);
});
