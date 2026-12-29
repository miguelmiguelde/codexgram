import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { backend } from "./backend";

/**
 * When a file is asked for again, read from what's scheduled and stored rather
 * than from when it's gone. No time passes in between.
 */
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const MINUTE = 60_000;
const DAY = 24 * 60;

/** A photo's file that may still arrive at its new address. */
async function lateFile(before: { attempts?: number; lastError?: string } = {}) {
  const { t, friends } = backend({ transactionLimits: true });
  const [ana, ben] = await friends("ana", "ben");
  const mediaId = await ana.authorize("message", ben.id);
  const id = await t.run(async (ctx) => {
    await ctx.db.insert("openMoves", { mediaId });
    await ctx.db.insert("trackedMoves", { mediaId });
    return await ctx.db.insert("mediaDeletions", {
      publicId: `codexgram/chat/${mediaId}`,
      attempts: 0,
      overdueAt: Date.now(),
      ...before,
    });
  });
  const settle = (answer: { error?: string; missing?: boolean }) =>
    t.mutation(internal.media.settleDeletion, { id, ...answer });
  const row = () =>
    t.run((ctx) => ctx.db.get(id as Id<"mediaDeletions">));
  return {
    row,
    failures: () => t.run((ctx) => ctx.db.query("deletionFailures").collect()),
    /** Cloudinary answers 503. Minutes until it's asked again. */
    async fail() {
      const planned = () =>
        t.run(async (ctx) =>
          (await ctx.db.system.query("_scheduled_functions").collect()).filter(
            ({ name }) => name.includes("runDeletion"),
          ),
        );
      const earlier = new Set((await planned()).map(({ _id }) => _id));
      await settle({ error: "Cloudinary 503" });
      const [next, ...others] = (await planned()).filter(
        ({ _id }) => !earlier.has(_id),
      );
      expect(others).toEqual([]);
      // The sweep doesn't get ahead of it.
      expect((await row())!.overdueAt).toBeGreaterThan(next.scheduledTime);
      return Math.round((next.scheduledTime - Date.now()) / MINUTE);
    },
    /** Cloudinary has no such file. Minutes until it's looked for again. */
    async miss() {
      await settle({ missing: true });
      return Math.round(((await row())!.overdueAt - Date.now()) / MINUTE);
    },
  };
}
const times = async (count: number, ask: () => Promise<number>) => {
  const minutes: number[] = [];
  for (let i = 0; i < count; i++) minutes.push(await ask());
  return minutes;
};

test("errors are tried again after 1, 2, 4… minutes, up to an hour", async () => {
  const s = await lateFile();
  expect(await times(9, s.fail)).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60]);
});

test("a late file is looked for after 1, 2, 4… minutes, up to a day", async () => {
  const s = await lateFile();
  expect(await times(13, s.miss)).toEqual([
    1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, DAY, DAY,
  ]);
});

test("neither makes the other wait longer", async () => {
  const s = await lateFile();
  expect(await times(3, s.miss)).toEqual([1, 2, 4]);
  expect(await times(8, s.fail)).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
  // It goes on where it was, and the next outage starts over.
  expect(await times(2, s.miss)).toEqual([8, 16]);
  expect(await times(2, s.fail)).toEqual([1, 2]);
  expect(await s.miss()).toBe(32);
  expect(await s.failures()).toMatchObject([{ total: 10, inARow: 0 }]);
});

test("an error after a day's wait costs a minute", async () => {
  const s = await lateFile();
  await times(14, s.miss);
  expect(await s.fail()).toBe(1);
  expect(await s.miss()).toBe(DAY);
});

/**
 * Rows from before `deletionFailures` have one number for both, so their past
 * errors count as looks. They can't be told apart any more, but it's bounded.
 */
test("a row with errors from before they were counted apart is asked at least daily", async () => {
  const s = await lateFile({ attempts: 20, lastError: "Cloudinary 503" });
  expect(await s.failures()).toEqual([]);
  // New errors aren't affected by the old ones.
  expect(await times(3, s.fail)).toEqual([1, 2, 4]);
  expect(await times(3, s.miss)).toEqual([DAY, DAY, DAY]);
  expect(await s.fail()).toBe(1);
  expect(await s.row()).toMatchObject({ lastError: "Cloudinary 503" });
});
