import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { all, backend, page } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Scope = "me" | "everyone";

async function setup() {
  const { t, friends, join, ...cloudinary } = backend({ transactionLimits: true });
  const [ana, ben] = await friends("ana", "ben");
  const chat = (me: typeof ana, other: typeof ana) => ({
    ...me,
    /** Sends a message with this many new photos. */
    async photos(count: number, text = "", clientId?: string) {
      const mediaIds: Id<"media">[] = [];
      for (let i = 0; i < count; i++)
        mediaIds.push(await me.upload("message", other.id));
      const extra = { mediaIds, ...(clientId && { clientId }) };
      return { id: await me.send(other.id, text, extra), mediaIds };
    },
    say: (text: string, extra?: Parameters<typeof me.send>[2]) =>
      me.send(other.id, text, extra),
    remove: (id: Id<"messages">, scope: Scope) =>
      me.as.mutation(api.messages.remove, { id, scope }),
    removePhoto: (id: Id<"messages">, position: number, scope: Scope) =>
      me.as.mutation(api.messages.removePhoto, { id, position, scope }),
    /** What the chat shows: each text with the positions of its photos. */
    async shown() {
      const { page: rows } = await me.as.query(api.messages.list, {
        profileId: other.id,
        ...page(),
      });
      return rows.map(({ text, photos }) => [
        text,
        photos.map(({ position }) => position),
      ]);
    },
    inbox: async () => (await me.as.query(api.messages.inbox, page())).page,
    open: async (id: Id<"messages">, position?: number) =>
      (
        await me.as.fetch(
          `/chat-photos/${id}/full${position === undefined ? "" : `/${position}`}`,
        )
      ).status,
    timeline: async (
      direction: "older" | "newer",
      from?: string,
      size = 20,
      profileId: string = other.id,
    ) =>
      await all(
        (opts) =>
          me.as.query(api.messages.photos, { profileId, from, direction, ...opts }),
        size,
      ),
  });
  return {
    t,
    join,
    ana: chat(ana, ben),
    ben: chat(ben, ana),
    left: (ids: Id<"media">[]) =>
      ids.map((id) => cloudinary.files.has(`codexgram/chat/${id}`)),
    rows: (table: "messages" | "messagePhotos" | "hiddenPhotos" | "photoEdits" | "media") =>
      t.run((ctx) => ctx.db.query(table).collect()),
    settle: () => t.finishAllScheduledFunctions(vi.runAllTimers),
    ...cloudinary,
  };
}

describe("deleting one photo of several", () => {
  test("for me leaves it for the other, and the rest for both", async () => {
    const { ana, ben, left, settle } = await setup();
    const { id, mediaIds } = await ana.photos(3, "trip");
    await ben.removePhoto(id, 0, "me");
    await ben.removePhoto(id, 0, "me");
    await settle();
    expect(await ben.shown()).toEqual([["trip", [1, 2]]]);
    expect(await ana.shown()).toEqual([["trip", [0, 1, 2]]]);
    expect(await ben.open(id, 0)).toBe(404);
    expect(await ben.open(id, 1)).toBe(200);
    expect(await ana.open(id, 0)).toBe(200);
    expect(await ben.inbox()).toMatchObject([{ photoCount: 2, unread: 1 }]);
    expect(await ana.inbox()).toMatchObject([{ photoCount: 3 }]);
    expect(left(mediaIds)).toEqual([true, true, true]);
    // Phones that only know about one photo get the first that's left.
    expect(await ben.open(id)).toBe(200);
  });

  test("for everyone removes just that file, and the others keep their addresses", async () => {
    const s = await setup();
    const { ana, ben } = s;
    const { id, mediaIds } = await ana.photos(4, "trip");
    const served = async (position: number) => {
      s.calls.length = 0;
      expect(await ben.open(id, position)).toBe(200);
      return s.calls[0].id;
    };
    // The first is stored differently, and so is the one that follows it.
    for (const [position, rest] of [
      [0, [1, 2, 3]],
      [2, [1, 3]],
      [1, [3]],
    ] as const) {
      await ana.removePhoto(id, position, "everyone");
      await ana.removePhoto(id, position, "everyone");
      await s.settle();
      expect(await ben.shown()).toEqual([["trip", rest]]);
      expect(await ana.shown()).toEqual([["trip", rest]]);
      expect(await ana.open(id, position)).toBe(404);
      for (const other of rest)
        expect(await served(other)).toBe(`codexgram/chat/${mediaIds[other]}`);
    }
    expect(s.left(mediaIds)).toEqual([false, false, false, true]);
    expect(await s.rows("media")).toHaveLength(1);
  });

  test("a phone that sends the message again gets the same answer", async () => {
    const s = await setup();
    const { id, mediaIds } = await s.ana.photos(3, "trip", "same");
    await s.ana.removePhoto(id, 0, "everyone");
    const again = (ids: Id<"media">[], text = "trip") =>
      s.ana.say(text, { mediaIds: ids, clientId: "same" });
    expect(await again(mediaIds)).toBe(id);
    // What's left of it isn't what was sent.
    await expect(again(mediaIds.slice(1))).rejects.toThrow("sent differently");
    await expect(again(mediaIds, "other")).rejects.toThrow("sent differently");
    expect(await s.ben.shown()).toEqual([["trip", [1, 2]]]);
    await s.ana.remove(id, "everyone");
    expect(await again(mediaIds)).toBe(id);
    await expect(again(mediaIds.slice(1))).rejects.toThrow("sent differently");
    expect(await s.ben.shown()).toEqual([]);
    for (const table of ["messagePhotos", "hiddenPhotos", "photoEdits", "media"] as const)
      expect(await s.rows(table), table).toEqual([]);
  });

  test("a failed file deletion is tried again, and only for that photo", async () => {
    const s = await setup();
    const { id, mediaIds } = await s.ana.photos(2);
    let failures = 2;
    s.rules.push((method) =>
      method === "destroy" && failures-- > 0
        ? new Response("", { status: 500 })
        : undefined,
    );
    await s.ana.removePhoto(id, 1, "everyone");
    expect(await s.ben.open(id, 1)).toBe(404);
    await s.settle();
    expect(s.left(mediaIds)).toEqual([true, false]);
  });
});

