import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { backend, page } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Member = Awaited<ReturnType<ReturnType<typeof backend>["join"]>>;
const day = 24 * 60 * 60 * 1000;
const gone = "This story is no longer available.";

/**
 * Ana and Ben follow each other. Cat follows Ana, who doesn't follow back, and
 * is friends with Ben.
 */
async function setup() {
  const s = backend();
  const [ana, ben] = await s.friends("ana", "ben");
  const cat = await s.join("cat");
  await cat.follow(ana.id);
  await cat.follow(ben.id);
  await ben.follow(cat.id);
  const open = (by: Member, author: Member) =>
    by.as.query(api.stories.byAuthor, { authorId: author.id });
  let count = 0;
  const publish = async (by: Member, video = false) => {
    const mediaId = await (video ? by.uploadVideo() : by.upload());
    vi.advanceTimersByTime(5);
    await by.as.mutation(api.stories.publish, {
      mediaId,
      clientId: `story${count++}`,
    });
    return (await open(by, by))!.stories.at(-1)!;
  };
  const reply = (
    by: Member,
    to: Member,
    storyId: Id<"stories">,
    text = "Nice!",
    clientId = `r${count++}`,
  ) => {
    vi.advanceTimersByTime(5);
    return by.as.mutation(api.messages.send, {
      to: to.id,
      text,
      mediaIds: [],
      storyId,
      clientId,
    });
  };
  const chat = async (by: Member, other: Member) =>
    (await by.as.query(api.messages.list, { profileId: other.id, ...page() }))
      .page;
  const inbox = async (by: Member) =>
    (await by.as.query(api.messages.inbox, page())).page;
  const stored = () =>
    s.t.run(
      async (ctx) => (await ctx.db.query("storyReplies").collect()).length,
    );
  const unread = (by: Member) => by.as.query(api.messages.unreadTotal, {});
  return {
    ...s,
    ana,
    ben,
    cat,
    open,
    publish,
    reply,
    chat,
    inbox,
    stored,
    unread,
  };
}

describe("a reply to a story", () => {
  test.each([false, true])(
    "arrives as a message with a reference to it (video: %s)",
    async (isVideo) => {
      const { ana, ben, t, publish, reply, chat, inbox, unread, files, calls } =
        await setup();
      const { id: storyId, photo, expiresAt } = await publish(ana, isVideo);
      const media = () =>
        t.run(async (ctx) => (await ctx.db.query("media").collect()).length);
      const before = [await media(), files.size, calls.length];
      const id = await reply(ben, ana, storyId, "  Where is this?  ");
      const story = { id: storyId, photo, isVideo, expiresAt };
      const row = { id, text: "Where is this?", photos: [], story };
      expect(await chat(ana, ben)).toMatchObject([{ ...row, outgoing: false }]);
      expect(await chat(ben, ana)).toMatchObject([{ ...row, outgoing: true }]);
      // Nothing of the story was copied.
      expect([await media(), files.size, calls.length]).toEqual(before);
      expect(await inbox(ana)).toMatchObject([
        { text: "Where is this?", photo: false, unread: 1 },
      ]);
      expect(await unread(ana)).toBe(1);
      expect(await unread(ben)).toBe(0);
      await ana.as.mutation(api.messages.markRead, {
        profileId: ben.id,
        through: id,
      });
      expect(await unread(ana)).toBe(0);
    },
  );

  test("is only offered, and only accepted, while both follow each other", async () => {
    const { t, ana, ben, cat, open, publish, reply, stored } = await setup();
    const { id } = await publish(ana);
    const refused = "once you both follow each other";
    expect((await open(ben, ana))!.canReply).toBe(true);
    // Cat can see it, but not write to Ana.
    expect((await open(cat, ana))!.canReply).toBe(false);
    await expect(reply(cat, ana, id)).rejects.toThrow(refused);
    expect(await open(ana, ana)).not.toHaveProperty("canReply");
    await expect(reply(ana, ana, id)).rejects.toThrow(refused);
    await expect(
      t.mutation(api.messages.send, {
        to: ana.id,
        text: "hi",
        storyId: id,
        clientId: "x",
      }),
    ).rejects.toThrow("Sign in");
    await ana.follow(ben.id, false);
    expect((await open(ben, ana))!.canReply).toBe(false);
    await expect(reply(ben, ana, id)).rejects.toThrow(refused);
    await ana.follow(ben.id);
    await ben.follow(ana.id, false);
    await expect(reply(ben, ana, id)).rejects.toThrow(refused);
    expect(await stored()).toBe(0);
  });

  test("only goes to whose story it is", async () => {
    const { ana, ben, cat, publish, reply, stored } = await setup();
    const { id } = await publish(ana);
    // Cat must not learn of Ana's story from Ben, nor Ben's own count as Ana's.
    await expect(reply(ben, cat, id)).rejects.toThrow(gone);
    const own = await publish(ben);
    await expect(reply(ben, ana, own.id)).rejects.toThrow(gone);
    expect(await stored()).toBe(0);
  });

  test("nobody else can see it, also someone who sees the story", async () => {
    const { t, ana, ben, cat, publish, reply, chat, inbox, unread } =
      await setup();
    const { id: storyId } = await publish(ana);
    const id = await reply(ben, ana, storyId, "between us");
    for (const other of [ana, ben]) expect(await chat(cat, other)).toEqual([]);
    expect(await inbox(cat)).toEqual([]);
    expect(await unread(cat)).toBe(0);
    expect(
      (await t.query(api.messages.list, { profileId: ana.id, ...page() })).page,
    ).toEqual([]);
    await expect(
      cat.as.mutation(api.messages.react, { id, emoji: "👍" }),
    ).rejects.toThrow("no longer available");
    await expect(
      cat.as.mutation(api.messages.remove, { id, scope: "me" }),
    ).rejects.toThrow("can’t be deleted");
  });

  test("needs a text of the usual length, and nothing else", async () => {
    const { ana, ben, publish, reply, stored } = await setup();
    const { id: storyId } = await publish(ana);
    await expect(reply(ben, ana, storyId, "  ")).rejects.toThrow("Write a");
    await expect(reply(ben, ana, storyId, "a".repeat(2001))).rejects.toThrow(
      "2,000",
    );
    const send = (extra: object) =>
      ben.as.mutation(api.messages.send, {
        to: ana.id,
        text: "",
        storyId,
        clientId: "x",
        ...extra,
      });
    const only = "only reply to a story with text";
    const mediaIds = [await ben.upload("message", ana.id)];
    await expect(send({ text: "hi", mediaIds })).rejects.toThrow(only);
    await expect(send({ postId: await ana.post() })).rejects.toThrow(only);
    expect(await stored()).toBe(0);
  });
});

