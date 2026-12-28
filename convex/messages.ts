import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { attach, discardUnused, isFor } from "./media";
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

/** The same row, for when the conversation is known but not who else is in it. */
const findMember = (
  ctx: QueryCtx,
  conversationId: Id<"conversations">,
  profileId: Id<"profiles">,
) =>
  ctx.db
    .query("conversationMembers")
    .withIndex("by_conversation", (q) =>
      q.eq("conversationId", conversationId).eq("profileId", profileId),
    )
    .unique();

/** Whether a member deleted the message for themselves. */
const isHidden = async (
  ctx: QueryCtx,
  messageId: Id<"messages">,
  profileId: Id<"profiles">,
) =>
  (await ctx.db
    .query("hiddenMessages")
    .withIndex("by_message", (q) =>
      q.eq("messageId", messageId).eq("profileId", profileId),
    )
    .unique()) !== null;

const findDeleted = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("deletedMessages")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .unique();

/**
 * The messages a member can still see, newest first. Goes through the hidden
 * ones alongside, which takes two index ranges however many there are.
 */
async function* visibleTo(
  ctx: QueryCtx,
  { conversationId, profileId }: Doc<"conversationMembers">,
  after = 0,
) {
  const hides = ctx.db
    .query("hiddenMessages")
    .withIndex("by_side", (q) =>
      q
        .eq("conversationId", conversationId)
        .eq("profileId", profileId)
        .gt("sentAt", after),
    )
    .order("desc")
    [Symbol.asyncIterator]();
  try {
    const hidden = new Set<Id<"messages">>();
    let next = await hides.next();
    const messages = ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", conversationId).gt("_creationTime", after),
      )
      .order("desc");
    for await (const message of messages) {
      while (!next.done && next.value.sentAt >= message._creationTime) {
        hidden.add(next.value.messageId);
        next = await hides.next();
      }
      if (!hidden.delete(message._id)) yield message;
    }
  } finally {
    await hides.return?.();
  }
}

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
        // Kept on the last message when the member has deleted all of them.
        if (!last || (await isHidden(ctx, last._id, viewer._id))) return null;
        const rooms = mutual
          ? await presence.listUser(ctx, side.otherId, true, 1)
          : [];
        return (
          person && {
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

/**
 * Newest first. Messages the member deleted are left out, so a page can come
 * back short, or even empty, before the last one.
 */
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
    const rows = await Promise.all(
      result.page.map(async (row) => {
        if (await isHidden(ctx, row._id, viewer._id)) return null;
        const outgoing = row.senderId === viewer._id;
        const media = row.mediaId && (await ctx.db.get("media", row.mediaId));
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
    );
    return { ...result, page: rows.filter((row) => row !== null) };
  },
});

/** A message's photo, or null unless the caller can still see that message. */
async function findPhoto(ctx: QueryCtx, messageId: string) {
  const viewer = await getViewer(ctx);
  // Comes from a URL or a route, so it may not be a valid ID.
  const id = ctx.db.normalizeId("messages", messageId);
  const message = viewer && id && (await ctx.db.get("messages", id));
  if (
    !viewer ||
    !message?.mediaId ||
    !(await findMember(ctx, message.conversationId, viewer._id)) ||
    (await isHidden(ctx, message._id, viewer._id))
  )
    return null;
  return await ctx.db.get("media", message.mediaId);
}

/** Lets an open photo close itself to the member once its message is deleted. */
export const hasPhoto = query({
  args: { messageId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { messageId }) =>
    (await findPhoto(ctx, messageId)) !== null,
});

/**
 * Where a message's photo is stored, or nowhere unless the caller is in that
 * conversation. The result is a permanent link, so it must stay on the server.
 */
export const photoUrl = internalQuery({
  args: {
    messageId: v.string(),
    size: v.union(v.literal("chat"), v.literal("chatThumbnail")),
  },
  returns: v.array(v.string()),
  handler: async (ctx, { messageId, size }) => {
    const media = await findPhoto(ctx, messageId);
    return media ? [await deliveryUrl(media, size)] : [];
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
    // Sent and since deleted for both, so it must not come back.
    const deleted = await ctx.db
      .query("deletedMessages")
      .withIndex("by_sender_and_client", (q) =>
        q.eq("senderId", viewer._id).eq("clientId", clientId),
      )
      .unique();
    if (deleted) return deleted.messageId;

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
 * Brings one member's preview and unread count up to date with a message they're
 * about to stop seeing.
 */
async function leaveOut(
  ctx: MutationCtx,
  side: Doc<"conversationMembers">,
  message: Doc<"messages">,
) {
  const changes: Partial<Doc<"conversationMembers">> = {};
  if (side.unread && message.senderId !== side.profileId) {
    // The unread ones are the newest received, so this is one of them unless
    // that many came after it.
    let newer = 0;
    let scanned = 0;
    for await (const { senderId } of visibleTo(
      ctx,
      side,
      message._creationTime,
    )) {
      if (senderId !== side.profileId) newer++;
      if (newer === side.unread || ++scanned === maxScanned) break;
    }
    if (newer < side.unread) changes.unread = side.unread - 1;
  }
  if (side.lastMessageId === message._id)
    for await (const { _id, _creationTime } of visibleTo(ctx, side)) {
      if (_id === message._id) continue;
      changes.lastMessageId = _id;
      changes.lastMessageAt = _creationTime;
      break;
    }
  await ctx.db.patch("conversationMembers", side._id, changes);
}

/** Removes a message for both members, and its photo with it. */
async function erase(ctx: MutationCtx, message: Doc<"messages">) {
  const { _id: messageId, conversationId, senderId, clientId } = message;
  const sides = await ctx.db
    .query("conversationMembers")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .collect();
  for (const side of sides)
    if (!(await isHidden(ctx, messageId, side.profileId)))
      await leaveOut(ctx, side, message);
  const hides = await ctx.db
    .query("hiddenMessages")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .collect();
  for (const { _id } of hides) await ctx.db.delete("hiddenMessages", _id);
  await ctx.db.delete("messages", messageId);
  await ctx.db.insert("deletedMessages", {
    messageId,
    conversationId,
    senderId,
    clientId,
    sentAt: message._creationTime,
  });
  // Queued in the same transaction, and retried until Cloudinary confirms it.
  if (message.mediaId) await discardUnused(ctx, message.mediaId);
}

/**
 * Deletes a message for the caller, or for both members if they sent it. Once
 * both have deleted it for themselves it's gone too. Repeating it is harmless.
 */
export const remove = mutation({
  args: {
    id: v.id("messages"),
    scope: v.union(v.literal("me"), v.literal("everyone")),
  },
  returns: v.null(),
  handler: async (ctx, { id, scope }) => {
    const viewer = await requireViewer(ctx);
    const message = await ctx.db.get("messages", id);
    const found = message ?? (await findDeleted(ctx, id));
    const side =
      found && (await findMember(ctx, found.conversationId, viewer._id));
    // The same answer whether it's someone else's or doesn't exist.
    if (!side) throw new ConvexError("That message can’t be deleted.");
    if (scope === "everyone" && found.senderId !== viewer._id)
      throw new ConvexError(
        "Only the person who sent a message can delete it for everyone.",
      );
    if (!message) return null;
    if (scope === "everyone" || (await isHidden(ctx, id, side.otherId))) {
      await erase(ctx, message);
      return null;
    }
    if (await isHidden(ctx, id, viewer._id)) return null;
    await leaveOut(ctx, side, message);
    await ctx.db.insert("hiddenMessages", {
      messageId: id,
      profileId: viewer._id,
      conversationId: message.conversationId,
      sentAt: message._creationTime,
    });
    return null;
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
    const message = await ctx.db.get("messages", through);
    // It may have been deleted while it was on screen.
    const seen = message ?? (await findDeleted(ctx, through));
    if (seen?.conversationId !== side.conversationId) return null;
    const seenAt = "sentAt" in seen ? seen.sentAt : seen._creationTime;
    // Newest first, stopping once the count can't get any lower.
    let unread = 0;
    let scanned = 0;
    for await (const { senderId } of visibleTo(ctx, side, seenAt)) {
      if (senderId !== viewer._id) unread++;
      if (unread === side.unread || ++scanned === maxScanned) return null;
    }
    await ctx.db.patch("conversationMembers", side._id, { unread });
    return null;
  },
});
