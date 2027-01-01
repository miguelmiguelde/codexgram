import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { backend, page } from "./backend";

type Push = { to: string; title: string; body: string; tag: string; data: object };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const tokenOf = (name: string) => `ExponentPushToken[${name.padEnd(22, "x")}]`;
const secretOf = (name: string) => `secret-of-${name}`.padEnd(36, "0");
/** What a phone sends to register. */
const phone = (name: string, more: object = {}) => ({
  token: tokenOf(name),
  secret: secretOf(name),
  generation: 1,
  retired: [] as string[],
  ...more,
});
const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;

/** A stand-in for Expo. Each answer can be replaced for one request. */
function setUp() {
  const server = backend();
  const { t } = server;
  const sent: Push[][] = [];
  const headers: Headers[] = [];
  const asked: string[][] = [];
  const answers: ((pushes: Push[]) => Response | Promise<Response>)[] = [];
  const receiptAnswers: (() => Response)[] = [];
  const receipts: Record<string, object> = {};
  let receiptsFail = 0;
  const others = globalThis.fetch;
  let count = 0;
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    if (!input.startsWith("https://exp.host/")) return others(input, init);
    const body = JSON.parse(init.body as string);
    headers.push(new Headers(init.headers));
    if (input.endsWith("/getReceipts")) {
      asked.push(body.ids);
      const answer = receiptAnswers.shift();
      if (answer) return answer();
      if (receiptsFail-- > 0) return new Response("", { status: 503 });
      return Response.json({
        data: Object.fromEntries(
          body.ids.flatMap((id: string) =>
            receipts[id] ? [[id, receipts[id]]] : [],
          ),
        ),
      });
    }
    sent.push(body);
    const answer = answers.shift();
    if (answer) return answer(body);
    return Response.json({
      data: body.map(() => ({ status: "ok", id: `t${++count}` })),
    });
  });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  /** Lets time pass, and everything that's planned until then happen. */
  async function pass(ms: number) {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
  }
  const devices = () => t.run((ctx) => ctx.db.query("pushDevices").collect());
  const addDevice = (
    { as }: { as: Awaited<ReturnType<typeof server.join>>["as"] },
    name: string,
  ) =>
    as.mutation(api.push.register, phone(name));
  return {
    ...server,
    sent,
    headers,
    asked,
    answers,
    receipts,
    receiptAnswers,
    failReceipts: (times: number) => void (receiptsFail = times),
    logged,
    pass,
    devices,
    addDevice,
    to: () => sent.flat().map((push) => push.to),
  };
}

const failed = (error: string) => () =>
  Response.json({
    data: [{ status: "error", message: "private", details: { error } }],
  });

