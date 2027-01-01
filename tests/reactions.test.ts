import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { Emoji } from "../convex/model/reactions";
import { backend, page } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup() {
  const { t, friends, join } = backend({ transactionLimits: true });
  const [ana, ben] = await friends("ana", "ben");
  const chat = (me: typeof ana, other: typeof ana) => ({
    ...me,
    say: (text: string) => me.send(other.id, text),
    react: (id: Id<"messages">, emoji: Emoji) =>
      me.as.mutation(api.messages.react, { id, emoji }),
    unreact: (id: Id<"messages">, emoji: Emoji) =>
      me.as.mutation(api.messages.unreact, { id, emoji }),
    remove: (id: Id<"messages">, scope: "me" | "everyone") =>
      me.as.mutation(api.messages.remove, { id, scope }),
    /** Mine and theirs for each message, newest first. */
    reactions: async () =>
      (
        await me.as.query(api.messages.list, { profileId: other.id, ...page() })
      ).page.map(({ reactions: { mine, theirs } }) => [mine, theirs]),
  });
  return {
    t,
    join,
    ana: chat(ana, ben),
    ben: chat(ben, ana),
    stored: () => t.run((ctx) => ctx.db.query("messageReactions").collect()),
  };
}

describe("reacting", () => {
  test("adds, changes and removes the member's one, and both see it", async () => {
    const { ana, ben, stored } = await setup();
    const id = await ana.say("hi");
    await ana.say("other");
    await ben.react(id, "❤️");
    expect(await ben.reactions()).toEqual([
      [null, null],
      ["❤️", null],
    ]);
    expect((await ana.reactions())[1]).toEqual([null, "❤️"]);
    // Also to one's own.
    await ana.react(id, "👍");
    await ben.react(id, "😡");
    expect((await ben.reactions())[1]).toEqual(["😡", "👍"]);
    expect(await stored()).toHaveLength(2);
    await ben.unreact(id, "😡");
    expect((await ana.reactions())[1]).toEqual(["👍", null]);
  });

  test("taking back one that was replaced meanwhile leaves the newer one", async () => {
    const { ana, ben } = await setup();
    const id = await ana.say("hi");
    await ana.react(id, "👍");
    await ben.react(id, "👍");
    await ben.react(id, "👎");
    await ben.unreact(id, "👍");
    expect(await ben.reactions()).toEqual([["👎", "👍"]]);
    // Nor does naming the other member's.
    await ana.unreact(id, "👎");
    expect(await ben.reactions()).toEqual([["👎", "👍"]]);
  });

  test("repeating it, also at the same moment, keeps one", async () => {
    const { ana, ben, stored } = await setup();
    const id = await ana.say("hi");
    await ben.unreact(id, "😂");
    await Promise.all([1, 2, 3].map(() => ben.react(id, "😂")));
    expect(await stored()).toHaveLength(1);
    await ben.unreact(id, "😂");
    await ben.unreact(id, "😂");
    expect(await stored()).toEqual([]);
  });

  test.each(["❤️", "👍", "👎", "😂", "😮", "😢", "😡"] as const)("takes %s", async (emoji) => {
    const { ana, ben } = await setup();
    const id = await ana.say("hi");
    await ben.react(id, emoji);
    expect(await ben.reactions()).toEqual([[emoji, null]]);
  });

  test("and nothing else", async () => {
    const { ana, ben, stored } = await setup();
    const id = await ana.say("hi");
    for (const other of ["🎉", "hello", ""])
      await expect(ben.react(id, other as Emoji)).rejects.toThrow();
    expect(await stored()).toEqual([]);
  });

  test("works on photos and shared posts", async () => {
    const { ana, ben } = await setup();
    const mediaId = await ana.upload("message", ben.id);
    const photo = await ana.send(ben.id, "", { mediaId });
    vi.advanceTimersByTime(5);
    const post = await ana.as.mutation(api.messages.send, {
      to: ben.id,
      text: "",
      postId: await ana.post(),
      clientId: "post",
    });
    await ben.react(photo, "😮");
    await ben.react(post, "😢");
    expect(await ben.reactions()).toEqual([
      ["😢", null],
      ["😮", null],
    ]);
  });

  test("isn't a message: previews, unread counts and notifications stay", async () => {
    const { t, ana, ben } = await setup();
    const id = await ana.say("one");
    await ana.say("two");
    const state = async () => ({
      inboxes: await Promise.all(
        [ana, ben].map(({ as }) => as.query(api.messages.inbox, page())),
      ),
      unread: await ben.as.query(api.messages.unreadTotal, {}),
      marks: await t.run((ctx) => ctx.db.query("readMarks").collect()),
      planned: await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      ),
    });
    const before = await state();
    expect(before.unread).toBe(2);
    await ben.react(id, "❤️");
    await ana.react(id, "😂");
    await ben.unreact(id, "❤️");
    expect(await state()).toEqual(before);
  });
});

