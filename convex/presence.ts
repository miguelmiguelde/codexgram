import { Presence } from "@convex-dev/presence";
import { v } from "convex/values";
import { components } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { requireViewer } from "./model/viewer";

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

export const list = query({
  args: { roomToken: v.string() },
  handler: (ctx, { roomToken }) => presence.list(ctx, roomToken),
});

/** Sent without a login as the app closes. The token is the permission. */
export const disconnect = mutation({
  args: { sessionToken: v.string() },
  handler: (ctx, { sessionToken }) => presence.disconnect(ctx, sessionToken),
});
