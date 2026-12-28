import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { all, backend, page } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Scope = "me" | "everyone";

async function setup() {
  const { t, friends, join, ...cloudinary } = backend();
  const [ana, ben] = await friends("ana", "ben");
  const chat = (me: typeof ana, other: typeof ana) => ({
    ...me,
    say: (text: string, extra?: Parameters<typeof me.send>[2]) =>
      me.send(other.id, text, extra),
    /** Sends a new photo. */
    async photo(text = "", clientId?: string) {
      const mediaId = await me.upload("message", other.id);
      const id = await me.send(other.id, text, {
        mediaId,
        ...(clientId && { clientId }),
      });
      return { id, mediaId, file: `codexgram/chat/${mediaId}` };
    },
    remove: (id: Id<"messages">, scope: Scope = "me") =>
      me.as.mutation(api.messages.remove, { id, scope }),
    list: async (size = 20) =>
      await all(
        (opts) => me.as.query(api.messages.list, { profileId: other.id, ...opts }),
        size,
      ),
    texts: async () =>
      (
        await me.as.query(api.messages.list, { profileId: other.id, ...page() })
      ).page.map(({ text }) => text),
    inbox: async () => (await me.as.query(api.messages.inbox, page())).page,
    unread: () => me.as.query(api.messages.unreadTotal, {}),
    read: (through: Id<"messages">) =>
      me.as.mutation(api.messages.markRead, { profileId: other.id, through }),
    open: async (id: Id<"messages">, size = "full") =>
      (await me.as.fetch(`/chat-photos/${id}/${size}`)).status,
    hasPhoto: (id: Id<"messages">) =>
      me.as.query(api.messages.hasPhoto, { messageId: id }),
  });
  const rows = (
    table: "messages" | "media" | "mediaDeletions" | "hiddenMessages" | "deletedMessages",
  ) => t.run((ctx) => ctx.db.query(table).collect());
  return {
    t,
    join,
    ana: chat(ana, ben),
    ben: chat(ben, ana),
    rows,
    settle: () => t.finishAllScheduledFunctions(vi.runAllTimers),
    ...cloudinary,
  };
}

describe("who can delete a message", () => {
  test("only its sender for everyone, and only members at all", async () => {
    const { t, join, ana, ben } = await setup();
    const cat = await join("cat");
    // Being in another chat with a member isn't enough.
    await cat.follow(ana.id);
    await ana.follow(cat.id);
    await cat.send(ana.id, "hi");
    const id = await ana.say("hello");
    const asCat = (scope: Scope) =>
      cat.as.mutation(api.messages.remove, { id, scope });
    for (const scope of ["me", "everyone"] as const) {
      await expect(asCat(scope)).rejects.toThrow("can’t be deleted");
      await expect(
        t.mutation(api.messages.remove, { id, scope }),
      ).rejects.toThrow("Sign in");
    }
    await expect(ben.remove(id, "everyone")).rejects.toThrow("Only the person");
    expect(await ana.texts()).toEqual(["hello"]);
    expect(await ben.texts()).toEqual(["hello"]);

    // Outsiders can't tell that it ever existed either.
    await ana.remove(id, "everyone");
    await expect(asCat("me")).rejects.toThrow("can’t be deleted");
    await expect(ben.remove(id, "everyone")).rejects.toThrow("Only the person");
  });

  test("members still can after an unfollow", async () => {
    const { ana, ben } = await setup();
    const [one, two] = [await ana.say("one"), await ana.say("two")];
    await ben.follow(ana.id, false);
    await ben.remove(one);
    await ana.remove(two, "everyone");
    expect(await ben.texts()).toEqual([]);
    expect(await ana.texts()).toEqual(["one"]);
  });
});

describe("deleting for one member", () => {
  test.each(["sender", "recipient"])("leaves it for the other, as the %s", async (who) => {
    const { ana, ben, rows } = await setup();
    const { id, file } = await ana.photo("look");
    const [me, other] = who === "sender" ? [ana, ben] : [ben, ana];
    await me.remove(id);
    await me.remove(id);
    expect(await me.texts()).toEqual([]);
    expect(await me.open(id)).toBe(404);
    expect(await me.open(id, "thumbnail")).toBe(404);
    expect(await me.hasPhoto(id)).toBe(false);

    expect(await other.texts()).toEqual(["look"]);
    expect(await other.open(id)).toBe(200);
    expect(await other.hasPhoto(id)).toBe(true);
    expect(await rows("hiddenMessages")).toHaveLength(1);
    expect(await rows("mediaDeletions")).toEqual([]);
    expect(file).toMatch("codexgram/chat/");
  });

  test("moves the preview back, and hides an emptied chat until the next message", async () => {
    const { ana, ben } = await setup();
    const [one, two, three] = [
      await ana.say("one"),
      await ben.say("two"),
      await ana.say("three"),
    ];
    const sentAt = (await ana.inbox())[0].createdAt;
    await ana.remove(two);
    expect(await ana.inbox()).toMatchObject([{ text: "three" }]);
    await ana.remove(three);
    const [row] = await ana.inbox();
    expect(row).toMatchObject({ text: "one", outgoing: true });
    expect(row.createdAt).toBeLessThan(sentAt);
    expect(await ben.inbox()).toMatchObject([{ text: "three", outgoing: false }]);
    await ana.remove(one);
    expect(await ana.inbox()).toEqual([]);
    await ben.say("four");
    expect(await ana.inbox()).toMatchObject([{ text: "four", unread: 1 }]);
    expect(await ana.texts()).toEqual(["four"]);
  });

  test("a chat with an older last message sorts below newer ones", async () => {
    const { join, ana, ben } = await setup();
    const cat = await join("cat");
    await cat.follow(ana.id);
    await ana.follow(cat.id);
    await ben.say("old");
    await cat.send(ana.id, "middle");
    const newest = await ben.say("new");
    const order = async () => (await ana.inbox()).map(({ text }) => text);
    expect(await order()).toEqual(["new", "middle"]);
    await ana.remove(newest);
    expect(await order()).toEqual(["middle", "old"]);
  });
});

