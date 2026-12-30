import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { backend } from "./backend";

/**
 * Work that began with the backend from before `openMoves`, and is finished by
 * the current one. The old one here is its real code, not an imitation.
 */
const realTimeout = setTimeout;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const sourceFile = (id: Id<"media">) => `codexgram/${id}`;
const chatFile = (id: Id<"media">) => `codexgram/chat/${id}`;
const movedFile = (id: Id<"media">) => `codexgram/moved/${id}`;

async function setup() {
  let old = true;
  const { t, friends, ...cloudinary } = backend({
    transactionLimits: true,
    replaced: {
      "../convex/media.ts": () =>
        old
          ? import("./fixtures/media-before-open-moves")
          : import("../convex/media"),
    },
  });
  const [ana, ben] = await friends("ana", "ben");
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return {
    ...cloudinary,
    t,
    ana,
    ben,
    settle,
    /** Deploys the current backend. */
    upgrade: () => void (old = false),
    abandon: (id: Id<"media">) =>
      ana.as.mutation(api.media.abandon, { mediaIds: [id] }),
    /** Time goes by, with nothing but what was scheduled for it. */
    async pass(ms: number) {
      await vi.advanceTimersByTimeAsync(ms);
      await t.finishInProgressScheduledFunctions();
    },
    rows: (table: "mediaDeletions" | "openMoves" | "trackedMoves" | "media") =>
      t.run((ctx) => ctx.db.query(table).collect()),
    /** Hours go by, with the sweep that runs in each. */
    async hours(count: number) {
      for (let i = 0; i < count; i++) {
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        await t.mutation(internal.media.sweepDeletions);
        await settle();
      }
    },
    /** The move happens now, whether or not anyone still waits for it. */
    land(id: Id<"media">, to = chatFile(id)) {
      cloudinary.files.delete(sourceFile(id));
      cloudinary.files.add(to);
    },
  };
}