describe("who can react", () => {
  test("only the two in the chat", async () => {
    const { t, join, ana, ben, stored } = await setup();
    const cat = await join("cat");
    await cat.follow(ana.id);
    await ana.follow(cat.id);
    // Being in another chat with a member isn't enough.
    await cat.send(ana.id, "hi");
    const id = await ana.say("hi");
    await ben.react(id, "❤️");
    for (const change of [api.messages.react, api.messages.unreact]) {
      await expect(
        cat.as.mutation(change, { id, emoji: "❤️" }),
      ).rejects.toThrow("no longer available");
      await expect(t.mutation(change, { id, emoji: "❤️" })).rejects.toThrow(
        "Sign in",
      );
    }
    expect(await stored()).toMatchObject([{ profileId: ben.id, emoji: "❤️" }]);
  });

  test.each(["ana", "ben"])("not after %s unfollows, except to take it back", async (who) => {
    const { ana, ben } = await setup();
    const id = await ana.say("hi");
    await ben.react(id, "❤️");
    if (who === "ana") await ana.follow(ben.id, false);
    else await ben.follow(ana.id, false);
    await expect(ben.react(id, "👍")).rejects.toThrow("both follow");
    await expect(ana.react(id, "👍")).rejects.toThrow("both follow");
    expect(await ana.reactions()).toEqual([[null, "❤️"]]);
    await ben.unreact(id, "❤️");
    expect(await ana.reactions()).toEqual([[null, null]]);
  });

  test("has a limit, which repeating doesn't use up", async () => {
    const { ana, ben } = await setup();
    const id = await ana.say("hi");
    for (let i = 0; i < 70; i++) await ben.react(id, "❤️");
    for (let i = 0; i < 70; i++) await ben.unreact(id, "👎");
    for (let i = 0; i < 59; i++) await ben.react(id, i % 2 ? "❤️" : "👍");
    await expect(ben.react(id, "😡")).rejects.toThrow("too often");
    await expect(ben.unreact(id, "👍")).rejects.toThrow("too often");
  });
});

describe("once the message is deleted", () => {
  test("for both, its reactions go with it, and only its own", async () => {
    const { ana, ben, stored } = await setup();
    const [id, other] = [await ana.say("hi"), await ana.say("other")];
    await ana.react(id, "😂");
    await ben.react(id, "❤️");
    await ben.react(other, "👍");
    await ana.remove(id, "everyone");
    expect(await stored()).toMatchObject([{ messageId: other }]);
    for (const change of [ben.react, ben.unreact])
      await expect(change(id, "❤️")).rejects.toThrow("no longer available");
  });

  test("for one of them, they can't react, and the other still sees it", async () => {
    const { ana, ben, stored } = await setup();
    const id = await ana.say("hi");
    await ben.react(id, "❤️");
    await ben.remove(id, "me");
    await expect(ben.react(id, "👍")).rejects.toThrow("no longer available");
    expect(await ben.reactions()).toEqual([]);
    expect(await ana.reactions()).toEqual([[null, "❤️"]]);
    await ana.react(id, "😢");
    // The second deletion removes it for good.
    await ana.remove(id, "me");
    expect(await stored()).toEqual([]);
  });
});