describe("deleting for everyone", () => {
  test("removes it for both, with its preview and content", async () => {
    const { ana, ben, rows } = await setup();
    await ana.say("first");
    const id = await ana.say("secret");
    await ana.remove(id, "everyone");
    for (const who of [ana, ben]) {
      expect(await who.texts()).toEqual(["first"]);
      expect(await who.inbox()).toMatchObject([{ text: "first" }]);
    }
    expect(JSON.stringify(await rows("deletedMessages"))).not.toContain("secret");
    // Repeating it, for example after losing the connection, is harmless.
    await ana.remove(id, "everyone");
    await ana.remove(id);
    await ben.remove(id);
    expect(await rows("deletedMessages")).toHaveLength(1);
  });

  test("works after either member deleted it for themselves", async () => {
    const { ana, ben, rows } = await setup();
    const id = await ana.say("one");
    await ben.remove(id);
    await ana.remove(id, "everyone");
    expect(await ana.texts()).toEqual([]);
    expect(await ben.unread()).toBe(0);
    expect(await rows("hiddenMessages")).toEqual([]);
  });

  test("a message sent again doesn't come back", async () => {
    const { ana, ben, rows } = await setup();
    const { id, mediaId } = await ana.photo("look", "same");
    await ana.remove(id, "everyone");
    expect(await ana.say("look", { mediaId, clientId: "same" })).toBe(id);
    expect(await rows("messages")).toEqual([]);
    expect(await ben.unread()).toBe(0);
    await ana.say("next");
    expect(await ben.texts()).toEqual(["next"]);
  });
});

describe("unread counts", () => {
  test.each([
    ["the recipient deletes it", "ben", "me"],
    ["it's deleted for everyone", "ana", "everyone"],
  ] as const)("only drop for an unread message when %s", async (_, who, scope) => {
    const members = await setup();
    const { ana, ben } = members;
    const read = await ana.say("read");
    await ben.read(read);
    const mine = await ben.say("mine");
    const [one, two] = [await ana.say("one"), await ana.say("two")];
    expect(await ben.unread()).toBe(2);
    await members[who].remove(read, scope);
    expect(await ben.unread()).toBe(2);
    await ben.remove(mine);
    expect(await ben.unread()).toBe(2);
    await members[who].remove(one, scope);
    await members[who].remove(one, scope);
    expect(await ben.unread()).toBe(1);
    expect(await ben.inbox()).toMatchObject([{ text: "two", unread: 1 }]);
    await members[who].remove(two, scope);
    expect(await ben.unread()).toBe(0);
    // The one from ben, which he only deleted for himself.
    expect(await ana.unread()).toBe(1);
  });

  test("aren't affected when the sender deletes it for themselves", async () => {
    const { ana, ben } = await setup();
    await ana.remove(await ana.say("one"));
    expect(await ben.unread()).toBe(1);
  });

  test("don't count deleted messages again when older ones are read", async () => {
    const { ana, ben } = await setup();
    const ids = [];
    for (const text of ["one", "two", "three", "four"]) ids.push(await ana.say(text));
    await ben.remove(ids[2]);
    expect(await ben.unread()).toBe(3);
    await ben.read(ids[0]);
    expect(await ben.unread()).toBe(2);
    // Already deleted by the time the phone reports having seen it.
    await ana.remove(ids[1], "everyone");
    expect(await ben.unread()).toBe(1);
    const five = await ana.say("five");
    await ana.remove(five, "everyone");
    await ben.read(five);
    expect(await ben.unread()).toBe(0);
  });
});

