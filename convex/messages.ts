import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { areMutual } from "./model/follows";
import { limit } from "./model/limits";
import { getViewer, requireViewer } from "./model/viewer";
import { profileView, viewsFor } from "./model/views";
import { presence } from "./presence";

const maxLength = 2000;

/**
 * One member's side of a conversation. Every read goes through the viewer's
 * own row, so nobody else's conversation can be reached.
 */
const findSide = (
  ctx: QueryCtx,
  profileId: Id<"profiles">,
  otherId: Id<"profiles">,
) =>
  ctx.db
    .query("conversationMembers")
    .withIndex("by_pair", (q) =>
      q.eq("profileId", profileId).eq("otherId", otherId),
    )
    .unique();

/** The member's conversations, most recent first. */
export const inbox = query({
  args: {},
  returns: v.array(
    v.object({
      person: profileView,
      text: v.string(),
      outgoing: v.boolean(),
      createdAt: v.number(),
      unread: v.number(),
      // Shown only while both follow each other.
      online: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const sides = await ctx.db
      .query("conversationMembers")
      .withIndex("by_recent", (q) => q.eq("profileId", viewer._id))
      .order("desc")
      .take(100);
    const { profile } = viewsFor(ctx, viewer._id);
    const rows = await Promise.all(
      sides.map(async (side) => {
        const [person, last, mutual] = await Promise.all([
          profile(side.otherId),
          ctx.db.get("messages", side.lastMessageId),
          areMutual(ctx, viewer._id, side.otherId),
        ]);
        const rooms = mutual
          ? await presence.listUser(ctx, side.otherId, true, 1)
          : [];
        return (
          person &&
          last && {
            person,
            text: last.text,
            outgoing: last.senderId === viewer._id,
            createdAt: last._creationTime,
            unread: side.unread,
            online: rooms.length > 0,
          }
        );
      }),
    );
    return rows.filter((row) => row !== null);
  },
});

/** People the member can start a chat with. */
export const contacts = query({
  args: {},
  returns: v.array(profileView),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const follows = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q) => q.eq("followerId", viewer._id))
      .order("desc")
      .take(200);
    const { profile } = viewsFor(ctx, viewer._id);
    const people = await Promise.all(
      follows.map(async ({ followingId }) =>
        (await areMutual(ctx, viewer._id, followingId))
          ? await profile(followingId)
          : null,
      ),
    );
    return people
      .filter((person) => person !== null)
      .sort((a, b) => a.username.localeCompare(b.username));
  },
});

/** Who the chat is with, and whether a message can be sent right now. */
export const thread = query({
  // Comes from a route, so it may not be a valid ID.
  args: { profileId: v.string() },
  returns: v.union(
    v.object({
      person: profileView,
      canSend: v.boolean(),
      unread: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const viewer = await getViewer(ctx);
    const otherId = ctx.db.normalizeId("profiles", args.profileId);
    if (!viewer || !otherId || otherId === viewer._id) return null;
    const [person, side, canSend] = await Promise.all([
      viewsFor(ctx, viewer._id).profile(otherId),
      findSide(ctx, viewer._id, otherId),
      areMutual(ctx, viewer._id, otherId),
    ]);
    return person && { person, canSend, unread: side?.unread ?? 0 };
  },
});

/** Newest first. */
export const list = query({
  args: { profileId: v.string(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      id: v.id("messages"),
      outgoing: v.boolean(),
      text: v.string(),
      createdAt: v.number(),
      // Only on the viewer's own messages.
      clientId: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, { profileId, paginationOpts }) => {
    const viewer = await getViewer(ctx);
    const otherId = ctx.db.normalizeId("profiles", profileId);
    const side =
      viewer && otherId && (await findSide(ctx, viewer._id, otherId));
    if (!side) return { page: [], isDone: true, continueCursor: "" };
    const result = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", side.conversationId),
      )
      .order("desc")
      .paginate(paginationOpts);
    return {
      ...result,
      page: result.page.map((row) => {
        const outgoing = row.senderId === viewer._id;
        return {
          id: row._id,
          outgoing,
          text: row.text,
          createdAt: row._creationTime,
          clientId: outgoing ? row.clientId : undefined,
        };
      }),
    };
  },
});

/** Starts the conversation on its first message. */
export const send = mutation({
  args: {
    to: v.id("profiles"),
    text: v.string(),
    // Chosen by the phone, so a retried send can't arrive twice.
    clientId: v.string(),
  },
  returns: v.id("messages"),
  handler: async (ctx, { to, clientId, ...args }) => {
    const viewer = await requireViewer(ctx);
    const delivered = await ctx.db
      .query("messages")
      .withIndex("by_sender_and_client", (q) =>
        q.eq("senderId", viewer._id).eq("clientId", clientId),
      )
      .unique();
    if (delivered) return delivered._id;

    const text = args.text.trim();
    if (!text) throw new ConvexError("Write a message first.");
    if (text.length > maxLength)
      throw new ConvexError("Keep messages under 2,000 characters.");
    if (!(await areMutual(ctx, viewer._id, to)))
      throw new ConvexError(
        "You can message each other once you both follow each other.",
      );
    await limit(ctx, "message", viewer._id);

    const [mine, theirs] = await Promise.all([
      findSide(ctx, viewer._id, to),
      findSide(ctx, to, viewer._id),
    ]);
    const conversationId =
      mine?.conversationId ?? (await ctx.db.insert("conversations", {}));
    const lastMessageId = await ctx.db.insert("messages", {
      conversationId,
      senderId: viewer._id,
      text,
      clientId,
    });
    const latest = { lastMessageId, lastMessageAt: Date.now() };
    if (mine) await ctx.db.patch("conversationMembers", mine._id, latest);
    else
      await ctx.db.insert("conversationMembers", {
        ...latest,
        conversationId,
        profileId: viewer._id,
        otherId: to,
        unread: 0,
      });
    if (theirs)
      await ctx.db.patch("conversationMembers", theirs._id, {
        ...latest,
        unread: theirs.unread + 1,
      });
    else
      await ctx.db.insert("conversationMembers", {
        ...latest,
        conversationId,
        profileId: to,
        otherId: viewer._id,
        unread: 1,
      });
    return lastMessageId;
  },
});

/** Clears the viewer's unread count. The other member isn't told. */
export const markRead = mutation({
  args: { profileId: v.id("profiles") },
  returns: v.null(),
  handler: async (ctx, { profileId }) => {
    const viewer = await requireViewer(ctx);
    const side = await findSide(ctx, viewer._id, profileId);
    if (side?.unread)
      await ctx.db.patch("conversationMembers", side._id, { unread: 0 });
    return null;
  },
});
