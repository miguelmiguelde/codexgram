import { DAY, HOUR, MINUTE, SECOND } from "@convex-dev/rate-limiter";
import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
} from "./_generated/server";
import { findMark, isHidden } from "./messages";
import { limit, limitEveryone } from "./model/limits";
import { requireViewer } from "./model/viewer";

/** The Android channel, which the app creates (src/notifications/device.ts). */
const channelId = "messages";
const maxDevices = 10;
/** A phone that hasn't opened the app for this long gets no more. */
const maxUnused = 60 * DAY;
/** How long Google keeps trying to reach a phone that's off. */
const keepFor = (3 * DAY) / SECOND;
/** When to try again after Expo didn't take it. */
const retryAfter = [10 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
/** When to ask how delivery went. Expo knows for a day. */
const receiptsAfter = [15 * MINUTE, HOUR, 6 * HOUR];
const timeout = 20 * SECOND;
/** How long one that's over is remembered, in case it still arrives. */
const keepEnded = maxUnused;
/** The same as in src/notifications/device.ts. */
const maxRetired = 20;
const batch = 500;

const isSecret = (text: string) => /^[\w-]{20,100}$/.test(text);

const findEnded = (ctx: MutationCtx, secret: string) =>
  ctx.db
    .query("endedPhones")
    .withIndex("by_secret", (q) => q.eq("secret", secret))
    .first();

const findBySecret = (ctx: MutationCtx, secret: string) =>
  ctx.db
    .query("pushDevices")
    .withIndex("by_secret", (q) => q.eq("secret", secret))
    .first();

/** Ends a secret for good, whatever still arrives with it. */
async function retire(ctx: MutationCtx, secret: string) {
  const row = await findBySecret(ctx, secret);
  if (row) await ctx.db.delete("pushDevices", row._id);
  await remember(ctx, { secret });
}

/**
 * Removes a phone that can't be reached or isn't used. Its member may still be
 * signed in on it, so it can come back, but only by registering anew.
 */
async function release(ctx: MutationCtx, row: Doc<"pushDevices">) {
  await ctx.db.delete("pushDevices", row._id);
  await remember(ctx, { secret: row.secret, generation: row.generation });
}

async function remember(
  ctx: MutationCtx,
  what: { secret: string; generation?: number },
) {
  const ended = await findEnded(ctx, what.secret);
  const next = { ...what, endedAt: Date.now() };
  if (ended) await ctx.db.replace("endedPhones", ended._id, next);
  else await ctx.db.insert("endedPhones", next);
}

/**
 * Has this phone notified of the caller's messages from now on, and of nobody
 * else's. Repeating it is harmless. False means the secret is over, and a phone
 * that's still signed in has to make a new one.
 */
export const register = mutation({
  args: {
    token: v.string(),
    secret: v.string(),
    generation: v.number(),
    // The phone's earlier secrets that it couldn't have forgotten yet. Ended
    // together with this, so none of them can take the phone back.
    retired: v.array(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, { token, secret, generation, retired }) => {
    const viewer = await requireViewer(ctx);
    if (
      !/^Expo(nent)?PushToken\[[\w:-]{10,200}\]$/.test(token) ||
      !isSecret(secret) ||
      !Number.isSafeInteger(generation) ||
      generation < 1 ||
      retired.length > maxRetired ||
      !retired.every(isSecret)
    )
      throw new ConvexError("This phone can’t get notifications.");
    const closed = await ctx.db
      .query("closedAccounts")
      .withIndex("by_token", (q) =>
        q.eq("tokenIdentifier", viewer.tokenIdentifier),
      )
      .first();
    if (closed) throw new ConvexError("This account was deleted.");
    await limit(ctx, "pushDevice", viewer._id);
    for (const old of retired) if (old !== secret) await retire(ctx, old);
    const ended = await findEnded(ctx, secret);
    if (ended && generation <= (ended.generation ?? Infinity)) return false;
    const mine = await findBySecret(ctx, secret);
    if (mine && mine.profileId !== viewer._id) return false;
    // A later one overtook this. Or the phone lost count, and then has to start
    // anew, or its token here would stay an old one.
    if (mine && mine.generation >= generation) return false;
    // Whoever used this phone before. Theirs must not come back either.
    const holders = await ctx.db
      .query("pushDevices")
      .withIndex("by_token", (q) => q.eq("token", token))
      .collect();
    for (const row of holders)
      if (row._id !== mine?._id) await retire(ctx, row.secret);
    const seenAt = Date.now();
    if (mine) {
      await ctx.db.patch("pushDevices", mine._id, {
        token,
        generation,
        seenAt,
      });
      return true;
    }
    const others = await ctx.db
      .query("pushDevices")
      .withIndex("by_profile", (q) => q.eq("profileId", viewer._id))
      .order("desc")
      .collect();
    for (const row of others.slice(maxDevices - 1)) await release(ctx, row);
    await ctx.db.insert("pushDevices", {
      profileId: viewer._id,
      token,
      secret,
      generation,
      seenAt,
    });
    return true;
  },
});

/**
 * Ends a phone's notifications. Sent without a login, because that's often what
 * just ended. The secret is the permission, and a wrong one isn't told apart.
 */
export const forget = mutation({
  args: { secret: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret }) => {
    if (!isSecret(secret)) return null;
    const ended = await findEnded(ctx, secret);
    if (ended && ended.generation === undefined) return null;
    // Its registration may still be on its way, so it's remembered too. Anyone
    // can send these, hence the limit. The phone tries again if it's reached.
    if (!ended && !(await findBySecret(ctx, secret)))
      await limitEveryone(ctx, "unknownPhones", "Phones");
    await retire(ctx, secret);
    return null;
  },
});

/** For an account that was deleted. Its sign-in can't come back. */
export const forgetMember = internalMutation({
  args: { tokenIdentifier: v.string() },
  returns: v.null(),
  handler: async (ctx, { tokenIdentifier }) => {
    const closed = await ctx.db
      .query("closedAccounts")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier))
      .first();
    // Also without a profile, which the last login could still create.
    if (!closed) await ctx.db.insert("closedAccounts", { tokenIdentifier });
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier))
      .unique();
    if (!profile) return null;
    const rows = await ctx.db
      .query("pushDevices")
      .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
      .collect();
    for (const row of rows) await release(ctx, row);
    return null;
  },
});