describe("who can delete a photo", () => {
  test("only its sender for everyone, and only members at all", async () => {
    const { t, join, ana, ben } = await setup();
    const { id } = await ana.photos(2);
    const cat = await join("cat");
    // Being in another chat with a member isn't enough.
    await cat.follow(ana.id);
    await ana.follow(cat.id);
    await cat.send(ana.id, "hi");
    for (const scope of ["me", "everyone"] as const) {
      const args = { id, position: 0, scope };
      await expect(cat.as.mutation(api.messages.removePhoto, args)).rejects.toThrow(
        "can’t be deleted",
      );
      await expect(t.mutation(api.messages.removePhoto, args)).rejects.toThrow("Sign in");
    }
    await expect(ben.removePhoto(id, 0, "everyone")).rejects.toThrow("Only the person");
    expect(await ana.shown()).toEqual([["", [0, 1]]]);
    expect(await ben.shown()).toEqual([["", [0, 1]]]);
    // The same answers once it's gone.
    await ana.remove(id, "everyone");
    await expect(ben.removePhoto(id, 0, "everyone")).rejects.toThrow("Only the person");
    await ben.removePhoto(id, 0, "me");
  });

  test("a photo that isn't there changes nothing", async () => {
    const { ana, rows } = await setup();
    const { id } = await ana.photos(2);
    const text = await ana.say("text");
    for (const position of [2, -1, 0.5]) {
      await ana.removePhoto(id, position, "everyone");
      await ana.removePhoto(id, position, "me");
    }
    await ana.removePhoto(text, 0, "everyone");
    expect(await ana.shown()).toEqual([["text", []], ["", [0, 1]]]);
    expect(await rows("hiddenPhotos")).toEqual([]);
    expect(await rows("photoEdits")).toEqual([]);
  });

  test("members still can after an unfollow", async () => {
    const { ana, ben } = await setup();
    const { id } = await ana.photos(3);
    await ben.follow(ana.id, false);
    await ben.removePhoto(id, 0, "me");
    await ana.removePhoto(id, 1, "everyone");
    expect(await ben.shown()).toEqual([["", [2]]]);
  });
});