describe("who is notified", () => {
  test("every phone of the recipient, once, without what was written", async () => {
    const { friends, addDevice, pass, sent, join } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    const eve = await join("eve");
    await addDevice(ana, "ana");
    await addDevice(ben, "ben1");
    await addDevice(ben, "ben2");
    await addDevice(eve, "eve");
    await ana.send(ben.id, "the secret plan");
    // Not before the message is saved, and not at the same moment either.
    expect(sent).toEqual([]);
    await pass(2 * second);
    expect(sent).toHaveLength(1);
    expect(sent[0].map(({ to }) => to).sort()).toEqual([
      tokenOf("ben1"),
      tokenOf("ben2"),
    ]);
    expect(sent[0][0]).toMatchObject({
      title: "ana",
      body: "New message",
      channelId: "messages",
      tag: `chat-${ana.id}`,
      data: { chat: ana.id, to: ben.id },
    });
    expect(JSON.stringify(sent)).not.toContain("secret plan");
    await pass(hour);
    expect(sent).toHaveLength(1);
  });

  test("sending the same message again doesn't notify again", async () => {
    const { friends, addDevice, pass, sent } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    await addDevice(ben, "ben");
    await ana.send(ben.id, "hi", { clientId: "same" });
    await ana.send(ben.id, "hi", { clientId: "same" });
    await pass(2 * second);
    await ana.send(ben.id, "hi", { clientId: "same" });
    await pass(2 * second);
    expect(sent).toHaveLength(1);
  });

  test("a message that's refused notifies nobody", async () => {
    const { join, addDevice, pass, sent } = setUp();
    const [ana, ben] = [await join("ana"), await join("ben")];
    await addDevice(ben, "ben");
    await expect(ana.send(ben.id, "hi")).rejects.toThrow("follow each other");
    await pass(minute);
    expect(sent).toEqual([]);
  });

  test("nothing is planned for a member without phones", async () => {
    const { t, friends } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    await ana.send(ben.id, "hi");
    const planned = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(planned.filter(({ name }) => name.includes("push"))).toEqual([]);
  });

  test("not once it was read, as with the chat open", async () => {
    const { friends, addDevice, pass, sent } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    await addDevice(ben, "ben");
    const through = await ana.send(ben.id, "hi");
    await ben.as.mutation(api.messages.markRead, {
      profileId: ana.id,
      through,
    });
    await pass(minute);
    expect(sent).toEqual([]);
  });

  test("only for the unread one of two", async () => {
    const { friends, addDevice, pass, sent } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    await addDevice(ben, "ben");
    const through = await ana.send(ben.id, "one");
    await ana.send(ben.id, "two");
    await ben.as.mutation(api.messages.markRead, {
      profileId: ana.id,
      through,
    });
    await pass(2 * second);
    expect(sent).toHaveLength(1);
  });

  test.each(["everyone", "me"] as const)(
    "not if it was deleted for %s",
    async (scope) => {
      const { friends, addDevice, pass, sent } = setUp();
      const [ana, ben] = await friends("ana", "ben");
      await addDevice(ben, "ben");
      const id = await ana.send(ben.id, "oops");
      // Another keeps the chat unread.
      await ana.send(ben.id, "still here");
      await (scope === "me" ? ben : ana).as.mutation(api.messages.remove, {
        id,
        scope,
      });
      await pass(2 * second);
      expect(sent).toHaveLength(1);
    },
  );
});