/** The old backend asks Cloudinary to move a chat photo, and hears nothing. */
async function checking() {
  const s = await setup();
  const id = await s.ana.authorize("message", s.ben.id);
  let fail: (() => void) | undefined;
  s.rules.push((method) =>
    method === "rename"
      ? new Promise((_, reject) => {
          fail = () => reject(new Error("aborted"));
        })
      : undefined,
  );
  const check = s.ana.verify(id).catch((error: Error) => error);
  await vi.waitFor(() => expect(fail).toBeDefined());
  return {
    ...s,
    id,
    /** The old check goes on, with whichever backend is there now. */
    async loseAnswer() {
      fail!();
      await check;
      s.rules.length = 0;
    },
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;
/** Nothing is found for days, then the file turns up. */
async function landsDaysLater(s: Setup, id: Id<"media">, file = chatFile(id)) {
  await s.settle();
  await s.hours(48);
  expect(await s.rows("mediaDeletions")).toMatchObject([{ publicId: file }]);
  s.land(id, file);
  await s.hours(25);
  expect([...s.files]).toEqual([]);
  for (const table of ["mediaDeletions", "openMoves", "trackedMoves"] as const)
    expect(await s.rows(table)).toEqual([]);
}

describe("a chat photo the old backend was checking", () => {
  test("was orphaned by it when the move finished late", async () => {
    const s = await checking();
    await s.abandon(s.id);
    await s.settle();
    s.land(s.id);
    await s.hours(48);
    // The problem itself: a file, and nothing that knows about it.
    expect([...s.files]).toEqual([chatFile(s.id)]);
    expect(await s.rows("mediaDeletions")).toEqual([]);
  });

  test("is cleaned up if it was given up before the update, with no answer ever", async () => {
    const s = await checking();
    await s.abandon(s.id);
    s.upgrade();
    await landsDaysLater(s, s.id);
  });

  test("is cleaned up if the old check fails after the update", async () => {
    const s = await checking();
    await s.abandon(s.id);
    s.upgrade();
    await s.loseAnswer();
    await landsDaysLater(s, s.id);
  });

  test("is cleaned up if it's given up after the update, with no answer ever", async () => {
    const s = await checking();
    s.upgrade();
    await s.abandon(s.id);
    await landsDaysLater(s, s.id);
  });

  test("is cleaned up if the check had failed before the update", async () => {
    const s = await checking();
    await s.loseAnswer();
    s.upgrade();
    await s.abandon(s.id);
    await landsDaysLater(s, s.id);
  });

  test("is cleaned up if nobody gives it up and it expires", async () => {
    const s = await checking();
    await s.loseAnswer();
    s.upgrade();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000 + 1);
    expect(await s.rows("media")).toEqual([]);
    await landsDaysLater(s, s.id);
  });

  test("stays open when a new check is refused", async () => {
    const s = await checking();
    await s.loseAnswer();
    s.upgrade();
    // Cloudinary finds it at neither address, as it's between the two.
    s.files.clear();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(s.ana.verify(s.id)).rejects.toThrow("didn’t finish");
    // The new move is settled. The old one isn't.
    expect(await s.rows("openMoves")).toHaveLength(1);
    await s.abandon(s.id);
    await landsDaysLater(s, s.id);
  });

  test("is never deleted once it's checked again and sent", async () => {
    const s = await checking();
    await s.loseAnswer();
    s.land(s.id);
    s.upgrade();
    await vi.advanceTimersByTimeAsync(5000);
    await s.ana.verify(s.id);
    expect(await s.rows("openMoves")).toEqual([]);
    const message = await s.ana.send(s.ben.id, "", { mediaIds: [s.id] });
    // Even if the old backend had left deletions for it.
    for (const publicId of [sourceFile(s.id), chatFile(s.id)])
      await s.t.run((ctx) =>
        ctx.db.insert("mediaDeletions", { publicId, attempts: 0, overdueAt: 0 }),
      );
    s.calls.length = 0;
    await s.hours(48);
    expect(s.calls).toEqual([]);
    expect([...s.files]).toEqual([chatFile(s.id)]);
    expect(await s.rows("mediaDeletions")).toEqual([]);
    const { status } = await s.ben.as.fetch(`/chat-photos/${message}/full/0`);
    expect(status).toBe(200);
  });
});

test("a deletion that was under way during the update doesn't settle the move", async () => {
  const s = await checking();
  await s.abandon(s.id);
  let answer: ((response: Response) => void) | undefined;
  s.rules.push((method, file) =>
    method === "destroy" && file === chatFile(s.id) && !answer
      ? new Promise((yes) => (answer = yes))
      : undefined,
  );
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  await vi.waitFor(() => expect(answer).toBeDefined());
  s.upgrade();
  // The old deletion can't say that it found nothing.
  answer!(Response.json({ result: "not found" }));
  await landsDaysLater(s, s.id);
});

test("a post deleted during its move to a new address is cleaned up too", async () => {
  const s = await setup();
  const id = await s.ana.upload("post");
  const postId = await s.ana.as.mutation(api.posts.create, {
    mediaId: id,
    caption: "",
  });
  await s.t.mutation(internal.media.startMove, { mediaId: id });
  // As the old backend left it when the post was deleted.
  await s.t.run(async (ctx) => {
    await ctx.db.delete("posts", postId);
    await ctx.db.patch("media", id, { status: "ready" });
  });
  await s.t.mutation(internal.media.expire, { mediaId: id });
  s.files.clear();
  s.upgrade();
  await landsDaysLater(s, id, movedFile(id));
});

test("a photo the old backend had confirmed leaves nothing to look for", async () => {
  const s = await setup();
  const id = await s.ana.upload("message", s.ben.id);
  s.upgrade();
  // Gone already, so the deletion finds nothing. No move can be open.
  s.files.clear();
  await s.abandon(id);
  await s.settle();
  for (const table of ["mediaDeletions", "openMoves", "trackedMoves"] as const)
    expect(await s.rows(table)).toEqual([]);
});

describe("only the first address's deletion is left, still failing", () => {
  const MINUTE = 60_000;
  /** Cloudinary answers 503 for the file where it was uploaded. */
  function failSource(s: Setup, id: Id<"media">) {
    s.rules.push((method, file) =>
      method === "destroy" && file === sourceFile(id)
        ? new Response("", { status: 503 })
        : undefined,
    );
    return () => void (s.rules.length = 0);
  }
  /**
   * Cancelled during the check, whose answer was lost. The old backend looked at
   * the new address too early, and forgot about it.
   */
  async function forgotten() {
    const s = await checking();
    await s.abandon(s.id);
    await s.loseAnswer();
    const recover = failSource(s, s.id);
    for (let i = 0; i < 5; i++) await s.pass(MINUTE);
    expect(s.calls).toContainEqual({ method: "destroy", id: chatFile(s.id) });
    expect(await s.rows("mediaDeletions")).toMatchObject([
      { publicId: sourceFile(s.id), lastError: "Cloudinary 503" },
    ]);
    return { ...s, recover };
  }
  async function expectClean(s: Setup) {
    expect([...s.files]).toEqual([]);
    for (const table of ["mediaDeletions", "openMoves", "trackedMoves"] as const)
      expect(await s.rows(table)).toEqual([]);
  }

  test("was orphaned by the old backend", async () => {
    const s = await forgotten();
    s.land(s.id);
    s.recover();
    await s.settle();
    await s.hours(25);
    expect([...s.files]).toEqual([chatFile(s.id)]);
    expect(await s.rows("mediaDeletions")).toEqual([]);
  });

  test("a move that finishes after the update is cleaned up", async () => {
    const s = await forgotten();
    s.upgrade();
    s.land(s.id);
    s.recover();
    await s.settle();
    await s.hours(25);
    await expectClean(s);
  });

  test("also days after the first address was settled", async () => {
    const s = await forgotten();
    s.upgrade();
    s.recover();
    await s.settle();
    await s.hours(72);
    s.land(s.id);
    await s.hours(25);
    await expectClean(s);
  });

  /** Holds back what Cloudinary says about one address until it may answer. */
  function holdBack(s: Setup, file: string, until: () => Promise<boolean>) {
    s.rules.push((method, asked) =>
      method === "destroy" && asked === file
        ? (async () => {
            // For real, so that the other one's request can be signed.
            for (let i = 0; !(await until()); i++) {
              if (i > 500) throw new Error(`${file} waited for nothing`);
              await new Promise((yes) => realTimeout(yes, 1));
            }
            const isThere = s.files.delete(file);
            return Response.json({ result: isThere ? "ok" : "not found" });
          })()
        : undefined,
    );
  }
  const rowOf = async (s: Setup, file: string) =>
    (await s.rows("mediaDeletions")).find(
      (row) => "publicId" in row && row.publicId === file,
    ) as { attempts: number } | undefined;

  /** Both addresses are due in the same sweep, after the file reached one. */
  test.each(["with the file", "without it"])(
    "25 hours are enough if the address %s is settled first",
    async (first) => {
      const s = await forgotten();
      s.upgrade();
      s.recover();
      await s.settle();
      await s.hours(72);
      s.land(s.id);
      const [chat, moved] = [chatFile(s.id), movedFile(s.id)];
      if (first === "with the file")
        holdBack(s, moved, async () => !(await rowOf(s, chat)));
      else {
        const { attempts } = (await rowOf(s, moved))!;
        holdBack(
          s,
          chat,
          async () => (await rowOf(s, moved))?.attempts !== attempts,
        );
      }
      s.calls.length = 0;
      await s.hours(25);
      await expectClean(s);
      const asked = s.calls.map(({ id }) => id);
      if (first === "with the file") expect(asked.sort()).toEqual([chat, moved]);
      // Asked again once the move was over, before its row went.
      else {
        expect(asked).toHaveLength(3);
        expect(asked.at(-1)).toBe(moved);
      }
    },
  );

  test("the empty address is kept while Cloudinary doesn't answer for it", async () => {
    const s = await forgotten();
    s.upgrade();
    s.recover();
    await s.settle();
    await s.hours(72);
    const [chat, moved] = [chatFile(s.id), movedFile(s.id)];
    const { attempts } = (await rowOf(s, moved))!;
    s.land(s.id);
    holdBack(
      s,
      chat,
      async () => (await rowOf(s, moved))?.attempts !== attempts,
    );
    let isDown = false;
    s.rules.unshift((method, file) => {
      if (method !== "destroy" || file !== moved) return undefined;
      const answer = isDown ? new Response("", { status: 503 }) : undefined;
      isDown = true;
      return answer;
    });
    // Until the sweep that finds the photo.
    for (let i = 0; i < 25 && (await rowOf(s, chat)); i++) {
      await s.pass(60 * MINUTE);
      await s.t.mutation(internal.media.sweepDeletions);
      for (let j = 0; j < 5; j++) await s.pass(1);
    }
    expect([...s.files]).toEqual([]);
    expect(await s.rows("openMoves")).toEqual([]);
    expect(await s.rows("mediaDeletions")).toMatchObject([
      { publicId: moved, lastError: "Cloudinary 503" },
    ]);
    expect(await s.rows("trackedMoves")).toHaveLength(1);
    s.rules.length = 0;
    await s.settle();
    await expectClean(s);
  });

  describe("Cloudinary fails when the late file is there", () => {
    /** Looked for once a day by now. The next look at each address fails. */
    async function failsOnce(times: number) {
      const s = await forgotten();
      s.upgrade();
      s.recover();
      await s.settle();
      await s.hours(72);
      const failed = new Map<string, number>();
      s.land(s.id);
      s.rules.push((method, file) => {
        const count = failed.get(file) ?? 0;
        if (method !== "destroy" || count >= times) return undefined;
        failed.set(file, count + 1);
        return new Response("", { status: 503 });
      });
      return { ...s, failed };
    }
    /** Without skipping ahead to whatever is scheduled. */
    async function minutes(s: Setup, count: number) {
      for (let i = 0; i < count; i++) {
        await s.pass(MINUTE);
        if (i % 30 === 29) {
          await s.t.mutation(internal.media.sweepDeletions);
          await s.pass(1);
        }
      }
    }

    test("one 503 costs a minute, not another day", async () => {
      const s = await failsOnce(1);
      await minutes(s, 25 * 60);
      expect(s.failed.size).toBe(2);
      await expectClean(s);
      expect(
        await s.t.run((ctx) => ctx.db.query("deletionFailures").collect()),
      ).toEqual([]);
    });

    test("several in a row are tried again within the hour each", async () => {
      const s = await failsOnce(6);
      // 1, 2, 4, 8, 16 and 32 minutes after a look that's due within 24.5 hours.
      await minutes(s, 24.5 * 60 + 70);
      await expectClean(s);
    });
  });

  test("an outage doesn't make later looks for the file rarer", async () => {
    const s = await forgotten();
    s.upgrade();
    const moved = movedFile(s.id);
    const waiting = async () => (await rowOf(s, moved)) as unknown as {
      attempts: number;
      overdueAt: number;
      lastError?: string;
    };
    while (!(await rowOf(s, moved))) await s.pass(MINUTE);
    s.rules.unshift(() => new Response("", { status: 503 }));
    for (let i = 0; i < 8 * 60; i++) await s.pass(MINUTE);
    expect(await waiting()).toMatchObject({ lastError: "Cloudinary 503" });
    // Still tried every hour at least.
    const { attempts } = await waiting();
    for (let i = 0; i < 61; i++) await s.pass(MINUTE);
    expect((await waiting()).attempts).toBeGreaterThan(attempts);
    s.rules.length = 0;
    while ((await waiting()).lastError) await s.pass(MINUTE);
    // As after its first look, a minute, though it was tried 14 times.
    expect((await waiting()).attempts).toBeGreaterThan(10);
    expect((await waiting()).overdueAt - Date.now()).toBeLessThan(2 * MINUTE);
  });

  test("also while the first address goes on failing", async () => {
    const s = await forgotten();
    s.upgrade();
    for (let i = 0; i < 40; i++) await s.pass(MINUTE);
    s.land(s.id);
    for (let i = 0; i < 3; i++) {
      await s.pass(60 * MINUTE);
      await s.t.mutation(internal.media.sweepDeletions);
      await s.pass(1);
    }
    expect([...s.files]).toEqual([]);
    // Not taken for a new case because the new address is settled.
    for (let i = 0; i < 30; i++) await s.pass(60 * MINUTE);
    expect(
      (await s.rows("mediaDeletions")).filter(
        (row) => "publicId" in row && row.publicId === chatFile(s.id),
      ),
    ).toEqual([]);
    s.recover();
    await s.settle();
    await s.hours(25);
    await expectClean(s);
  });

  test("also if the old deletion was under way during the update", async () => {
    const s = await checking();
    await s.abandon(s.id);
    await s.loseAnswer();
    const recover = failSource(s, s.id);
    for (let i = 0; i < 5; i++) await s.pass(MINUTE);
    recover();
    let answer: ((response: Response) => void) | undefined;
    let ask!: () => void;
    const asked = new Promise<void>((yes) => (ask = yes));
    s.rules.push((method, file) => {
      if (method !== "destroy" || file !== sourceFile(s.id) || answer)
        return undefined;
      ask();
      return new Promise((yes) => (answer = yes));
    });
    for (let i = 0; i < 20 && !answer; i++) {
      await vi.advanceTimersByTimeAsync(MINUTE);
      // The request is signed on another thread, which takes real time. Without
      // waiting for it, all 20 minutes can go by first. `pass` would wait for
      // the deletion's end, which needs the answer.
      await Promise.race([asked, s.t.finishInProgressScheduledFunctions()]);
    }
    expect(answer).toBeDefined();
    s.upgrade();
    answer!(Response.json({ result: "not found" }));
    await s.settle();
    s.land(s.id);
    await s.hours(25);
    await expectClean(s);
  });

  test("looking again gets rarer, up to once a day for each address", async () => {
    const s = await forgotten();
    s.upgrade();
    s.recover();
    await s.settle();
    await s.hours(24 * 5);
    s.calls.length = 0;
    await s.hours(24 * 4);
    expect(s.calls.every(({ method }) => method === "destroy")).toBe(true);
    for (const file of [chatFile(s.id), movedFile(s.id)]) {
      const { length } = s.calls.filter(({ id }) => id === file);
      expect(length).toBeGreaterThanOrEqual(3);
      expect(length).toBeLessThanOrEqual(5);
    }
  });

  test("a photo that's in use isn't touched at any address", async () => {
    const s = await setup();
    const id = await s.ana.upload("message", s.ben.id);
    const message = await s.ana.send(s.ben.id, "", { mediaIds: [id] });
    s.upgrade();
    await s.t.run((ctx) =>
      ctx.db.insert("mediaDeletions", {
        publicId: sourceFile(id),
        attempts: 3,
        lastError: "Cloudinary 503",
        overdueAt: 0,
      }),
    );
    s.calls.length = 0;
    await s.hours(48);
    expect(s.calls).toEqual([]);
    expect(await s.rows("mediaDeletions")).toEqual([]);
    const { status } = await s.ben.as.fetch(`/chat-photos/${message}/full/0`);
    expect(status).toBe(200);
  });

  test.each(["post", "message"] as const)(
    "a new deletion of a %s isn't taken for an old one",
    async (purpose) => {
      const s = await setup();
      s.upgrade();
      const id = await s.ana.upload(purpose, s.ben.id);
      const recover = failSource(s, id);
      await s.t.mutation(internal.media.expire, { mediaId: id });
      for (let i = 0; i < 30; i++) await s.pass(MINUTE);
      expect(await s.rows("mediaDeletions")).toMatchObject([
        { publicId: sourceFile(id) },
      ]);
      recover();
      await s.settle();
      await expectClean(s);
    },
  );
});