describe("a photo's file", () => {
  test("goes once both members deleted the photo", async () => {
    const { ana, ben, left, settle } = await setup();
    const { id, mediaIds } = await ana.photos(3);
    await ana.removePhoto(id, 1, "me");
    await settle();
    expect(left(mediaIds)).toEqual([true, true, true]);
    await ben.removePhoto(id, 1, "me");
    await settle();
    expect(left(mediaIds)).toEqual([true, false, true]);
    expect(await ana.shown()).toEqual([["", [0, 2]]]);
  });

  test.each(["message first", "photo first"])(
    "goes once one deleted the photo and the other the message, %s",
    async (order) => {
      const { ana, ben, left, settle } = await setup();
      const { id, mediaIds } = await ana.photos(3);
      const steps = [
        () => ben.remove(id, "me"),
        () => ana.removePhoto(id, 0, "me"),
      ];
      if (order === "photo first") steps.reverse();
      await steps[0]();
      await settle();
      expect(left(mediaIds)).toEqual([true, true, true]);
      await steps[1]();
      await settle();
      expect(left(mediaIds)).toEqual([false, true, true]);
      expect(await ana.shown()).toEqual([["", [1, 2]]]);
      expect(await ben.shown()).toEqual([]);
    },
  );

  test("stays while anything else uses it", async () => {
    const { t, ana, left, settle } = await setup();
    const { id, mediaIds } = await ana.photos(3);
    await t.run(async (ctx) => {
      await ctx.db.insert("posts", {
        authorId: ana.id,
        mediaId: mediaIds[0],
        caption: "",
        likeCount: 0,
        commentCount: 0,
      });
      await ctx.db.patch("profiles", ana.id, { avatarMediaId: mediaIds[1] });
    });
    for (const position of [0, 1, 2]) await ana.removePhoto(id, position, "everyone");
    await settle();
    expect(left(mediaIds)).toEqual([true, true, false]);
  });
});

describe("deleting the last photo someone can see", () => {
  test("deletes a message without a caption, with its preview and count", async () => {
    const { ana, ben, rows, files, settle } = await setup();
    await ana.say("before");
    const { id } = await ana.photos(2);
    expect(await ben.inbox()).toMatchObject([{ photoCount: 2, unread: 2 }]);
    await ben.removePhoto(id, 0, "me");
    expect(await ben.inbox()).toMatchObject([{ photoCount: 1, unread: 2 }]);
    await ben.removePhoto(id, 1, "me");
    expect(await ben.shown()).toEqual([["before", []]]);
    expect(await ben.inbox()).toMatchObject([{ text: "before", photo: false, unread: 1 }]);
    expect(await ana.shown()).toEqual([["", [0, 1]], ["before", []]]);

    await ana.removePhoto(id, 0, "me");
    await ana.removePhoto(id, 1, "me");
    await settle();
    expect(await ana.shown()).toEqual([["before", []]]);
    expect(await rows("messages")).toHaveLength(1);
    expect([...files]).toEqual([]);
  });

  test("keeps the caption, as a text", async () => {
    const { ana, ben, files, settle } = await setup();
    const { id } = await ana.photos(2, "trip");
    await ben.removePhoto(id, 0, "me");
    await ben.removePhoto(id, 1, "me");
    expect(await ben.shown()).toEqual([["trip", []]]);
    expect(await ben.inbox()).toMatchObject([
      { text: "trip", photo: false, photoCount: 0, unread: 1 },
    ]);
    await ana.removePhoto(id, 0, "everyone");
    await ana.removePhoto(id, 1, "everyone");
    await settle();
    expect(await ana.shown()).toEqual([["trip", []]]);
    expect([...files]).toEqual([]);
  });

  test("by its sender deletes it for a member who deleted the others", async () => {
    const { ana, ben } = await setup();
    const { id } = await ana.photos(2);
    await ben.removePhoto(id, 1, "me");
    await ana.removePhoto(id, 0, "everyone");
    // Not an empty bubble.
    expect(await ben.shown()).toEqual([]);
    expect(await ben.inbox()).toEqual([]);
    expect(await ana.shown()).toEqual([["", [1]]]);
    await ana.removePhoto(id, 1, "me");
    expect(await ana.shown()).toEqual([]);
  });
});