export const forgetUnused = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("pushDevices")
      .withIndex("by_seen", (q) => q.lt("seenAt", Date.now() - maxUnused))
      .take(batch);
    for (const row of rows) await release(ctx, row);
    const ended = await ctx.db
      .query("endedPhones")
      .withIndex("by_ended", (q) => q.lt("endedAt", Date.now() - keepEnded))
      .take(batch);
    for (const { _id } of ended) await ctx.db.delete("endedPhones", _id);
    if (rows.length === batch || ended.length === batch)
      await ctx.scheduler.runAfter(0, internal.push.forgetUnused, {});
    return null;
  },
});

/** One registration of a phone. A later one of the same phone isn't this. */
const registration = {
  device: v.id("pushDevices"),
  generation: v.number(),
};

const notice = v.object({
  from: v.object({ id: v.id("profiles"), name: v.string() }),
  to: v.id("profiles"),
  devices: v.array(v.object({ ...registration, token: v.string() })),
});

/**
 * Who to notify of a message, and where. Null once there's no reason to: it was
 * read or deleted in the meantime. Only the other member of its conversation is
 * ever notified.
 */
export const pending = internalQuery({
  args: {
    messageId: v.id("messages"),
    // Only these, when trying again.
    devices: v.optional(v.array(v.id("pushDevices"))),
    now: v.number(),
  },
  returns: v.union(notice, v.null()),
  handler: async (ctx, { messageId, devices, now }) => {
    const message = await ctx.db.get("messages", messageId);
    if (!message) return null;
    const { conversationId, senderId } = message;
    const sides = await ctx.db
      .query("conversationMembers")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", conversationId),
      )
      .collect();
    const side = sides.find(({ profileId }) => profileId !== senderId);
    if (!side?.unread || (await isHidden(ctx, messageId, side.profileId)))
      return null;
    const mark = await findMark(ctx, side._id);
    if (mark && mark.readAt >= message._creationTime) return null;
    const sender = await ctx.db.get("profiles", senderId);
    if (!sender) return null;
    const rows = await ctx.db
      .query("pushDevices")
      .withIndex("by_profile", (q) =>
        q.eq("profileId", side.profileId).gt("seenAt", now - maxUnused),
      )
      .order("desc")
      .take(maxDevices);
    return {
      from: { id: senderId, name: sender.displayName },
      to: side.profileId,
      devices: rows
        .filter(({ _id }) => !devices || devices.includes(_id))
        .map(({ _id, generation, token }) => ({
          device: _id,
          generation,
          token,
        })),
    };
  },
});

type Answer =
  | { data: unknown }
  /** Nothing was accepted. `again` is whether that may be different later. */
  | { problem: string; again: boolean };