describe("phones", () => {
  test("one belongs to whoever signed in on it last", async () => {
    const { friends, pass, to, devices } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    const token = tokenOf("shared");
    await ben.as.mutation(api.push.register, phone("b", { token }));
    await ana.as.mutation(api.push.register, phone("a", { token }));
    await ana.send(ben.id, "for Ben only");
    await pass(2 * second);
    expect(to()).toEqual([]);
    expect(await devices()).toMatchObject([{ profileId: ana.id }]);
  });

  test("one that registers again keeps its place, with its newest token", async () => {
    const { join, devices } = setUp();
    const { as } = await join("ana");
    await as.mutation(api.push.register, phone("ana"));
    const [first] = await devices();
    vi.advanceTimersByTime(hour);
    const token = tokenOf("two");
    await as.mutation(api.push.register, phone("ana", { token, generation: 2 }));
    expect(await devices()).toMatchObject([
      { _id: first._id, token, generation: 2, seenAt: first.seenAt + hour },
    ]);
  });

  describe("a registration that arrives late", () => {
    test("can't undo a later one", async () => {
      const { join, devices } = setUp();
      const { as } = await join("ana");
      const token = tokenOf("two");
      await as.mutation(
        api.push.register,
        phone("ana", { token, generation: 2 }),
      );
      expect(await as.mutation(api.push.register, phone("ana"))).toBe(false);
      expect(await devices()).toMatchObject([{ token, generation: 2 }]);
    });

    test.each([
      ["was registered", true],
      ["the server never heard of", false],
    ])("can't undo a sign-out of a phone that %s", async (_, isKnown) => {
      const { t, join, addDevice, devices } = setUp();
      const ana = await join("ana");
      if (isKnown) await addDevice(ana, "ana");
      await t.mutation(api.push.forget, { secret: secretOf("ana") });
      const late = phone("ana", { generation: 2 });
      expect(await ana.as.mutation(api.push.register, late)).toBe(false);
      expect(await devices()).toEqual([]);
      // Still signed in after all, so it makes a new secret.
      const next = phone("ana", { secret: secretOf("ana-again") });
      expect(await ana.as.mutation(api.push.register, next)).toBe(true);
      expect(await devices()).toHaveLength(1);
    });

    test.each([
      ["was registered", true],
      ["only the phone told of", false],
    ])("can't take the phone back from the next member, if it %s", async (_, isKnown) => {
      const { friends, devices, pass, to } = setUp();
      const [ana, ben] = await friends("ana", "ben");
      const token = tokenOf("shared");
      if (isKnown) await ana.as.mutation(api.push.register, phone("a", { token }));
      const retired = isKnown ? [] : [secretOf("a")];
      await ben.as.mutation(api.push.register, phone("b", { token, retired }));
      const late = phone("a", { token, generation: 2 });
      expect(await ana.as.mutation(api.push.register, late)).toBe(false);
      expect(await devices()).toMatchObject([{ profileId: ben.id }]);
      await ana.send(ben.id, "hi");
      await pass(2 * second);
      expect(to()).toEqual([token]);
    });

    test("nobody can use another member's secret", async () => {
      const { friends, addDevice, devices } = setUp();
      const [ana, ben] = await friends("ana", "ben");
      await addDevice(ana, "ana");
      const taken = phone("ana", { generation: 9 });
      expect(await ben.as.mutation(api.push.register, taken)).toBe(false);
      expect(await devices()).toMatchObject([{ profileId: ana.id }]);
    });

    test("is remembered for two months", async () => {
      const { t } = setUp();
      const secret = secretOf("ana");
      await t.mutation(api.push.forget, { secret });
      await t.mutation(api.push.forget, { secret });
      const ended = () => t.run((ctx) => ctx.db.query("endedPhones").collect());
      vi.advanceTimersByTime(59 * 24 * hour);
      await t.mutation(internal.push.forgetUnused, {});
      expect(await ended()).toHaveLength(1);
      vi.advanceTimersByTime(2 * 24 * hour);
      await t.mutation(internal.push.forgetUnused, {});
      expect(await ended()).toEqual([]);
    });

    describe("after the phone was removed", () => {
      type It = ReturnType<typeof setUp>;
      type Member = Awaited<ReturnType<It["join"]>>;
      const third = phone("phone", { generation: 3 });
      const ways: [string, (it: It, ana: Member, ben: Member) => Promise<void>][] = [
        [
          "as Google no longer knew it",
          async ({ answers, pass }, ana, ben) => {
            answers.push(failed("DeviceNotRegistered"));
            await ana.send(ben.id, "hi");
            await pass(2 * second);
          },
        ],
        [
          "by a receipt",
          async ({ receipts, pass }, ana, ben) => {
            const details = { error: "DeviceNotRegistered" };
            receipts.t1 = { status: "error", details };
            await ana.send(ben.id, "hi");
            await pass(2 * second);
            await pass(15 * minute);
          },
        ],
        [
          "as the member had ten newer ones",
          async ({ addDevice }, _, ben) => {
            for (let i = 10; i < 20; i++) {
              vi.advanceTimersByTime(second);
              await addDevice(ben, `newer${i}`);
            }
          },
        ],
        [
          "as it was unused",
          async ({ t }) => {
            vi.advanceTimersByTime(61 * 24 * hour);
            await t.mutation(internal.push.forgetUnused, {});
          },
        ],
      ];
      test.each(ways)("%s, only a later one counts", async (_, remove) => {
        const it = setUp();
        const [ana, ben] = await it.friends("ana", "ben");
        const has = async () =>
          (await it.devices()).some(({ token }) => token === third.token);
        const register = (generation: number) =>
          ben.as.mutation(api.push.register, { ...third, generation });
        await register(3);
        await remove(it, ana, ben);
        expect(await has()).toBe(false);
        for (const late of [1, 2, 3]) {
          expect(await register(late)).toBe(false);
          expect(await has()).toBe(false);
        }
        // The phone itself, which is still signed in.
        expect(await register(4)).toBe(true);
        expect(await has()).toBe(true);
        await register(3);
        expect((await it.devices()).find(({ token }) => token === third.token))
          .toMatchObject({ generation: 4 });
      });

      test("signing out still ends it for good", async () => {
        const it = setUp();
        const [ana, ben] = await it.friends("ana", "ben");
        await ben.as.mutation(api.push.register, third);
        await ways[0][1](it, ana, ben);
        await it.t.mutation(api.push.forget, { secret: third.secret });
        const later = { ...third, generation: 9 };
        expect(await ben.as.mutation(api.push.register, later)).toBe(false);
        expect(await it.devices()).toEqual([]);
      });

      test("the history survives being removed again", async () => {
        const it = setUp();
        const [ana, ben] = await it.friends("ana", "ben");
        for (const generation of [3, 5]) {
          await ben.as.mutation(api.push.register, { ...third, generation });
          await ways[0][1](it, ana, ben);
        }
        const late = { ...third, generation: 4 };
        expect(await ben.as.mutation(api.push.register, late)).toBe(false);
        const ended = await it.t.run((ctx) =>
          ctx.db.query("endedPhones").collect(),
        );
        expect(ended).toMatchObject([{ generation: 5 }]);
      });
    });
  });

  test("made-up sign-outs are limited, and real ones aren't", async () => {
    const { t, join, addDevice, devices } = setUp();
    await addDevice(await join("ana"), "ana");
    await t.mutation(api.push.forget, { secret: "no" });
    for (let i = 100; i < 400; i++)
      await t.mutation(api.push.forget, { secret: secretOf(`x${i}-`) });
    await expect(
      t.mutation(api.push.forget, { secret: secretOf("y") }),
    ).rejects.toThrow("busy");
    expect(
      await t.run((ctx) => ctx.db.query("endedPhones").collect()),
    ).toHaveLength(300);
    await t.mutation(api.push.forget, { secret: secretOf("ana") });
    expect(await devices()).toEqual([]);
  });

  test("signing out needs only the secret, and ends just that phone", async () => {
    const { t, friends, addDevice, pass, to } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    await addDevice(ben, "ben1");
    await addDevice(ben, "ben2");
    await t.mutation(api.push.forget, { secret: secretOf("nobody") });
    await t.mutation(api.push.forget, { secret: secretOf("ben1") });
    await ana.send(ben.id, "hi");
    await pass(2 * second);
    expect(to()).toEqual([tokenOf("ben2")]);
  });

  test("signing out also counts for a message that's on its way", async () => {
    const { t, friends, addDevice, pass, sent } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    await addDevice(ben, "ben");
    await ana.send(ben.id, "hi");
    await t.mutation(api.push.forget, { secret: secretOf("ben") });
    await pass(minute);
    expect(sent).toEqual([]);
  });

  test("guests and made-up tokens are refused", async () => {
    const { t, join, devices } = setUp();
    const good = phone("a");
    await expect(t.mutation(api.push.register, good)).rejects.toThrow("Sign in");
    const { as } = await join("ana");
    for (const bad of [
      { ...good, token: "https://evil.test" },
      { ...good, secret: "short" },
      { ...good, generation: 0 },
      { ...good, generation: 1.5 },
      { ...good, retired: ["short"] },
      { ...good, retired: Array(21).fill(secretOf("b")) },
    ])
      await expect(as.mutation(api.push.register, bad)).rejects.toThrow(
        "can’t get notifications",
      );
    expect(await devices()).toEqual([]);
  });

  test("a member has ten at most, and the least used goes first", async () => {
    const { join, addDevice, devices } = setUp();
    const ana = await join("ana");
    for (let i = 10; i < 21; i++) {
      await addDevice(ana, `phone${i}`);
      vi.advanceTimersByTime(second);
    }
    const tokens = (await devices()).map(({ token }) => token);
    expect(tokens).toHaveLength(10);
    expect(tokens).not.toContain(tokenOf("phone10"));
  });

  test("one that's unused for two months is left out and removed", async () => {
    const { t, friends, addDevice, pass, to, devices } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    await addDevice(ben, "old");
    vi.advanceTimersByTime(61 * 24 * hour);
    await addDevice(ben, "new");
    await ana.send(ben.id, "hi");
    await pass(2 * second);
    expect(to()).toEqual([tokenOf("new")]);
    await t.mutation(internal.push.forgetUnused, {});
    expect(await devices()).toMatchObject([{ token: tokenOf("new") }]);
  });

  test("no query shows a token or secret", async () => {
    const { friends, addDevice } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    await addDevice(ben, "ben");
    await ana.send(ben.id, "hi");
    const seen = JSON.stringify([
      await ben.as.query(api.profiles.me),
      await ana.as.query(api.profiles.get, { id: ben.id }),
      await ana.as.query(api.messages.inbox, page()),
      await ana.as.query(api.messages.thread, { profileId: ben.id }),
    ]);
    expect(seen).not.toContain("PushToken");
    expect(seen).not.toContain(secretOf("ben"));
  });
});