describe("once the story isn't there any more", () => {
  test("its time being up leaves the text and nothing of the story", async () => {
    const { t, ana, ben, files, publish, reply, chat } = await setup();
    const { id, photo } = await publish(ana);
    await reply(ben, ana, id);
    const load = async (by: Member) => (await by.as.fetch(photo)).status;
    expect([await load(ana), await load(ben)]).toEqual([200, 200]);
    // Also in the moment before its row is removed.
    vi.setSystemTime(Date.now() + day);
    const look = async () => {
      for (const [by, other] of [
        [ana, ben],
        [ben, ana],
      ] as const) {
        const rows = await chat(by, other);
        expect(rows).toMatchObject([{ text: "Nice!", story: null }]);
        expect(JSON.stringify(rows)).not.toMatch(/story-photos|expiresAt/);
        expect(await load(by)).toBe(404);
      }
    };
    await look();
    await expect(reply(ben, ana, id)).rejects.toThrow(gone);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await look();
    expect(files.size).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("media").collect())).toEqual([]);
  });

  test("so does deleting it", async () => {
    const { ana, ben, publish, reply, chat } = await setup();
    const { id, photo } = await publish(ana, true);
    await reply(ben, ana, id);
    await ana.as.mutation(api.stories.remove, { id });
    for (const [by, other] of [
      [ana, ben],
      [ben, ana],
    ] as const) {
      expect(await chat(by, other)).toMatchObject([
        { text: "Nice!", story: null },
      ]);
      expect((await by.as.fetch(photo)).status).toBe(404);
    }
    await expect(reply(ben, ana, id)).rejects.toThrow(gone);
  });

  test("who unfollows loses sight of it, while its owner doesn't", async () => {
    const { ana, ben, publish, reply, chat } = await setup();
    const { id } = await publish(ana);
    await reply(ben, ana, id);
    await ben.follow(ana.id, false);
    expect(await chat(ben, ana)).toMatchObject([
      { text: "Nice!", story: null },
    ]);
    expect(await chat(ana, ben)).toMatchObject([{ story: { id } }]);
    await ben.follow(ana.id);
    expect(await chat(ben, ana)).toMatchObject([{ story: { id } }]);
  });
});