/** Errors only ever name a code, as Expo's messages can contain the token. */
async function askExpo(path: string, body: object): Promise<Answer> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Until the whole answer is here. One can also hang halfway.
    return await Promise.race([
      readExpo(path, body, stop.signal),
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new Error("Timeout")), timeout);
      }),
    ]);
  } catch {
    return { problem: "no connection", again: true };
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

async function readExpo(
  path: string,
  body: object,
  signal: AbortSignal,
): Promise<Answer> {
  const response = await fetch(`https://exp.host/--/api/v2/push/${path}`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(env.EXPO_ACCESS_TOKEN && {
        Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}`,
      }),
    },
    body: JSON.stringify(body),
    signal,
  });
  const { status } = response;
  const answer = await response.json().catch(() => null);
  if (response.ok && answer?.data) return { data: answer.data };
  const code = codeOf(answer?.errors?.[0]?.code);
  return {
    problem: `${status} ${code}`,
    again: response.ok || status === 429 || status >= 500,
  };
}

const codeOf = (value: unknown) =>
  typeof value === "string" && /^\w{1,60}$/.test(value) ? value : "unknown";

const ticket = v.object({ id: v.string(), ...registration });
type Registration = { device: Id<"pushDevices">; generation: number };

/** What's left to do after Expo answered, for the phones it concerns. */
type Outcome = {
  retry: Id<"pushDevices">[];
  gone: Registration[];
};

/** Sorts one phone's failure. Anything unexpected needs a person to look. */
function sortFailure(
  outcome: Outcome,
  { device, generation }: Registration,
  value: any,
) {
  const code = codeOf(value?.details?.error);
  if (code === "DeviceNotRegistered") outcome.gone.push({ device, generation });
  else if (code === "MessageRateExceeded") outcome.retry.push(device);
  // Such as InvalidCredentials or MismatchSenderId. See README.md.
  else console.error(`Notification refused: ${code}`);
}

/** Hands a message's notification to Expo, which has Google deliver it. */
export const deliver = internalAction({
  args: {
    messageId: v.id("messages"),
    devices: v.optional(v.array(v.id("pushDevices"))),
    attempt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { messageId, devices, attempt }) => {
    const found: Infer<typeof notice> | null = await ctx.runQuery(
      internal.push.pending,
      { messageId, devices, now: Date.now() },
    );
    if (!found?.devices.length) return null;
    const { from, to } = found;
    // One per chat. It also replaces itself, if a failed attempt arrived.
    const tag = `chat-${from.id}`;
    const answer = await askExpo(
      "send",
      found.devices.map(({ token }) => ({
        to: token,
        title: from.name,
        // Never what was written. It would pass through Expo and Google, and
        // show on a locked phone.
        body: "New message",
        data: { chat: from.id, to },
        channelId,
        tag,
        collapseId: tag,
        priority: "high",
        sound: "default",
        ttl: keepFor,
      })),
    );
    const outcome: Outcome = { retry: [], gone: [] };
    const tickets: Infer<typeof ticket>[] = [];
    if ("data" in answer) {
      const results = Array.isArray(answer.data) ? answer.data : [];
      for (const [i, one] of found.devices.entries()) {
        const result = results[i];
        const { device, generation } = one;
        if (result?.status !== "ok") sortFailure(outcome, one, result);
        else if (typeof result.id === "string")
          tickets.push({ id: result.id, device, generation });
      }
    } else {
      console.error(`Couldn’t send a notification: ${answer.problem}`);
      if (answer.again)
        outcome.retry = found.devices.map(({ device }) => device);
    }
    await ctx.runMutation(internal.push.settle, {
      messageId,
      attempt,
      ...outcome,
      tickets,
      checks: 0,
    });
    return null;
  },
});

/** Asks whether Google took the notifications that Expo did. */
export const checkReceipts = internalAction({
  args: {
    messageId: v.id("messages"),
    attempt: v.number(),
    tickets: v.array(ticket),
    checks: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { messageId, attempt, tickets, checks }) => {
    const answer = await askExpo("getReceipts", {
      ids: tickets.map(({ id }) => id),
    });
    const outcome: Outcome = { retry: [], gone: [] };
    let missing: typeof tickets = [];
    if ("data" in answer) {
      const receipts = answer.data as Record<string, { status?: string }>;
      for (const one of tickets) {
        const receipt = receipts[one.id];
        if (!receipt) missing.push(one);
        else if (receipt.status !== "ok") sortFailure(outcome, one, receipt);
      }
    } else {
      console.error(`Couldn’t check notifications: ${answer.problem}`);
      if (answer.again) missing = tickets;
    }
    await ctx.runMutation(internal.push.settle, {
      messageId,
      attempt,
      ...outcome,
      tickets: missing,
      checks: checks + 1,
    });
    return null;
  },
});

/** Removes phones that can't be reached, and plans what's to be tried later. */
export const settle = internalMutation({
  args: {
    messageId: v.id("messages"),
    attempt: v.number(),
    retry: v.array(v.id("pushDevices")),
    gone: v.array(v.object(registration)),
    tickets: v.array(ticket),
    /** How often the tickets were asked about. */
    checks: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { retry, gone, tickets, checks, ...args }) => {
    await removeAll(ctx, gone);
    const { messageId, attempt } = args;
    if (retry.length && attempt < retryAfter.length)
      await ctx.scheduler.runAfter(retryAfter[attempt], internal.push.deliver, {
        messageId,
        devices: retry,
        attempt: attempt + 1,
      });
    if (tickets.length && checks < receiptsAfter.length)
      await ctx.scheduler.runAfter(
        receiptsAfter[checks],
        internal.push.checkReceipts,
        { messageId, attempt, tickets, checks },
      );
    return null;
  },
});

/** Unless the phone registered again since, which the failure isn't about. */
async function removeAll(ctx: MutationCtx, gone: Registration[]) {
  for (const { device, generation } of gone) {
    const row = await ctx.db.get("pushDevices", device);
    if (row?.generation === generation) await release(ctx, row);
  }
}