describe("deleted accounts", () => {
  const secret = "test secret";
  async function signed(body: string, { at = Date.now() / 1000, key = secret } = {}) {
    const bytes = (text: string) => new TextEncoder().encode(text);
    const signature = await crypto.subtle.sign(
      "HMAC",
      await crypto.subtle.importKey(
        "raw",
        bytes(key),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      ),
      bytes(`msg_1.${Math.floor(at)}.${body}`),
    );
    return {
      method: "POST",
      body,
      headers: {
        "svix-id": "msg_1",
        "svix-timestamp": String(Math.floor(at)),
        "svix-signature": `v1,AAAA v1,${btoa(String.fromCharCode(...new Uint8Array(signature)))}`,
      },
    };
  }
  /** Ana and Ben, signed in the way Clerk does it. */
  async function members() {
    const it = setUp();
    const join = async (name: string) => {
      const as = it.t.withIdentity({
        subject: name,
        tokenIdentifier: `https://test.clerk.accounts.dev|${name}`,
      });
      await as.mutation(api.profiles.create, {
        username: name,
        displayName: name,
        usePicture: false,
      });
      await it.addDevice({ as }, name);
    };
    await join("user_ana");
    await join("user_ben");
    return it;
  }
  test("the last login can't bring the phone back, or add one", async () => {
    const it = await members();
    await it.t.fetch("/clerk-webhook", await signed(gone));
    // Clerk repeats one that it got no answer to.
    await it.t.fetch("/clerk-webhook", await signed(gone));
    const login = (name: string) =>
      it.t.withIdentity({
        subject: name,
        tokenIdentifier: `https://test.clerk.accounts.dev|${name}`,
      });
    for (const again of [phone("user_ana", { generation: 2 }), phone("new")])
      await expect(
        login("user_ana").mutation(api.push.register, again),
      ).rejects.toThrow("deleted");
    expect(await it.devices()).toMatchObject([{ token: tokenOf("user_ben") }]);
    // Others aren't affected.
    const ben = phone("user_ben", { generation: 2 });
    expect(await login("user_ben").mutation(api.push.register, ben)).toBe(true);
  });

  test("nor if its profile is only made after that", async () => {
    const { t, devices } = setUp();
    await t.fetch("/clerk-webhook", await signed(gone));
    const as = t.withIdentity({
      subject: "user_ana",
      tokenIdentifier: "https://test.clerk.accounts.dev|user_ana",
    });
    await as.mutation(api.profiles.create, {
      username: "ana",
      displayName: "ana",
      usePicture: false,
    });
    await expect(as.mutation(api.push.register, phone("ana"))).rejects.toThrow(
      "deleted",
    );
    expect(await devices()).toEqual([]);
  });

  const gone = JSON.stringify({ type: "user.deleted", data: { id: "user_ana" } });

  test("Clerk's word ends the notifications of just that member", async () => {
    const { t, devices } = await members();
    const answer = await t.fetch("/clerk-webhook", await signed(gone));
    expect(answer.status).toBe(204);
    expect(await devices()).toMatchObject([{ token: tokenOf("user_ben") }]);
  });

  test("anyone else's, an old one and other events change nothing", async () => {
    const { t, devices } = await members();
    const good = await signed(gone);
    const bad = [
      await signed(gone, { key: "guess" }),
      await signed(gone, { at: Date.now() / 1000 - 600 }),
      { ...good, body: gone.replace("ana", "ben") },
      { ...good, headers: {} },
    ];
    for (const request of bad)
      expect((await t.fetch("/clerk-webhook", request)).status).toBe(401);
    const other = gone.replace("deleted", "updated");
    expect(
      (await t.fetch("/clerk-webhook", await signed(other))).status,
    ).toBe(204);
    vi.stubEnv("CLERK_WEBHOOK_SECRET", "");
    expect((await t.fetch("/clerk-webhook", good)).status).toBe(401);
    expect(await devices()).toHaveLength(2);
  });
});

