import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import crons from "../convex/crons";
import { backend } from "./backend";

/** More files to look for than one sweep takes. */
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

function setup() {
  const s = backend({ transactionLimits: true });
  const { t, files, calls } = s;
  return {
    ...s,
    /** Rows whose own run was lost, the first the longest overdue. */
    async overdue(count: number, name = "f", age = MINUTE) {
      await t.run(async (ctx) => {
        for (let i = 0; i < count; i++) {
          files.add(`codexgram/${name}${i}`);
          await ctx.db.insert("mediaDeletions", {
            publicId: `codexgram/${name}${i}`,
            attempts: 0,
            overdueAt: Date.now() - age - count + i,
          });
        }
      });
    },
    sweep: () => t.mutation(internal.media.sweepDeletions, {}),
    settle: () => t.finishAllScheduledFunctions(vi.runAllTimers),
    async pass(ms: number) {
      await vi.advanceTimersByTimeAsync(ms);
      await t.finishInProgressScheduledFunctions();
    },
    rows: () => t.run((ctx) => ctx.db.query("mediaDeletions").collect()),
    planned: () => t.run((ctx) => ctx.db.query("deletionSweeps").collect()),
    pendingSweeps: () =>
      t.run(async (ctx) =>
        (await ctx.db.system.query("_scheduled_functions").collect()).filter(
          ({ name, state }) =>
            name.includes("continueSweep") && state.kind === "pending",
        ),
      ),
    asked: () => calls.map(({ id }) => id),
  };
}

test("one sweep gets through 350 files, each asked for once", async () => {
  const s = setup();
  await s.overdue(350);
  const began = Date.now();
  await s.sweep();
  await s.settle();
  expect([...s.files]).toEqual([]);
  expect(await s.rows()).toEqual([]);
  expect(s.asked()).toHaveLength(350);
  expect(new Set(s.asked()).size).toBe(350);
  expect(await s.planned()).toEqual([]);
  // Well before the next sweep.
  expect(Date.now() - began).toBeLessThan(5 * MINUTE);
});

test("it goes on in batches of 100, the longest overdue first", async () => {
  const s = setup();
  await s.overdue(150, "new");
  await s.overdue(100, "old", 60 * MINUTE);
  await s.sweep();
  await s.pass(1000);
  expect(s.asked().toSorted()).toEqual(
    Array.from({ length: 100 }, (_, i) => `codexgram/old${i}`).toSorted(),
  );
  await s.pass(10_000);
  expect(s.asked()).toHaveLength(200);
  await s.pass(10_000);
  expect(s.asked()).toHaveLength(250);
  expect(await s.pendingSweeps()).toEqual([]);
});

test("exactly 100 need no second batch", async () => {
  const s = setup();
  await s.overdue(100);
  await s.sweep();
  expect(await s.planned()).toEqual([]);
  await s.settle();
  expect(await s.rows()).toEqual([]);
});

test("other sweeps in the meantime don't start a second chain", async () => {
  const s = setup();
  await s.overdue(350);
  for (let i = 0; i < 5; i++) await s.sweep();
  expect(await s.pendingSweeps()).toHaveLength(1);
  await s.pass(10_000);
  for (let i = 0; i < 5; i++) await s.sweep();
  expect(await s.pendingSweeps()).toHaveLength(1);
  await s.settle();
  expect(s.asked()).toHaveLength(350);
  expect(await s.rows()).toEqual([]);
});

test("the next sweep takes over from a batch that was lost", async () => {
  const s = setup();
  await s.overdue(250);
  await s.sweep();
  await s.t.run(async (ctx) => {
    const [{ next }] = await ctx.db.query("deletionSweeps").collect();
    await ctx.scheduler.cancel(next);
  });
  await s.pass(30 * MINUTE);
  expect(await s.rows()).toHaveLength(150);
  await s.sweep();
  await s.settle();
  expect(await s.rows()).toEqual([]);
});