describe("the photos of a chat", () => {
  const list = (rows: { id: string; photos: { position: number }[] }[]) =>
    rows.map(({ id, photos }) => [id, photos.map(({ position }) => position)]);

  test("go both ways from one of them, without texts or deleted ones", async () => {
    const { ana, ben } = await setup();
    const one = (await ana.photos(1)).id;
    await ana.say("text");
    const two = (await ben.photos(3, "trip")).id;
    // Only its caption is left.
    await ana.removePhoto((await ben.photos(1, "gone")).id, 0, "me");
    const three = (await ana.photos(1)).id;
    const four = (await ben.photos(2)).id;
    const five = (await ana.photos(1)).id;
    await ana.removePhoto(two, 1, "me");
    await ana.remove(four, "me");
    for (const size of [1, 2, 20]) {
      expect(list((await ana.timeline("older", three, size)).rows)).toEqual([
        [three, [0]],
        [two, [0, 2]],
        [one, [0]],
      ]);
      expect(list((await ana.timeline("newer", three, size)).rows)).toEqual([[five, [0]]]);
    }
    const theirs = list((await ben.timeline("older")).rows).map(([id]) => id);
    expect(theirs).toEqual([five, four, three, expect.any(String), two, one]);
    // The one it started from can go meanwhile.
    await ana.remove(three, "everyone");
    expect(list((await ana.timeline("older", three)).rows).map(([id]) => id)).toEqual([
      two,
      one,
    ]);
    expect(list((await ana.timeline("newer", three)).rows)).toEqual([[five, [0]]]);
  });

  test("are only for its members", async () => {
    const { t, join, ana, ben } = await setup();
    const cat = await join("cat");
    await cat.follow(ana.id);
    await ana.follow(cat.id);
    const hi = await cat.send(ana.id, "hi");
    const { id } = await ana.photos(1);
    const see = async (as: typeof ana.as | typeof t, profileId: string) =>
      (
        await as.query(api.messages.photos, {
          profileId,
          from: id,
          direction: "older",
          ...page(),
        })
      ).page.length;
    expect(await see(ben.as, ana.id)).toBe(1);
    expect(await see(cat.as, ana.id)).toBe(0);
    expect(await see(cat.as, ben.id)).toBe(0);
    expect(await see(t, ana.id)).toBe(0);
    // A message from another chat isn't a way into this one, or that one.
    expect((await ana.timeline("older", id, 20, cat.id)).rows).toEqual([]);
    expect((await ana.timeline("newer", hi)).rows).toEqual([]);
    expect((await ana.timeline("older", "nonsense")).rows).toEqual([]);
  });

  test("are found behind thousands of long texts", async () => {
    const { t, ana, ben } = await setup();
    const old = (await ana.photos(2)).id;
    await t.run(async (ctx) => {
      const { conversationId } = (await ctx.db.get("messages", old))!;
      for (let i = 0; i < 2500; i++)
        await ctx.db.insert("messages", {
          conversationId,
          senderId: ana.id,
          text: "文".repeat(2000),
          clientId: `seed${i}`,
        });
    });
    const last = (await ben.photos(1)).id;
    const { rows, pages } = await ben.timeline("older", last);
    expect(list(rows)).toEqual([[last, [0]], [old, [0, 1]]]);
    // Not one for every few texts.
    expect(pages).toBeLessThan(5);
  }, 30_000);
});

describe("whether a message was sent with several photos", () => {
  const flags = async (who: Awaited<ReturnType<typeof setup>>["ana"]) => [
    ...(await who.timeline("older")).rows.map(({ batch }) => batch),
  ];

  test("is told however few each member has left, and to both the same", async () => {
    const s = await setup();
    const { id } = await s.ana.photos(3);
    await s.ana.photos(1, "single");
    expect(await flags(s.ana)).toEqual([false, true]);
    await s.ana.removePhoto(id, 0, "me");
    await s.ana.removePhoto(id, 1, "me");
    expect(await s.ana.shown()).toEqual([["single", [0]], ["", [2]]]);
    expect(await flags(s.ana)).toEqual([false, true]);
    // The other member deleting the same ones changes nothing here to notice.
    await s.ben.removePhoto(id, 0, "me");
    await s.ben.removePhoto(id, 1, "me");
    expect(await s.rows("messagePhotos")).toEqual([]);
    expect(await flags(s.ana)).toEqual([false, true]);
    expect(await flags(s.ben)).toEqual([false, true]);
  });

  test("the last one I see can go for everyone without the others", async () => {
    const s = await setup();
    const { id, mediaIds } = await s.ana.photos(3, "trip");
    await s.ana.removePhoto(id, 0, "me");
    await s.ana.removePhoto(id, 1, "me");
    await s.ana.removePhoto(id, 2, "everyone");
    await s.settle();
    expect(await s.ana.shown()).toEqual([["trip", []]]);
    expect(await s.ben.shown()).toEqual([["trip", [0, 1]]]);
    expect(s.left(mediaIds)).toEqual([true, true, false]);
  });
});
