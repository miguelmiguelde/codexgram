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

async function setup(options?: Parameters<typeof backend>[0]) {
  const { t, friends, join, ...cloudinary } = backend(options);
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
    table:
      | "messages"
      | "media"
      | "mediaDeletions"
      | "hiddenMessages"
      | "deletedMessages"
      | "readMarks",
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

  test("are right in chats from before read positions were stored", async () => {
    const { t, ana, ben } = await setup();
    const ids = [];
    for (const text of ["one", "two", "three", "four", "five"])
      ids.push(await ana.say(text));
    await ben.read(ids[1]);
    const forget = () =>
      t.run(async (ctx) => {
        for (const { _id } of await ctx.db.query("readMarks").collect())
          await ctx.db.delete("readMarks", _id);
      });
    await forget();
    await ben.remove(ids[1]);
    expect(await ben.unread()).toBe(3);
    await forget();
    await ana.remove(ids[2], "everyone");
    expect(await ben.unread()).toBe(2);
    await forget();
    await ben.read(ids[3]);
    expect(await ben.unread()).toBe(1);
    await forget();
    await ana.say("six");
    expect(await ben.unread()).toBe(2);
    await ben.read(ids[4]);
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

describe("very long chats", () => {
  /** Members with Convex's limits on, and a way to add many messages at once. */
  async function longChat() {
    const s = await setup({ transactionLimits: true });
    /** Adds messages the way sending them would, past the rate limit. */
    async function seed(
      from: "ana" | "ben",
      count: number,
      { text = "", hiddenFor }: { text?: string; hiddenFor?: "ana" | "ben" } = {},
    ) {
      const [sender, recipient] = from === "ana" ? [s.ana, s.ben] : [s.ben, s.ana];
      for (let done = 0; done < count; done += 200) {
        vi.advanceTimersByTime(5);
        await s.t.run(async (ctx) => {
          const sides = await ctx.db.query("conversationMembers").collect();
          const side = (id: Id<"profiles">) =>
            sides.find(({ profileId }) => profileId === id)!;
          const { conversationId } = sides[0];
          const batch = Math.min(200, count - done);
          let last!: Id<"messages">;
          for (let i = 0; i < batch; i++) {
            last = await ctx.db.insert("messages", {
              conversationId,
              senderId: sender.id,
              text,
              clientId: `seed${from}${done + i}`,
            });
            if (hiddenFor)
              await ctx.db.insert("hiddenMessages", {
                messageId: last,
                conversationId,
                profileId: s[hiddenFor].id,
                sentAt: (await ctx.db.get("messages", last))!._creationTime,
              });
          }
          if (hiddenFor) return;
          const latest = { lastMessageId: last, lastMessageAt: Date.now() };
          await ctx.db.patch("conversationMembers", side(sender.id)._id, latest);
          await ctx.db.patch("conversationMembers", side(recipient.id)._id, {
            ...latest,
            unread: side(recipient.id).unread + batch,
          });
        });
      }
    }
    return { ...s, seed };
  }

  test("deleting a read message keeps an unread one from long ago", async () => {
    const { ana, ben, seed } = await longChat();
    const read = await ana.say("read");
    await ben.read(read);
    const unread = await ana.say("unread");
    // Ben goes on writing without looking, for example from another phone.
    await seed("ben", 2100);
    await ben.remove(read);
    expect(await ben.unread()).toBe(1);
    await ana.remove(unread, "everyone");
    expect(await ben.unread()).toBe(0);
  }, 30_000);

  test("reading part of a long backlog leaves exactly the rest unread", async () => {
    const { ana, ben, seed, settle } = await longChat();
    const first = await ana.say("first");
    await seed("ana", 1200);
    const middle = await ana.say("middle");
    await seed("ana", 2100);
    const count = async () => (await ben.inbox())[0].unread;
    expect(await count()).toBe(3302);
    await ben.read(first);
    expect(await count()).toBe(3301);
    await ben.read(middle);
    // In steps, and what arrives or goes meanwhile still counts.
    const extra = await ana.say("extra");
    await ana.remove(first, "everyone");
    await settle();
    expect(await count()).toBe(2101);
    await ben.remove(extra);
    expect(await count()).toBe(2100);
    await ben.read(first);
    expect(await count()).toBe(2100);
    await ben.read(await ana.say("last"));
    await settle();
    expect(await ben.unread()).toBe(0);
  }, 30_000);

  describe("from before read positions were stored", () => {
    /** 3,002 unread messages after a read one, and no stored position. */
    async function oldChat() {
      const s = await longChat();
      const read = await s.ana.say("read");
      await s.ben.read(read);
      const oldest = await s.ana.say("oldest unread");
      await s.seed("ana", 1000);
      const middle = await s.ana.say("middle");
      await s.seed("ana", 2000);
      await s.t.run(async (ctx) => {
        for (const { _id } of await ctx.db.query("readMarks").collect())
          await ctx.db.delete("readMarks", _id);
      });
      const count = async () => (await s.ben.inbox())[0].unread;
      expect(await count()).toBe(3002);
      return { ...s, read, oldest, middle, count };
    }

    test("deleting one message changes the count by one at most", async () => {
      const { ana, ben, read, oldest, count, settle } = await oldChat();
      const newest = await ana.say("newest");
      expect(await count()).toBe(3003);
      await ben.remove(newest);
      expect(await count()).toBe(3002);
      await settle();
      expect(await count()).toBe(3002);
      await ben.remove(read);
      expect(await count()).toBe(3002);
      await ana.remove(oldest, "everyone");
      expect(await count()).toBe(3001);
    }, 30_000);

    test("messages that come and go before that's worked out count right", async () => {
      const { ana, ben, read, oldest, middle, count, settle } = await oldChat();
      // All before the search for the position gets to them.
      await ben.remove(read);
      await ana.remove(oldest, "everyone");
      await ben.remove(middle);
      await ana.remove(middle, "everyone");
      await ana.say("new");
      await settle();
      expect(await count()).toBe(3001);
      await ben.read(await ana.say("last"));
      await settle();
      expect(await ben.unread()).toBe(0);
    }, 30_000);

    test("reading up to a message leaves exactly the newer ones", async () => {
      const { ana, ben, read, oldest, middle, count, settle } = await oldChat();
      await ben.read(read);
      await settle();
      expect(await count()).toBe(3002);
      await ben.read(middle);
      await ana.remove(oldest, "everyone");
      await settle();
      expect(await count()).toBe(2000);
    }, 30_000);

    test("reading up to one before the search gets there does too", async () => {
      const { ana, ben, oldest, middle, count, settle } = await oldChat();
      await ben.read(middle);
      await ana.remove(oldest, "everyone");
      await ana.say("new");
      await settle();
      expect(await count()).toBe(2001);
    }, 30_000);

    test("reading everything clears it", async () => {
      const { ana, ben, count, settle } = await oldChat();
      await ben.read(await ana.say("last"));
      await settle();
      expect(await count()).toBe(0);
      await ana.say("new");
      expect(await count()).toBe(1);
    }, 30_000);
  });

  test("the chat stays in its place in the inbox while its preview is looked for", async () => {
    const { t, ana, ben, seed, settle, join } = await longChat();
    const cat = await join("cat");
    await cat.follow(ana.id);
    await ana.follow(cat.id);
    await ben.say("oldest");
    await cat.send(ana.id, "from cat");
    await seed("ben", 1200, { hiddenFor: "ana" });
    const last = await ben.say("last");
    await ana.remove(last);
    const names = async (unreadOnly = false) =>
      (await ana.as.query(api.messages.inbox, { unreadOnly, ...page() })).page.map(
        ({ person }) => person.username,
      );
    expect(await names()).toEqual(["ben", "cat"]);
    expect(await names(true)).toEqual(["ben", "cat"]);
    const [row] = await ana.inbox();
    // Nothing of the deleted message.
    expect(row).toMatchObject({ text: "", photo: false, outgoing: false, unread: 1 });
    // Deleting it for both meanwhile doesn't lose the chat either.
    await ben.remove(last, "everyone");
    expect(await names()).toEqual(["ben", "cat"]);
    await settle();
    expect((await ana.inbox()).map(({ text }) => text)).toEqual(["from cat", "oldest"]);
    expect(await t.run((ctx) => ctx.db.query("previewSearches").collect())).toEqual([]);
  }, 30_000);

  test("a chat that turns out to be empty leaves the inbox", async () => {
    const { t, ana, ben, seed, settle } = await longChat();
    await ana.remove(await ben.say("oldest"));
    await seed("ben", 1200, { hiddenFor: "ana" });
    await ana.remove(await ben.say("last"));
    await settle();
    expect(await ana.inbox()).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("previewSearches").collect())).toEqual([]);
  }, 30_000);

  test("the preview is found behind thousands of long deleted messages", async () => {
    const { ana, ben, seed, settle } = await longChat();
    await ben.say("oldest");
    await seed("ben", 3000, { text: "語".repeat(2000), hiddenFor: "ana" });
    const last = await ben.say("last");
    await ana.remove(last);
    await settle();
    expect(await ana.inbox()).toMatchObject([{ text: "oldest", unread: 1 }]);
    expect(await ben.inbox()).toMatchObject([{ text: "last" }]);
  }, 30_000);

  test("a message that arrives during that search stays the preview", async () => {
    const { ana, ben, seed, settle } = await longChat();
    await ben.say("oldest");
    await seed("ben", 1200, { hiddenFor: "ana" });
    await ana.remove(await ben.say("last"));
    await ben.say("new");
    await settle();
    expect(await ana.inbox()).toMatchObject([{ text: "new" }]);
  }, 30_000);
});

test("chats with nothing left don't take up places in the inbox", async () => {
  const { t, seedProfiles, seedFollows, join } = backend();
  const ana = await join("ana");
  const others = await seedProfiles(12);
  await seedFollows(
    others.flatMap((id): [typeof id, typeof id][] => [
      [ana.id, id],
      [id, ana.id],
    ]),
  );
  const sent = [];
  for (const [i, id] of others.entries()) sent.push(await ana.send(id, String(i)));
  for (const id of sent.slice(3, 11))
    await ana.as.mutation(api.messages.remove, { id, scope: id === sent[5] ? "everyone" : "me" });
  const inbox = (size: number) =>
    all((opts) => ana.as.query(api.messages.inbox, opts), size);
  const { rows, pages } = await inbox(2);
  expect(rows.map(({ text }) => text)).toEqual(["11", "2", "1", "0"]);
  // Full pages, so the list never stops at one with nothing on it.
  expect(pages).toBeLessThanOrEqual(3);
  await ana.send(others[5], "again");
  expect((await inbox(20)).rows[0]).toMatchObject({ text: "again" });
  expect(await t.run((ctx) => ctx.db.query("conversations").collect())).toHaveLength(12);
});

test("the largest inbox page stays within Convex's limits", async () => {
  const { t, join, seedProfiles } = backend({ transactionLimits: true });
  const ana = await join("ana");
  for (let i = 0; i < 4; i++) {
    const others = await seedProfiles(125, `p${i}_`);
    await t.run(async (ctx) => {
      for (const otherId of others) {
        const conversationId = await ctx.db.insert("conversations", {});
        const lastMessageId = await ctx.db.insert("messages", {
          conversationId,
          senderId: otherId,
          text: "hi",
          clientId: "",
        });
        const pair = [ana.id, otherId];
        for (const profileId of pair)
          await ctx.db.insert("conversationMembers", {
            conversationId,
            profileId,
            otherId: pair.find((id) => id !== profileId)!,
            lastMessageId,
            lastMessageAt: Date.now(),
            unread: 0,
          });
        await ctx.db.insert("follows", { followerId: ana.id, followingId: otherId });
        await ctx.db.insert("follows", { followerId: otherId, followingId: ana.id });
      }
    });
  }
  const { page: rows } = await ana.as.query(api.messages.inbox, page(500));
  expect(rows).toHaveLength(500);
}, 30_000);

describe("the client ID of a deleted message", () => {
  test("can't be reused for something else, which would be lost", async () => {
    const s = await setup();
    const cat = await s.join("cat");
    await cat.follow(s.ana.id);
    await s.ana.follow(cat.id);
    const id = await s.ana.say("hello", { clientId: "same" });
    await s.ana.remove(id, "everyone");
    const differently = "already sent differently";
    await expect(s.ana.say("other", { clientId: "same" })).rejects.toThrow(differently);
    await expect(s.ana.send(cat.id, "hello", { clientId: "same" })).rejects.toThrow(differently);
    const mediaId = await s.ana.upload("message", s.ben.id);
    await expect(s.ana.say("hello", { clientId: "same", mediaId })).rejects.toThrow(differently);
    // The photo is still there to send properly.
    expect(await s.ana.say(" hello ", { clientId: "same" })).toBe(id);
    await s.ana.say("other", { clientId: "new", mediaId });
    expect(await s.ben.texts()).toEqual(["other"]);
    // It's only the sender's own.
    await s.ben.say("mine", { clientId: "same" });
    expect(JSON.stringify(await s.rows("deletedMessages"))).not.toContain("hello");
  });

  test("still works for a photo sent again, whose upload is gone", async () => {
    const s = await setup();
    const { id, mediaId } = await s.ana.photo("look", "same");
    await s.ana.remove(id, "everyone");
    // Even if a new photo couldn't be uploaded or sent any more.
    await s.ben.follow(s.ana.id, false);
    await s.settle();
    expect(await s.ana.say("look", { clientId: "same", mediaId })).toBe(id);
    await expect(s.ana.say("look", { clientId: "same" })).rejects.toThrow("differently");
    expect(await s.ben.texts()).toEqual([]);
    expect(await s.rows("media")).toEqual([]);
    expect([...s.files]).toEqual([]);
  });

  test.each(["with", "without"])(
    "doesn't swallow another photo with the same caption, %s a digest",
    async (digest) => {
      const s = await setup();
      const { id } = await s.ana.photo("look", "same");
      await s.ana.remove(id, "everyone");
      if (digest === "without")
        await s.t.run(async (ctx) => {
          const row = (await ctx.db.query("deletedMessages").first())!;
          await ctx.db.patch("deletedMessages", row._id, { digest: undefined });
        });
      const other = await s.ana.upload("message", s.ben.id);
      await expect(
        s.ana.say("look", { clientId: "same", mediaId: other }),
      ).rejects.toThrow("already sent differently");
      await s.ana.say("look", { clientId: "new", mediaId: other });
      await s.settle();
      expect(await s.ben.texts()).toEqual(["look"]);
      expect([...s.files]).toEqual([`codexgram/chat/${other}`]);
    },
  );
});
