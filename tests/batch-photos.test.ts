import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { backend, page } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const DAY = 24 * 60 * 60 * 1000;
const chatFile = (id: Id<"media">) => `codexgram/chat/${id}`;

async function setup() {
  const { t, friends, join, ...cloudinary } = backend({ transactionLimits: true });
  const [ana, ben] = await friends("ana", "ben");
  const uploads = async (count: number) => {
    const ids: Id<"media">[] = [];
    for (let i = 0; i < count; i++) ids.push(await ana.upload("message", ben.id));
    return ids;
  };
  return {
    t,
    join,
    ana,
    ben,
    uploads,
    send: (mediaIds: Id<"media">[], text = "", clientId = "same") =>
      ana.send(ben.id, text, { mediaIds, clientId }),
    remove: (who: typeof ana, id: Id<"messages">, scope: "me" | "everyone") =>
      who.as.mutation(api.messages.remove, { id, scope }),
    list: async (who: typeof ana, other: typeof ana) =>
      (await who.as.query(api.messages.list, { profileId: other.id, ...page() }))
        .page,
    open: async (who: typeof ana, path: string) =>
      (await who.as.fetch(`/chat-photos/${path}`)).status,
    abandon: (who: typeof ana, mediaIds: Id<"media">[]) =>
      who.as.mutation(api.media.abandon, { mediaIds }),
    rows: (table: "messages" | "media" | "messagePhotos" | "mediaDeletions" | "uploads" | "openMoves") =>
      t.run((ctx) => ctx.db.query(table).collect()),
    settle: () => t.finishAllScheduledFunctions(vi.runAllTimers),
    ...cloudinary,
  };
}

