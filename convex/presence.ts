import { Presence } from "@convex-dev/presence";
import { v } from "convex/values";
import { components } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { getViewer, requireViewer } from "./model/viewer";

export const presence = new Presence(components.presence);

/**
 * The names and arguments match what `usePresence` expects. Each member has
 * their own room, and is always themselves whatever the phone sends.
 */
export const heartbeat = mutation({
  args: {
    roomId: v.string(),
    userId: v.string(),
    sessionId: v.string(),
    interval: v.number(),
  },
  returns: v.object({ roomToken: v.string(), sessionToken: v.string() }),
  handler: async (ctx, { sessionId, interval }) => {
    const { _id } = await requireViewer(ctx);
    return await presence.heartbeat(
      ctx,
      _id,
      _id,
      `${_id}:${sessionId}`,
      Math.min(Math.max(interval, 10_000), 60_000),
    );
  },
});

/**
 * Only ever the caller's own room, whatever token is sent. Who else is online
 * comes from `messages.inbox`, which checks that both follow each other.
 */
export const list = query({
  args: { roomToken: v.string() },
  returns: v.array(
    v.object({
      userId: v.string(),
      online: v.boolean(),
      lastDisconnected: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const rows = await presence.listRoom(ctx, viewer._id);
    return rows.map(({ userId, online, lastDisconnected }) => ({
      userId,
      online,
      lastDisconnected,
    }));
  },
});

/** Sent without a login as the app closes. The token is the permission. */
export const disconnect = mutation({
  args: { sessionToken: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionToken }) => {
    await presence.disconnect(ctx, sessionToken);
    return null;
  },
});