test("files Cloudinary fails to delete are kept, and tried again", async () => {
  const s = setup();
  await s.overdue(250);
  let isDown = true;
  const fails = (id: string) => /f\d*7$/.test(id);
  s.rules.push((method, id) =>
    isDown && method === "destroy" && fails(id)
      ? new Response("", { status: 503 })
      : undefined,
  );
  await s.sweep();
  await s.pass(1000);
  await s.pass(10_000);
  await s.pass(10_000);
  const left = await s.rows();
  expect(left).toHaveLength(25);
  for (const row of left) {
    expect(row.lastError).toBe("Cloudinary 503");
    expect(row.attempts).toBe(1);
    expect(fails(row.publicId)).toBe(true);
  }
  // Sweeping again doesn't add to their own retries.
  s.calls.length = 0;
  await s.sweep();
  await s.pass(1000);
  expect(s.calls).toEqual([]);
  isDown = false;
  await s.settle();
  expect(await s.rows()).toEqual([]);
  expect([...s.files]).toEqual([]);
});

describe("photos in use", () => {
  test("stay, although they're queued behind a long backlog", async () => {
    const s = setup();
    const [ana, ben] = await s.friends("ana", "ben");
    const used: Id<"media">[] = [];
    await ana.as.mutation(api.posts.create, {
      mediaId: (used[0] = await ana.upload()),
      caption: "",
    });
    await ana.as.mutation(api.profiles.update, {
      username: "ana",
      displayName: "ana",
      bio: "",
      avatarMediaId: (used[1] = await ana.upload("avatar")),
    });
    used[2] = await ana.upload("message", ben.id);
    used[3] = await ana.upload("message", ben.id);
    await ana.send(ben.id, "", { mediaIds: [used[2], used[3]] });
    // Each upload is checked again after a day. If that were still to come, the
    // clock could skip to it during the sweep, while requests are being signed
    // on another thread. They'd count as lost then, and be asked for again.
    await s.settle();
    const theirs = [...s.files];
    expect(theirs).toHaveLength(4);
    s.calls.length = 0;
    await s.overdue(220);
    await s.t.run(async (ctx) => {
      for (const publicId of theirs)
        await ctx.db.insert("mediaDeletions", {
          publicId,
          attempts: 0,
          overdueAt: Date.now() - 1,
        });
    });
    await s.sweep();
    await s.settle();
    expect([...s.files].toSorted()).toEqual(theirs.toSorted());
    expect(s.asked()).toHaveLength(220);
    expect(await s.rows()).toEqual([]);
  });
});

test("250 photos whose moves end late are gone within 25 hours", async () => {
  const s = setup();
  const DAY = 24 * 60 * MINUTE;
  // Looked at a moment ago, and found nothing. A move of each is still open.
  const [ownerId] = await s.seedProfiles(1);
  const ids = await s.t.run(async (ctx) => {
    const ids: Id<"media">[] = [];
    for (let i = 0; i < 250; i++) {
      const mediaId = await ctx.db.insert("media", {
        ownerId,
        purpose: "message",
        status: "pending",
      });
      await ctx.db.delete("media", mediaId);
      await ctx.db.insert("openMoves", { mediaId });
      await ctx.db.insert("trackedMoves", { mediaId });
      await ctx.db.insert("mediaDeletions", {
        publicId: `codexgram/chat/${mediaId}`,
        attempts: 12,
        overdueAt: Date.now() + DAY,
      });
      ids.push(mediaId);
    }
    return ids;
  });
  for (const id of ids) s.files.add(`codexgram/chat/${id}`);
  // As the real schedule has it.
  const [{ schedule }] = Object.values(crons.crons) as {
    schedule: { type: string; minutes?: number; hours?: number };
  }[];
  const every = (schedule.minutes ?? 0) + (schedule.hours ?? 0) * 60;
  const began = Date.now();
  // The worst case: a sweep has only just missed them.
  await s.pass(DAY - 1000);
  await s.sweep();
  for (let i = 0; i < 3 && (await s.rows()).length; i++) {
    await s.pass(every * MINUTE);
    await s.sweep();
    await s.pass(1000);
    while ((await s.pendingSweeps()).length) await s.pass(10_000);
  }
  expect(Date.now() - began).toBeLessThanOrEqual(DAY + 60 * MINUTE);
  expect([...s.files]).toEqual([]);
  expect(await s.rows()).toEqual([]);
  for (const table of ["openMoves", "trackedMoves"] as const)
    expect(await s.t.run((ctx) => ctx.db.query(table).collect())).toEqual([]);
});
