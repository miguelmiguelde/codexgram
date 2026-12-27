import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import {
  internalQuery,
  mutation,
  query,
  type QueryCtx,
} from "./_generated/server";
import { attach, isFor } from "./media";
import { photoExpired } from "./model/errors";
import { areMutual } from "./model/follows";
import { deliveryUrl } from "./model/cloudinary";
import { limit } from "./model/limits";
import { getViewer, requireViewer } from "./model/viewer";
import { profileView, viewsFor } from "./model/views";
import { presence } from "./presence";

const maxLength = 2000;
// Bounds how far back an old acknowledgment is worked out.
const maxScanned = 2000;
const nothing = { page: [], isDone: true, continueCursor: "" };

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

const inboxRow = v.object({
  person: profileView,
  text: v.string(),
  photo: v.boolean(),
  outgoing: v.boolean(),
  createdAt: v.number(),
  unread: v.number(),
  // Shown only while both follow each other.
  online: v.boolean(),
});

/**
 * The member's conversations, most recent first. With `unreadOnly` a page can
 * come back short, or even empty, before the last one.
 */
export const inbox = query({
  args: {
    unreadOnly: v.optional(v.boolean()),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(inboxRow),
  handler: async (ctx, { unreadOnly, paginationOpts }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return nothing;
    const sides = ctx.db
      .query("conversationMembers")
      .withIndex("by_recent", (q) => q.eq("profileId", viewer._id))
      .order("desc");
    const result = await (
      unreadOnly ? sides.filter((q) => q.gt(q.field("unread"), 0)) : sides
    ).paginate({ ...paginationOpts, maximumRowsRead: 500 });
    const { profile } = viewsFor(ctx, viewer._id);
    const rows = await Promise.all(
      result.page.map(async (side) => {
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
            photo: !!last.mediaId,
            outgoing: last.senderId === viewer._id,
            createdAt: last._creationTime,
            unread: side.unread,
            online: rooms.length > 0,
          }
        );
      }),
    );
    return { ...result, page: rows.filter((row) => row !== null) };
  },
});

/**
 * Unread messages across every conversation, for the tab badge. Exact up to 99,
 * then 100 or more: each conversation read has at least one.
 */
export const unreadTotal = query({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return 0;
    const sides = await ctx.db
      .query("conversationMembers")
      .withIndex("by_unread", (q) =>
        q.eq("profileId", viewer._id).gt("unread", 0),
      )
      .take(100);
    return sides.reduce((total, side) => total + side.unread, 0);
  },
});

/**
 * People the member can start a chat with. Pages follow the member's follows,
 * so one can be short or empty while there are more people after it.
 */
export const contacts = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(profileView),
  handler: async (ctx, { paginationOpts }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return nothing;
    const result = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q) => q.eq("followerId", viewer._id))
      .order("desc")
      .paginate(paginationOpts);
    const { profile } = viewsFor(ctx, viewer._id);
    const people = await Promise.all(
      result.page.map(async ({ followingId }) =>
        (await areMutual(ctx, viewer._id, followingId))
          ? await profile(followingId)
          : null,
      ),
    );
    return { ...result, page: people.filter((person) => person !== null) };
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
      // The image itself comes from `/chat-photos`, which checks membership.
      photo: v.optional(v.object({ ratio: v.number() })),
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
    if (!side) return nothing;
    const result = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", side.conversationId),
      )
      .order("desc")
      .paginate(paginationOpts);
    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (row) => {
          const outgoing = row.senderId === viewer._id;
          const media =
            row.mediaId && (await ctx.db.get("media", row.mediaId));
          return {
            id: row._id,
            outgoing,
            text: row.text,
            photo: media
              ? { ratio: (media.width ?? 1) / (media.height ?? 1) }
              : undefined,
            createdAt: row._creationTime,
            clientId: outgoing ? row.clientId : undefined,
          };
        }),
      ),
    };
  },
});