test("pages have every message that's left, once and in order", async () => {
  const { ana, ben } = await setup();
  const ids: Id<"messages">[] = [];
  for (let i = 0; i < 40; i++)
    ids.push(await (i % 2 ? ana : ben).say(String(i)));
  // More in a row than fit on one page.
  for (let i = 10; i < 22; i++) await ana.remove(ids[i]);
  await ana.remove(ids[35], "everyone");
  const { rows, pages } = await ana.list(5);
  const numbers = Array.from({ length: 40 }, (_, i) => 39 - i);
  expect(rows.map(({ text }) => Number(text))).toEqual(
    numbers.filter((i) => i !== 35 && (i < 10 || i > 21)),
  );
  expect(pages).toBeGreaterThan(5);
  expect((await ben.list(5)).rows.map(({ text }) => Number(text))).toEqual(
    numbers.filter((i) => i !== 35),
  );
  // The preview skips all the hidden ones too.
  for (let i = 39; i > 21; i--) await ana.remove(ids[i]);
  expect(await ana.inbox()).toMatchObject([{ text: "9" }]);
});

describe("photos", () => {
  const gone = async (
    { ana, ben, rows, files, settle }: Awaited<ReturnType<typeof setup>>,
    { id, file }: { id: Id<"messages">; file: string },
  ) => {
    // Nobody can open it, even before Cloudinary has deleted it.
    for (const who of [ana, ben]) {
      expect(await who.open(id)).toBe(404);
      expect(await who.hasPhoto(id)).toBe(false);
    }
    expect(await rows("media")).toEqual([]);
    await settle();
    expect(files.has(file)).toBe(false);
    expect(await rows("mediaDeletions")).toEqual([]);
  };

  test("go when deleted for everyone", async () => {
    const s = await setup();
    const photo = await s.ana.photo();
    await s.ana.remove(photo.id, "everyone");
    expect(s.files.has(photo.file)).toBe(true);
    await gone(s, photo);
  });

  test.each([
    ["sender", "recipient"],
    ["recipient", "sender"],
  ])("go once the %s and then the %s deleted it", async (first) => {
    const s = await setup();
    const photo = await s.ana.photo();
    const order = first === "sender" ? [s.ana, s.ben] : [s.ben, s.ana];
    await order[0].remove(photo.id);
    await s.settle();
    expect(s.files.has(photo.file)).toBe(true);
    await order[1].remove(photo.id);
    await gone(s, photo);
  });

  test.each([
    ["me", "me"],
    ["everyone", "me"],
    ["me", "everyone"],
    ["everyone", "everyone"],
  ] as const)("go once when deleted at the same time for %s and %s", async (a, b) => {
    const s = await setup();
    await s.ana.say("before");
    const photo = await s.ana.photo();
    await Promise.all([
      s.ana.remove(photo.id, a),
      // The recipient can only delete it for themselves.
      b === "me" ? s.ben.remove(photo.id) : s.ana.remove(photo.id, b),
    ]);
    expect(await s.rows("deletedMessages")).toHaveLength(1);
    expect(await s.rows("hiddenMessages")).toEqual([]);
    expect(await s.ben.unread()).toBe(1);
    await gone(s, photo);
    const destroyed = s.calls.filter(
      ({ method, id }) => method === "destroy" && id === photo.file,
    );
    expect(destroyed).toHaveLength(1);
  });

  test("stay while another message shows them", async () => {
    const s = await setup();
    const photo = await s.ana.photo();
    // The app never does this. It would lose a photo that's still needed.
    const other = await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...message } = (await ctx.db.get(
        "messages",
        photo.id,
      ))!;
      return await ctx.db.insert("messages", { ...message, clientId: "other" });
    });
    await s.ana.remove(photo.id, "everyone");
    await s.settle();
    expect(await s.ben.open(photo.id)).toBe(404);
    expect(await s.ben.open(other)).toBe(200);
    await s.ana.remove(other, "everyone");
    await gone(s, { ...photo, id: other });
  });

  test("other photos and messages aren't touched", async () => {
    const s = await setup();
    const kept = await s.ana.photo("kept");
    const { id } = await s.ana.photo("gone");
    await s.ana.remove(id, "everyone");
    await s.settle();
    expect([...s.files]).toEqual([kept.file]);
    expect(await s.ben.open(kept.id)).toBe(200);
  });

  test("are deleted later if Cloudinary fails, and stay closed meanwhile", async () => {
    const s = await setup();
    const photo = await s.ana.photo();
    let failures = 0;
    s.rules.push((method, id) => {
      if (method !== "destroy" || id !== photo.file || failures === 3) return;
      if (++failures === 2) throw new Error("no connection");
      return new Response("", { status: 500 });
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await s.ana.remove(photo.id, "everyone");
    await gone(s, photo);
    expect(failures).toBe(3);
    log.mockRestore();
  });

  test("are deleted by the hourly sweep if the scheduled run was lost", async () => {
    const s = await setup();
    const photo = await s.ana.photo();
    await s.ana.remove(photo.id, "everyone");
    await s.t.run(async (ctx) => {
      for (const job of await ctx.db.system
        .query("_scheduled_functions")
        .collect())
        if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    });
    await s.settle();
    expect(s.files.has(photo.file)).toBe(true);
    vi.advanceTimersByTime(60 * 60 * 1000);
    await s.t.mutation(internal.media.sweepDeletions, {});
    await gone(s, photo);
  });
});