describe("failures", () => {
  async function oneMessage() {
    const it = setUp();
    const [ana, ben] = await it.friends("ana", "ben");
    await it.addDevice(ben, "ben");
    return { ...it, ana, ben, id: await ana.send(ben.id, "hi") };
  }

  test.each([
    ["no connection", () => Promise.reject(new Error("offline"))],
    ["an outage", () => new Response("down", { status: 503 })],
    ["too many requests", () => new Response("{}", { status: 429 })],
    ["a rate limit for one phone", failed("MessageRateExceeded")],
    ["an answer that makes no sense", () => new Response("<html>")],
  ])("%s is tried again until it works", async (_, answer) => {
    const { answers, pass, sent, devices } = await oneMessage();
    answers.push(answer, answer);
    await pass(2 * second);
    expect(sent).toHaveLength(1);
    await pass(10 * second);
    expect(sent).toHaveLength(2);
    await pass(minute);
    expect(sent).toHaveLength(3);
    // It replaces an earlier one, if that did arrive.
    expect(new Set(sent.flat().map(({ tag }) => tag)).size).toBe(1);
    await pass(5 * minute);
    expect(sent).toHaveLength(3);
    expect(await devices()).toHaveLength(1);
  });

  test("a connection that hangs counts as a failure", async () => {
    const { answers, t, sent, pass } = await oneMessage();
    answers.push(() => new Promise(() => {}));
    vi.advanceTimersByTime(2 * second);
    const done = t.finishInProgressScheduledFunctions();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(20 * second);
    await done;
    await pass(10 * second);
    expect(sent).toHaveLength(2);
  });

  test.each([
    ["sending", "send"],
    ["a receipt", "receipt"],
  ])("so does an answer that stops halfway, for %s", async (_, which) => {
    const { answers, t, sent, asked, pass, receiptAnswers } = await oneMessage();
    const halfway = () =>
      new Response(
        new ReadableStream({
          start: (body) => body.enqueue(new TextEncoder().encode('{"data":')),
        }),
      );
    const calls = which === "send" ? sent : asked;
    if (which === "send") answers.push(halfway);
    else {
      await pass(2 * second);
      receiptAnswers.push(halfway);
    }
    vi.advanceTimersByTime(which === "send" ? 2 * second : 15 * minute);
    const done = t.finishInProgressScheduledFunctions();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(20 * second);
    await done;
    await pass(which === "send" ? 10 * second : hour);
    expect(calls).toHaveLength(2);
  });

  test("it gives up in the end", async () => {
    const { answers, pass, sent } = await oneMessage();
    for (let i = 0; i < 9; i++)
      answers.push(() => new Response("", { status: 500 }));
    for (let i = 0; i < 9; i++) await pass(hour);
    expect(sent).toHaveLength(5);
  });

  test("it isn't tried again once the message was read", async () => {
    const { answers, pass, sent, ana, ben, id } = await oneMessage();
    answers.push(() => new Response("", { status: 500 }));
    await pass(2 * second);
    await ben.as.mutation(api.messages.markRead, {
      profileId: ana.id,
      through: id,
    });
    await pass(hour);
    expect(sent).toHaveLength(1);
  });

  test("only the phone that failed is tried again", async () => {
    const { friends, addDevice, answers, pass, sent } = setUp();
    const [ana, ben] = await friends("ana", "ben");
    await addDevice(ben, "one");
    await addDevice(ben, "two");
    answers.push((pushes) =>
      Response.json({
        data: pushes.map(({ to }) =>
          to === tokenOf("one")
            ? { status: "ok", id: "fine" }
            : { status: "error", details: { error: "MessageRateExceeded" } },
        ),
      }),
    );
    await ana.send(ben.id, "hi");
    await pass(2 * second);
    await pass(10 * second);
    expect(sent[1].map(({ to }) => to)).toEqual([tokenOf("two")]);
  });

  test.each(["InvalidCredentials", "MessageTooBig"])(
    "%s is reported, without the token, and not tried again",
    async (error) => {
      const { answers, pass, sent, logged, devices } = await oneMessage();
      answers.push(failed(error));
      await pass(2 * second);
      await pass(hour);
      expect(sent).toHaveLength(1);
      expect(logged.mock.calls).toEqual([[`Notification refused: ${error}`]]);
      expect(await devices()).toHaveLength(1);
    },
  );

  test("a refused request is reported by its code alone", async () => {
    const { answers, pass, sent, logged } = await oneMessage();
    const errors = [{ code: "UNAUTHORIZED", message: tokenOf("ben") }];
    answers.push(() => Response.json({ errors }, { status: 400 }));
    await pass(2 * second);
    await pass(hour);
    expect(sent).toHaveLength(1);
    expect(logged.mock.calls).toEqual([
      ["Couldn’t send a notification: 400 UNAUTHORIZED"],
    ]);
  });

  test("a phone that Expo no longer knows is removed at once", async () => {
    const { answers, pass, devices } = await oneMessage();
    answers.push(failed("DeviceNotRegistered"));
    await pass(2 * second);
    expect(await devices()).toEqual([]);
  });

  test("and one that Google no longer knows with the receipt", async () => {
    const { receipts, pass, devices, asked, ana, ben, sent } =
      await oneMessage();
    receipts.t1 = {
      status: "error",
      details: { error: "DeviceNotRegistered" },
    };
    await pass(2 * second);
    expect(await devices()).toHaveLength(1);
    await pass(15 * minute);
    expect(asked).toEqual([["t1"]]);
    expect(await devices()).toEqual([]);
    await ana.send(ben.id, "again");
    await pass(minute);
    expect(sent).toHaveLength(1);
  });

  test.each([
    ["the same token", phone("ben", { generation: 2 })],
    ["a new token", phone("ben", { token: tokenOf("new"), generation: 2 })],
    ["a new sign-in", phone("ben", { secret: secretOf("ben-again") })],
  ])(
    "a receipt from before the phone registered again leaves it, with %s",
    async (_, again) => {
      const { receipts, pass, devices, ana, ben, to } = await oneMessage();
      const gone = { details: { error: "DeviceNotRegistered" } };
      receipts.t1 = { status: "error", ...gone };
      await pass(2 * second);
      await ben.as.mutation(api.push.register, again);
      await pass(15 * minute);
      expect(await devices()).toMatchObject([{ token: again.token }]);
      // One about the new registration still counts.
      receipts.t2 = { status: "error", ...gone };
      await ana.send(ben.id, "again");
      await pass(2 * second);
      expect(to().at(-1)).toBe(again.token);
      await pass(15 * minute);
      expect(await devices()).toEqual([]);
    },
  );

  test("nor does a refusal that took until after that", async () => {
    const { answers, pass, devices, ben } = await oneMessage();
    answers.push(async () => {
      await ben.as.mutation(
        api.push.register,
        phone("ben", { generation: 2 }),
      );
      return failed("DeviceNotRegistered")();
    });
    await pass(2 * second);
    expect(await devices()).toMatchObject([{ generation: 2 }]);
  });

  test("a receipt that isn't there yet is asked for three times", async () => {
    const { pass, asked, failReceipts } = await oneMessage();
    failReceipts(1);
    await pass(2 * second);
    await pass(15 * minute);
    await pass(hour);
    await pass(6 * hour);
    await pass(24 * hour);
    expect(asked).toEqual([["t1"], ["t1"], ["t1"]]);
  });

  test("an access token is only sent if there is one", async () => {
    const { headers, pass, ana, ben } = await oneMessage();
    await pass(2 * second);
    vi.stubEnv("EXPO_ACCESS_TOKEN", "abc");
    await ana.send(ben.id, "more");
    await pass(2 * second);
    expect(headers.map((one) => one.get("Authorization"))).toEqual([
      null,
      "Bearer abc",
    ]);
  });
});

test("only the other member of a conversation is ever found", async () => {
  const { t, friends, join } = setUp();
  const [ana, ben] = await friends("ana", "ben");
  await join("eve");
  const messageId: Id<"messages"> = await ana.send(ben.id, "hi");
  const found = await t.query(internal.push.pending, {
    messageId,
    now: Date.now(),
  });
  expect(found).toMatchObject({ to: ben.id, from: { id: ana.id }, devices: [] });
});