/**
 * Where a message's photo is stored, or null unless the caller is in that
 * conversation. The result is a permanent link, so it must stay on the server.
 */
export const photoUrl = internalQuery({
  args: {
    // Comes from a URL, so it may not be a valid ID.
    messageId: v.string(),
    size: v.union(v.literal("chat"), v.literal("chatThumbnail")),
  },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { messageId, size }) => {
    const viewer = await getViewer(ctx);
    const id = ctx.db.normalizeId("messages", messageId);
    if (!viewer || !id) return null;
    const message = await ctx.db.get("messages", id);
    if (!message?.mediaId) return null;
    const side = await ctx.db
      .query("conversationMembers")
      .withIndex("by_conversation", (q) =>
        q
          .eq("conversationId", message.conversationId)
          .eq("profileId", viewer._id),
      )
      .unique();
    const media = side && (await ctx.db.get("media", message.mediaId));
    return media && (await deliveryUrl(media, size));
  },
});

/** Starts the conversation on its first message. */
export const send = mutation({
  args: {
    to: v.id("profiles"),
    // May be empty when there is a photo.
    text: v.string(),
    mediaId: v.optional(v.id("media")),
    // Chosen by the phone, so a retried send can't arrive twice.
    clientId: v.string(),
  },
  returns: v.id("messages"),
  handler: async (ctx, { to, clientId, mediaId, ...args }) => {
    const viewer = await requireViewer(ctx);
    const delivered = await ctx.db
      .query("messages")
      .withIndex("by_sender_and_client", (q) =>
        q.eq("senderId", viewer._id).eq("clientId", clientId),
      )
      .unique();
    const text = args.text.trim();
    if (delivered) {
      // Reporting success for a different message would silently lose it.
      const side = await findSide(ctx, viewer._id, to);
      if (
        delivered.conversationId !== side?.conversationId ||
        delivered.text !== text ||
        delivered.mediaId !== mediaId
      )
        throw new ConvexError("This message was already sent differently.");
      return delivered._id;
    }

    if (!text && !mediaId) throw new ConvexError("Write a message first.");
    if (text.length > maxLength)
      throw new ConvexError("Keep messages under 2,000 characters.");
    if (!(await areMutual(ctx, viewer._id, to)))
      throw new ConvexError(
        "You can message each other once you both follow each other.",
      );
    await limit(ctx, "message", viewer._id);
    if (mediaId) {
      const media = await ctx.db.get("media", mediaId);
      if (!media) throw photoExpired();
      if (
        media.ownerId !== viewer._id ||
        media.purpose !== "message" ||
        media.status !== "ready" ||
        !(await isFor(ctx, mediaId, to))
      )
        throw new ConvexError("That photo can’t be used.");
      await attach(ctx, mediaId);
    }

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
      mediaId,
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

/**
 * Records that the viewer has seen everything up to and including a message.
 * Anything newer stays unread, and an acknowledgment that arrives late can only
 * lower the count, never raise it. The other member isn't told.
 */
export const markRead = mutation({
  args: { profileId: v.id("profiles"), through: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, { profileId, through }) => {
    const viewer = await requireViewer(ctx);
    const side = await findSide(ctx, viewer._id, profileId);
    if (!side?.unread) return null;
    const seen = await ctx.db.get("messages", through);
    if (seen?.conversationId !== side.conversationId) return null;
    // Newest first, stopping once the count can't get any lower.
    let unread = 0;
    const newer = ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q
          .eq("conversationId", side.conversationId)
          .gt("_creationTime", seen._creationTime),
      )
      .order("desc");
    let scanned = 0;
    for await (const { senderId } of newer) {
      if (senderId !== viewer._id) unread++;
      if (unread === side.unread || ++scanned === maxScanned) return null;
    }
    await ctx.db.patch("conversationMembers", side._id, { unread });
    return null;
  },
});