describe("sending it again", () => {
  test("arrives once, also after the story or the follow is gone", async () => {
    const { ana, ben, publish, reply, chat, unread } = await setup();
    const { id: storyId } = await publish(ana);
    const again = () => reply(ben, ana, storyId, "Nice!", "same");
    const [id, second] = await Promise.all([again(), again()]);
    expect(second).toBe(id);
    await ana.as.mutation(api.stories.remove, { id: storyId });
    expect(await again()).toBe(id);
    await ana.follow(ben.id, false);
    expect(await again()).toBe(id);
    expect(await chat(ana, ben)).toHaveLength(1);
    expect(await unread(ana)).toBe(1);
  });

  test("the same client ID can't stand for another story, or a plain text", async () => {
    const { ana, ben, publish, reply } = await setup();
    const [one, two] = [await publish(ana), await publish(ana)];
    const different = "already sent differently";
    await reply(ben, ana, one.id, "Nice!", "same");
    await expect(reply(ben, ana, two.id, "Nice!", "same")).rejects.toThrow(
      different,
    );
    await expect(
      ben.send(ana.id, "Nice!", { clientId: "same" }),
    ).rejects.toThrow(different);
    await ben.send(ana.id, "Nice!", { clientId: "text" });
    await expect(reply(ben, ana, one.id, "Nice!", "text")).rejects.toThrow(
      different,
    );
  });
});

describe("like any message", () => {
  test("deleting it leaves the story, and a retry can't bring it back", async () => {
    const { ana, ben, open, publish, reply, chat, inbox, stored, unread } =
      await setup();
    const { id: storyId } = await publish(ana);
    await ben.send(ana.id, "before");
    const id = await reply(ben, ana, storyId, "Nice!", "same");
    await ana.as.mutation(api.messages.remove, { id, scope: "me" });
    expect(await chat(ana, ben)).toHaveLength(1);
    expect(await inbox(ana)).toMatchObject([{ text: "before", unread: 1 }]);
    expect(await chat(ben, ana)).toMatchObject([
      { story: { id: storyId } },
      {},
    ]);
    await ben.as.mutation(api.messages.remove, { id, scope: "everyone" });
    expect(await stored()).toBe(0);
    expect(await unread(ana)).toBe(1);
    expect(await reply(ben, ana, storyId, "Nice!", "same")).toBe(id);
    await expect(
      ben.send(ana.id, "Nice!", { clientId: "same" }),
    ).rejects.toThrow("already sent differently");
    expect(await chat(ben, ana)).toHaveLength(1);
    expect((await open(ben, ana))!.stories).toHaveLength(1);
  });

  test("both can react, also after the story is gone", async () => {
    const { ana, ben, publish, reply, chat } = await setup();
    const { id: storyId } = await publish(ana);
    const id = await reply(ben, ana, storyId);
    await ana.as.mutation(api.messages.react, { id, emoji: "❤️" });
    await ana.as.mutation(api.stories.remove, { id: storyId });
    await ben.as.mutation(api.messages.react, { id, emoji: "😂" });
    expect(await chat(ben, ana)).toMatchObject([
      { story: null, reactions: { mine: "😂", theirs: "❤️" } },
    ]);
  });

  test("its phone is notified once, and not of what it says", async () => {
    const { t, ana, ben, publish, reply } = await setup();
    const { id: storyId } = await publish(ana);
    const sent: object[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      if (Array.isArray(body)) sent.push(...body);
      return Response.json({ data: [{ status: "ok", id: "t1" }] });
    });
    await ana.as.mutation(api.push.register, {
      token: `ExponentPushToken[${"a".repeat(22)}]`,
      secret: "s".repeat(40),
      generation: 1,
      retired: [],
    });
    for (let i = 0; i < 2; i++) await reply(ben, ana, storyId, "psst", "same");
    vi.advanceTimersByTime(2000);
    await t.finishInProgressScheduledFunctions();
    expect(sent).toMatchObject([
      { title: "ben", body: "New message", data: { chat: ben.id } },
    ]);
    expect(JSON.stringify(sent)).not.toMatch(/psst|story/i);
  });

  test("a plain text says nothing of a story, as older apps send it", async () => {
    const { ana, ben, chat } = await setup();
    await ben.send(ana.id, "hello");
    const [row] = await chat(ana, ben);
    expect(row.story).toBe(undefined);
    expect(row.text).toBe("hello");
  });
});