describe("sending", () => {
  test("ten photos arrive as one message, in order", async () => {
    const s = await setup();
    const ids = await s.uploads(10);
    // So each can be told apart by its shape.
    await s.t.run(async (ctx) => {
      for (const [i, id] of ids.entries())
        await ctx.db.patch("media", id, { width: i + 1, height: 1 });
    });
    const id = await s.send(ids, "trip");
    const [row, ...others] = await s.list(s.ben, s.ana);
    expect(others).toEqual([]);
    expect(row).toMatchObject({ id, text: "trip", photo: { ratio: 1 } });
    expect(row.photos.map(({ ratio }) => ratio)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const inbox = await s.ben.as.query(api.messages.inbox, page());
    expect(inbox.page).toMatchObject([
      { text: "trip", photo: true, photoCount: 10, unread: 1 },
    ]);
    for (const [i, mediaId] of ids.entries()) {
      s.calls.length = 0;
      expect(await s.open(s.ben, `${id}/full/${i}`)).toBe(200);
      expect(s.calls).toEqual([{ method: "deliver", id: chatFile(mediaId) }]);
    }
  });

  test("an eleventh is refused, and nothing is sent or lost", async () => {
    const s = await setup();
    const ids = await s.uploads(11);
    await expect(s.send(ids)).rejects.toThrow("up to 10 photos");
    expect(await s.rows("messages")).toEqual([]);
    expect(await s.rows("messagePhotos")).toEqual([]);
    expect(await s.rows("media")).toMatchObject(ids.map(() => ({ status: "ready" })));
    await s.send(ids.slice(0, 10));
    expect((await s.list(s.ben, s.ana))[0].photos).toHaveLength(10);
  });

  test("one photo that can't be used refuses them all", async () => {
    const s = await setup();
    const [good, other] = await s.uploads(2);
    const cat = await s.join("cat");
    await cat.follow(s.ana.id);
    await s.ana.follow(cat.id);
    const bad = {
      twice: good,
      "someone else's": await s.ben.upload("message", s.ana.id),
      "for someone else": await s.ana.upload("message", cat.id),
      unverified: await s.ana.authorize("message", s.ben.id),
      "for a post": await s.ana.upload("post"),
    };
    for (const [why, id] of Object.entries(bad))
      await expect(s.send([good, other, id]), why).rejects.toThrow("can’t be used");
    expect(await s.rows("messages")).toEqual([]);
    // Still free for the next try.
    await s.send([good, other]);
  });

  test("the ones that expired are named", async () => {
    const s = await setup();
    const ids = await s.uploads(3);
    await s.t.mutation(internal.media.expire, { mediaId: ids[1] });
    const error = await s.send(ids).catch((error) => error);
    expect(error.data).toMatchObject({ code: "photo_expired", mediaIds: [ids[1]] });
  });

  test("phones that only know one photo still work", async () => {
    const s = await setup();
    const [mediaId] = await s.uploads(1);
    const id = await s.ana.send(s.ben.id, "", { mediaId, clientId: "same" });
    expect(await s.send([mediaId])).toBe(id);
    expect(await s.rows("messagePhotos")).toEqual([]);
    expect(await s.open(s.ben, `${id}/full`)).toBe(200);
    expect(await s.open(s.ben, `${id}/full/0`)).toBe(200);
  });
});

test("only the two members can open any of them", async () => {
  const s = await setup();
  const cat = await s.join("cat");
  const id = await s.send(await s.uploads(3));
  for (const position of ["", "/0", "/1", "/2"]) {
    expect(await s.open(s.ana, `${id}/thumbnail${position}`)).toBe(200);
    expect(await s.open(s.ben, `${id}/thumbnail${position}`)).toBe(200);
    expect(await s.open(cat, `${id}/thumbnail${position}`)).toBe(404);
    const anyone = await s.t.fetch(`/chat-photos/${id}/thumbnail${position}`);
    expect(anyone.status).toBe(401);
  }
  for (const position of ["3", "-1", "10", "1.0", "x", "%31"])
    expect(await s.open(s.ben, `${id}/full/${position}`), position).toBe(404);
});

describe("sending again", () => {
  test("returns the same message, and refuses any other set of photos", async () => {
    const s = await setup();
    const [a, b, c] = await s.uploads(3);
    const id = await s.send([a, b]);
    expect(await s.send([a, b])).toBe(id);
    for (const other of [[a], [b, a], [a, b, c], [a, c], []])
      await expect(s.send(other, "")).rejects.toThrow("already sent differently");
    expect(await s.rows("messages")).toHaveLength(1);
    expect(await s.rows("messagePhotos")).toHaveLength(1);
  });

  test("doesn't bring back a deleted one", async () => {
    const s = await setup();
    const [a, b, c] = await s.uploads(3);
    const id = await s.send([a, b]);
    await s.remove(s.ana, id, "everyone");
    expect(await s.send([a, b])).toBe(id);
    for (const other of [[a], [b, a], [a, c]])
      await expect(s.send(other)).rejects.toThrow("already sent differently");
    expect(await s.list(s.ben, s.ana)).toEqual([]);
  });
});

describe("deleting", () => {
  test("for me hides all of them from me only", async () => {
    const s = await setup();
    const id = await s.send(await s.uploads(3));
    await s.remove(s.ben, id, "me");
    for (const i of [0, 1, 2]) {
      expect(await s.open(s.ben, `${id}/full/${i}`)).toBe(404);
      expect(await s.open(s.ana, `${id}/full/${i}`)).toBe(200);
    }
    expect(await s.rows("mediaDeletions")).toEqual([]);
    // Once both have, the files go too.
    await s.remove(s.ana, id, "me");
    await s.settle();
    expect([...s.files]).toEqual([]);
  });

  test("for everyone removes every file, also if Cloudinary fails at first", async () => {
    const s = await setup();
    const ids = await s.uploads(10);
    const [kept] = await s.uploads(1);
    const id = await s.send(ids);
    await s.send([kept], "", "other");
    let failures = 3;
    s.rules.push((method) =>
      method === "destroy" && failures-- > 0
        ? new Response("", { status: 500 })
        : undefined,
    );
    await s.remove(s.ana, id, "everyone");
    for (let i = 0; i < 10; i++)
      expect(await s.open(s.ben, `${id}/full/${i}`)).toBe(404);
    await s.settle();
    expect([...s.files]).toEqual([chatFile(kept)]);
    expect(await s.rows("messagePhotos")).toEqual([]);
    expect(await s.rows("mediaDeletions")).toEqual([]);
    expect((await s.rows("media")).map(({ _id }) => _id)).toEqual([kept]);
  });
});

describe("abandoned uploads", () => {
  test("are removed at once, checked or not", async () => {
    const s = await setup();
    const ids = [...(await s.uploads(2)), await s.ana.authorize("message", s.ben.id)];
    await s.abandon(s.ana, ids);
    await s.abandon(s.ana, ids);
    expect(await s.rows("media")).toEqual([]);
    expect(await s.rows("uploads")).toEqual([]);
    await s.settle();
    expect([...s.files]).toEqual([]);
  });

  test("one that Cloudinary is moving at that moment goes too", async () => {
    const s = await setup();
    const id = await s.ana.authorize("message", s.ben.id);
    await s.ana.as.mutation(internal.media.startCheck, { mediaId: id });
    await s.abandon(s.ana, [id]);
    await s.settle();
    // The move finishes only now.
    s.files.add(chatFile(id));
    await s.t.mutation(internal.media.markReady, {
      mediaId: id,
      width: 1,
      height: 1,
      version: 1,
    });
    await s.settle();
    expect([...s.files]).toEqual([]);
  });

  describe("during a check", () => {
    /** Gives up a photo right after Cloudinary was asked to move it. */
    async function cancelled() {
      const s = await setup();
      const id = await s.ana.authorize("message", s.ben.id);
      let answer!: { fail: () => void };
      s.rules.push((method) =>
        method === "rename"
          ? new Promise((_, reject) => {
              answer = { fail: () => reject(new Error("aborted")) };
            })
          : undefined,
      );
      const check = s.ana.verify(id).catch((error: Error) => error);
      await vi.waitFor(() => expect(answer).toBeDefined());
      const pass = async (ms: number) => {
        await vi.advanceTimersByTimeAsync(ms);
        await s.t.finishInProgressScheduledFunctions();
      };
      return {
        ...s,
        id,
        check,
        pass,
        loseAnswer: () => answer.fail(),
        /** The move happens now, whether or not anyone still waits for it. */
        land: () => {
          s.files.delete(`codexgram/${id}`);
          s.files.add(chatFile(id));
        },
      };
    }

    test("a move whose answer is lost leaves nothing behind", async () => {
      const s = await cancelled();
      await s.abandon(s.ana, [s.id]);
      s.land();
      await s.pass(1);
      s.loseAnswer();
      await s.check;
      await s.settle();
      expect([...s.files]).toEqual([]);
      expect(await s.rows("mediaDeletions")).toEqual([]);
    });

    test("nor does one that finishes a minute later, with the check cut short", async () => {
      const s = await cancelled();
      await s.abandon(s.ana, [s.id]);
      await s.pass(60_000);
      s.land();
      await s.settle();
      expect([...s.files]).toEqual([]);
    });

    test("nor one that was given up after the check had failed", async () => {
      const s = await cancelled();
      s.loseAnswer();
      await s.check;
      await s.abandon(s.ana, [s.id]);
      await s.pass(1000);
      s.land();
      await s.settle();
      expect([...s.files]).toEqual([]);
    });

    test("nor one given up just before the check finds out", async () => {
      const s = await cancelled();
      // As if the first deletion had already run its course.
      await s.abandon(s.ana, [s.id]);
      await s.settle();
      s.land();
      s.loseAnswer();
      await s.check;
      await s.settle();
      expect([...s.files]).toEqual([]);
    });

    /** Hours go by, with the sweep that runs in each. */
    const hours = async (s: Awaited<ReturnType<typeof setup>>, count: number) => {
      for (let i = 0; i < count; i++) {
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        await s.t.mutation(internal.media.sweepDeletions);
        await s.settle();
      }
    };

    test("a move that finishes days later, with nobody told, is still cleaned up", async () => {
      const s = await cancelled();
      await s.abandon(s.ana, [s.id]);
      await s.settle();
      // The last scheduled look found nothing, and that isn't the end of it.
      expect(await s.rows("mediaDeletions")).toMatchObject([
        { publicId: chatFile(s.id) },
      ]);
      await hours(s, 72);
      expect(await s.rows("mediaDeletions")).toHaveLength(1);
      s.land();
      await hours(s, 25);
      expect([...s.files]).toEqual([]);
      expect(await s.rows("mediaDeletions")).toEqual([]);
      expect(await s.rows("openMoves")).toEqual([]);
    });

    test("looking again gets rarer, up to once a day", async () => {
      const s = await cancelled();
      await s.abandon(s.ana, [s.id]);
      await s.settle();
      await hours(s, 24 * 5);
      s.calls.length = 0;
      await hours(s, 24 * 4);
      expect(s.calls.length).toBeGreaterThanOrEqual(3);
      expect(s.calls.length).toBeLessThanOrEqual(5);
    });

    test("a move Cloudinary refused leaves nothing to look for", async () => {
      const s = await setup();
      const id = await s.ana.authorize("message", s.ben.id);
      s.files.clear();
      await expect(s.ana.verify(id)).rejects.toThrow("didn’t finish uploading");
      expect(await s.rows("openMoves")).toEqual([]);
      await s.abandon(s.ana, [id]);
      await s.settle();
      expect(await s.rows("mediaDeletions")).toEqual([]);
    });

    test("a later refusal doesn't settle an earlier move that's still open", async () => {
      const s = await cancelled();
      s.loseAnswer();
      await s.check;
      s.rules.length = 0;
      const kept = [...s.files];
      s.files.clear();
      await s.pass(5000);
      await expect(s.ana.verify(s.id)).rejects.toThrow("didn’t finish");
      for (const file of kept) s.files.add(file);
      expect(await s.rows("openMoves")).toHaveLength(1);
      await s.abandon(s.ana, [s.id]);
      await s.settle();
      s.land();
      await hours(s, 3);
      expect([...s.files]).toEqual([]);
    });

    test("a photo that was checked again and sent is never deleted", async () => {
      const s = await cancelled();
      s.loseAnswer();
      await s.check;
      s.land();
      s.rules.length = 0;
      await s.pass(5000);
      await s.ana.verify(s.id);
      expect(await s.rows("openMoves")).toEqual([]);
      const message = await s.send([s.id]);
      // Even if a deletion for it were left over.
      for (const publicId of [`codexgram/${s.id}`, chatFile(s.id)])
        await s.t.run((ctx) =>
          ctx.db.insert("mediaDeletions", {
            publicId,
            attempts: 0,
            overdueAt: 0,
          }),
        );
      s.calls.length = 0;
      await hours(s, 2);
      expect(s.calls).toEqual([]);
      expect(await s.rows("mediaDeletions")).toEqual([]);
      expect(await s.open(s.ben, `${message}/full/0`)).toBe(200);
    });

    test("a deletion that looked too early doesn't settle the next one", async () => {
      const s = await setup();
      const [id] = await s.uploads(1);
      s.files.delete(chatFile(id));
      let early = true;
      s.rules.push((method, file) => {
        if (method !== "destroy" || file !== chatFile(id) || !early) return;
        early = false;
        // Nothing there. The file arrives before that answer does.
        return (async () => {
          s.files.add(file);
          await s.t.mutation(internal.media.markReady, {
            mediaId: id,
            width: 1,
            height: 1,
            version: 1,
          });
          return Response.json({ result: "not found" });
        })();
      });
      await s.abandon(s.ana, [id]);
      await s.settle();
      expect(early).toBe(false);
      expect([...s.files]).toEqual([]);
      expect(await s.rows("mediaDeletions")).toEqual([]);
    });
  });

  test("photos in use, and other people's, stay", async () => {
    const s = await setup();
    const sent = await s.uploads(3);
    const id = await s.send(sent);
    const waiting = await s.uploads(1);
    const theirs = await s.ben.upload("message", s.ana.id);
    const picture = await s.ana.upload("avatar");
    const post = await s.ana.upload("post");
    await s.ana.as.mutation(api.posts.create, { mediaId: post, caption: "" });
    // Even if one of them weren't marked as used.
    await s.t.run((ctx) => ctx.db.patch("media", sent[2], { status: "ready" }));
    await s.abandon(s.ana, [...sent, theirs, picture, post]);
    await s.abandon(s.ben, waiting);
    await expect(
      s.t.mutation(api.media.abandon, { mediaIds: waiting }),
    ).rejects.toThrow("Sign in");
    expect(await s.rows("mediaDeletions")).toEqual([]);
    expect(await s.rows("media")).toHaveLength(7);
    for (const i of [0, 1, 2])
      expect(await s.open(s.ben, `${id}/full/${i}`)).toBe(200);
  });

  test("ones nobody gave up expire after a day, and sent ones don't", async () => {
    const s = await setup();
    const sent = await s.uploads(3);
    await s.uploads(2);
    await s.send(sent);
    vi.advanceTimersByTime(DAY + 1);
    await s.settle();
    expect([...s.files].sort()).toEqual(sent.map(chatFile).sort());
    expect(await s.rows("media")).toHaveLength(3);
  });
});
