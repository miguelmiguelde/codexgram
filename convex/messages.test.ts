/// <reference types="vite/client" />
import presence from "@convex-dev/presence/test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  presence.register(t);
  let sent = 0;
  async function join(name: string) {
    const as = t.withIdentity({
      subject: name,
      tokenIdentifier: `test|${name}`,
    });
    await as.mutation(api.profiles.ensure, { username: name });
    const { id } = (await as.query(api.profiles.me))!;
    return {
      as,
      id,
      follow: (profileId: Id<"profiles">, following = true) =>
        as.mutation(api.follows.set, { profileId, following }),
      send(to: Id<"profiles">, text: string, clientId = `c${sent++}`) {
        vi.advanceTimersByTime(5);
        return as.mutation(api.messages.send, { to, text, clientId });
      },
      inbox: () => as.query(api.messages.inbox),
      thread: (profileId: string) =>
        as.query(api.messages.thread, { profileId }),
      list: (profileId: string, numItems = 20, cursor: string | null = null) =>
        as.query(api.messages.list, {
          profileId,
          paginationOpts: { numItems, cursor },
        }),
      read: (profileId: Id<"profiles">) =>
        as.mutation(api.messages.markRead, { profileId }),
    };
  }
  const [ana, ben, cat] = [
    await join("ana"),
    await join("ben"),
    await join("cat"),
  ];
  await ana.follow(ben.id);
  await ben.follow(ana.id);
  return { t, ana, ben, cat };
}

const texts = (result: { page: { text: string }[] }) =>
  result.page.map((row) => row.text);

test("two members share one live conversation", async () => {
  const { t, ana, ben } = await setup();
  await Promise.all([ana.send(ben.id, " hi "), ben.send(ana.id, "hey")]);
  await ana.send(ben.id, "how are you?");
  expect(await t.run((ctx) => ctx.db.query("conversations").take(5))).toHaveLength(1);
  expect(texts(await ana.list(ben.id))).toEqual(texts(await ben.list(ana.id)));
  expect(texts(await ana.list(ben.id))[0]).toBe("how are you?");
  const [mine, theirs] = [await ana.list(ben.id), await ben.list(ana.id)];
  expect(mine.page[0]).toMatchObject({ outgoing: true, clientId: "c2" });
  expect(theirs.page[0].outgoing).toBe(false);
  expect(theirs.page[0].clientId).toBeUndefined();
});

test("a retried send is delivered once, even after an unfollow", async () => {
  const { ana, ben } = await setup();
  const first = await ana.send(ben.id, "hi", "same");
  await ben.follow(ana.id, false);
  expect(await ana.send(ben.id, "hi", "same")).toBe(first);
  expect((await ana.list(ben.id)).page).toHaveLength(1);
  expect((await ben.inbox())[0].unread).toBe(1);
});

test("only mutual followers can send, and history stays readable", async () => {
  const { ana, ben, cat } = await setup();
  await expect(ana.send(cat.id, "hi")).rejects.toThrow("both follow");
  await cat.follow(ana.id);
  await expect(cat.send(ana.id, "hi")).rejects.toThrow("both follow");
  await expect(ana.send(ana.id, "me")).rejects.toThrow("both follow");
  expect(await ana.inbox()).toEqual([]);

  await ana.send(ben.id, "hi");
  await ben.follow(ana.id, false);
  for (const [me, other] of [[ana, ben], [ben, ana]]) {
    await expect(me.send(other.id, "again")).rejects.toThrow("both follow");
    expect((await me.thread(other.id))?.canSend).toBe(false);
    expect(texts(await me.list(other.id))).toEqual(["hi"]);
  }
  await ben.follow(ana.id);
  await ben.send(ana.id, "back");
  expect(texts(await ana.list(ben.id))).toEqual(["back", "hi"]);
});

test("unread counts are private and clear when read", async () => {
  const { ana, ben } = await setup();
  await ana.send(ben.id, "one");
  await ana.send(ben.id, "two");
  expect(await ben.inbox()).toMatchObject([
    { text: "two", outgoing: false, unread: 2, person: { username: "ana" } },
  ]);
  expect(await ana.inbox()).toMatchObject([{ outgoing: true, unread: 0 }]);
  expect((await ben.thread(ana.id))?.unread).toBe(2);
  const before = await ana.thread(ben.id);
  await ben.read(ana.id);
  expect((await ben.inbox())[0].unread).toBe(0);
  expect(await ana.thread(ben.id)).toEqual(before);
});

test("online status is only for mutual followers, and can't be faked", async () => {
  const { ana, ben, cat } = await setup();
  await ana.send(ben.id, "hi");
  const online = async () => (await ana.inbox())[0].online;
  const beat = (who: typeof ana, userId: string) =>
    who.as.mutation(api.presence.heartbeat, {
      roomId: userId,
      userId,
      sessionId: "phone",
      interval: 30000,
    });
  expect(await online()).toBe(false);
  await beat(cat, ben.id);
  expect(await online()).toBe(false);
  const { sessionToken } = await beat(ben, ben.id);
  expect(await online()).toBe(true);
  await ben.follow(ana.id, false);
  expect(await online()).toBe(false);
  await ben.follow(ana.id);
  await ben.as.mutation(api.presence.disconnect, { sessionToken });
  expect(await online()).toBe(false);
});

test("contacts are the people who follow back", async () => {
  const { ana, ben, cat } = await setup();
  await ana.follow(cat.id);
  const contacts = await ana.as.query(api.messages.contacts);
  expect(contacts.map((person) => person.id)).toEqual([ben.id]);
});

test("nobody else can reach a conversation", async () => {
  const { t, ana, ben, cat } = await setup();
  await ana.send(ben.id, "secret");
  for (const other of [ana, ben]) {
    expect((await cat.list(other.id)).page).toEqual([]);
    expect((await cat.thread(other.id))?.unread).toBe(0);
  }
  expect(await cat.inbox()).toEqual([]);
  expect(await t.query(api.messages.inbox)).toEqual([]);
  expect(await t.query(api.messages.thread, { profileId: ana.id })).toBeNull();
  await expect(
    t.mutation(api.messages.send, { to: ana.id, text: "x", clientId: "x" }),
  ).rejects.toThrow("Sign in");
  expect(await ana.thread("nonsense")).toBeNull();
  expect(await ana.thread(ana.id)).toBeNull();
  expect((await ana.list("nonsense")).page).toEqual([]);
});

test("messages are validated, paginated and rate limited", async () => {
  const { ana, ben } = await setup();
  await expect(ana.send(ben.id, "  ")).rejects.toThrow("Write a message");
  await expect(ana.send(ben.id, "x".repeat(2001))).rejects.toThrow("2,000");
  for (let i = 0; i < 5; i++) await ana.send(ben.id, String(i));
  const first = await ben.list(ana.id, 3);
  const second = await ben.list(ana.id, 3, first.continueCursor);
  expect([...texts(first), ...texts(second)]).toEqual(["4", "3", "2", "1", "0"]);
  await expect(
    (async () => {
      for (let i = 0; i < 70; i++) await ana.send(ben.id, "spam");
    })(),
  ).rejects.toThrow("too often");
});

test("the profile offers messaging only between mutual followers", async () => {
  const { ana, ben, cat } = await setup();
  const canMessage = async (id: string) =>
    (await ana.as.query(api.profiles.get, { id }))?.canMessage;
  expect(await canMessage(ben.id)).toBe(true);
  expect(await canMessage(cat.id)).toBe(false);
  expect(await canMessage(ana.id)).toBe(false);
});
