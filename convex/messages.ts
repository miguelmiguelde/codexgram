import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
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
import { maxPhotos } from "./model/photos";
import { announce } from "./model/push";
import {
  dropReactions,
  emojiValidator,
  reactionsFor,
  reactionsTo,
  reactionsView,
} from "./model/reactions";
import { findVisibleStory } from "./model/stories";
import { getViewer, requireViewer } from "./model/viewer";
import {
  profileView,
  repliedStoryView,
  sharedPostView,
  viewsFor,
} from "./model/views";
import { presence } from "./presence";

const maxLength = 2000;
/**
 * The text of a message that shares a post, which goes in `sharedPosts`. It's
 * for the inbox, and for apps and backends that don't know that table.
 */
const sharedText = "Shared a post";
// How many messages one step goes through. Convex reads at most 16 MB at a time,
// and a message can take 6 KB. Deleting one can take a step for each member.
const batch = 500;
// How many messages to look through for photos at a time, for the same reason.
const photoScan = 1000;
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
export const isHidden = async (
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

const findEdit = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("photoEdits")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .unique();

/**
 * A message's photos, in the order they were chosen, whoever can see them. Each
 * keeps the position it was sent with, so there are gaps once some are deleted.
 */
async function photosOf(ctx: QueryCtx, message: Doc<"messages">) {
  const { _id: messageId, mediaId } = message;
  if (!mediaId) return [];
  const [edit, others] = await Promise.all([
    findEdit(ctx, messageId),
    ctx.db
      .query("messagePhotos")
      .withIndex("by_message", (q) => q.eq("messageId", messageId))
      .take(maxPhotos),
  ]);
  return [
    { position: edit?.first ?? 0, mediaId },
    ...others.map(({ position, mediaId }) => ({ position, mediaId })),
  ];
}

/** Whether a message that still has photos was sent with more than one. */
const isBatch = async (ctx: QueryCtx, message: Doc<"messages">) =>
  (await photosOf(ctx, message)).length > 1 ||
  // Down to one. A message that was sent with one has none left after an edit.
  (await findEdit(ctx, message._id)) !== null;

/** The post a message shares, whether or not it's still there. */
const findShared = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("sharedPosts")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .unique();

/** The story a message replies to, whether or not it's still there. */
const findReplied = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("storyReplies")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .unique();

/** Which photos of a message a member deleted for themselves. */
async function hiddenPhotosOf(
  ctx: QueryCtx,
  messageId: Id<"messages">,
  profileId: Id<"profiles">,
) {
  const rows = await ctx.db
    .query("hiddenPhotos")
    .withIndex("by_message", (q) =>
      q.eq("messageId", messageId).eq("profileId", profileId),
    )
    .collect();
  return new Set(rows.map(({ position }) => position));
}

/** The photos of a message that a member who has the message can still see. */
async function photosFor(
  ctx: QueryCtx,
  message: Doc<"messages">,
  profileId: Id<"profiles">,
) {
  const all = await photosOf(ctx, message);
  if (!all.length) return all;
  const hidden = await hiddenPhotosOf(ctx, message._id, profileId);
  return all.filter(({ position }) => !hidden.has(position));
}

const findDeleted = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("deletedMessages")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .unique();

/** Which of a page of messages, in order, a member deleted for themselves. */
async function hiddenAmong(
  ctx: QueryCtx,
  { conversationId, profileId }: Doc<"conversationMembers">,
  page: Doc<"messages">[],
) {
  const times = page.map(({ _creationTime }) => _creationTime);
  if (!times.length) return new Set<Id<"messages">>();
  const hides = await ctx.db
    .query("hiddenMessages")
    .withIndex("by_side", (q) =>
      q
        .eq("conversationId", conversationId)
        .eq("profileId", profileId)
        .gte("sentAt", Math.min(...times))
        .lte("sentAt", Math.max(...times)),
    )
    .collect();
  return new Set(hides.map(({ messageId }) => messageId));
}

/** What the other member sent, by when. */
const received = (
  ctx: QueryCtx,
  { conversationId, otherId }: Doc<"conversationMembers">,
  after = 0,
  through = Infinity,
) =>
  ctx.db
    .query("messages")
    .withIndex("by_conversation_and_sender", (q) =>
      q
        .eq("conversationId", conversationId)
        .eq("senderId", otherId)
        .gt("_creationTime", after)
        .lte("_creationTime", through),
    );

export const findMark = (ctx: QueryCtx, memberId: Id<"conversationMembers">) =>
  ctx.db
    .query("readMarks")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

type Mark = Pick<Doc<"readMarks">, "readAt" | "search">;

async function setMark(
  ctx: MutationCtx,
  memberId: Id<"conversationMembers">,
  { readAt, search }: Mark,
) {
  const mark = await findMark(ctx, memberId);
  // Naming `search` removes a finished one.
  if (mark) await ctx.db.patch("readMarks", mark._id, { readAt, search });
  else await ctx.db.insert("readMarks", { memberId, readAt, search });
}

/** When the last message received before a time was sent. */
async function lastBefore(
  ctx: QueryCtx,
  side: Doc<"conversationMembers">,
  time: number,
) {
  const rows = await received(ctx, side, 0, time).order("desc").take(2);
  return rows.find((row) => row._creationTime < time)?._creationTime ?? 0;
}

/**
 * Takes the search for a member's read position one step back. The count is
 * right before and after each step, whatever happens between them.
 */
async function searchMark(
  ctx: MutationCtx,
  side: Doc<"conversationMembers">,
  search: NonNullable<Mark["search"]>,
) {
  const { readTo } = search;
  let { from, left } = search;
  let { unread } = side;
  const gone = search.gone
    .filter((time) => time > readTo)
    .sort((a, b) => b - a);
  // One that has gone was unread if the search gets to it with some left.
  const passGone = (time: number) => {
    while (left && gone.length && gone[0] > time) {
      gone.shift();
      left--;
      unread--;
    }
  };
  let scanned = 0;
  let complete = true;
  for await (const row of received(ctx, side, readTo, from).order("desc")) {
    if (row._creationTime >= from) continue;
    passGone(row._creationTime);
    if (!left) break;
    if (scanned++ === batch) {
      complete = false;
      break;
    }
    from = row._creationTime;
    if (!(await isHidden(ctx, row._id, side.profileId))) left--;
  }
  if (complete) passGone(readTo);
  let mark: Mark;
  if (!left) mark = { readAt: await lastBefore(ctx, side, from) };
  else if (complete) {
    // The rest has been read meanwhile, or never existed.
    unread -= left;
    mark = { readAt: readTo };
  } else {
    mark = { readAt: 0, search: { from, left, readTo, gone } };
    await ctx.scheduler.runAfter(0, internal.messages.continueSearch, {
      memberId: side._id,
    });
  }
  await setMark(ctx, side._id, mark);
  if (unread !== side.unread)
    await ctx.db.patch("conversationMembers", side._id, { unread });
  return { ...mark, unread };
}

export const continueSearch = internalMutation({
  args: { memberId: v.id("conversationMembers") },
  returns: v.null(),
  handler: async (ctx, { memberId }) => {
    const side = await ctx.db.get("conversationMembers", memberId);
    const mark = await findMark(ctx, memberId);
    if (side && mark?.search) await searchMark(ctx, side, mark.search);
    return null;
  },
});

/**
 * Up to when a member with unread messages has read everything. In a chat from
 * before this was stored, it's worked out from the count: the unread ones are
 * the newest that many.
 */
async function readState(
  ctx: MutationCtx,
  side: Doc<"conversationMembers">,
): Promise<Mark & { unread: number }> {
  const mark = await findMark(ctx, side._id);
  if (mark)
    return { readAt: mark.readAt, search: mark.search, unread: side.unread };
  return await searchMark(ctx, side, {
    from: Infinity,
    left: side.unread,
    readTo: 0,
    gone: [],
  });
}

/** Marks everything received up to a time as read, in steps if it's a lot. */
async function readThrough(
  ctx: MutationCtx,
  side: Doc<"conversationMembers">,
  through: number,
) {
  if (!side.unread) return;
  const { search, ...state } = await readState(ctx, side);
  let { readAt, unread } = state;
  if (search && through < search.from) {
    // The search stops there, and takes off what it hasn't found by then.
    const readTo = Math.max(search.readTo, through);
    await setMark(ctx, side._id, { readAt, search: { ...search, readTo } });
    return;
  }
  if (search) {
    // All of those not found yet are older, so there's nothing left to find.
    unread -= search.left;
    readAt = await lastBefore(ctx, side, search.from);
  } else if (through <= readAt) return;
  const rows = await received(ctx, side, readAt, through).take(batch);
  for (const { _id } of rows)
    if (!(await isHidden(ctx, _id, side.profileId))) unread--;
  const complete = rows.length < batch;
  // The count and the mark move together, so messages that arrive or go before
  // the next step are counted right.
  await setMark(ctx, side._id, {
    readAt: complete ? through : rows.at(-1)!._creationTime,
  });
  await ctx.db.patch("conversationMembers", side._id, {
    unread: Math.max(unread, 0),
  });
  if (!complete)
    await ctx.scheduler.runAfter(0, internal.messages.continueReading, {
      memberId: side._id,
      through,
    });
}

export const continueReading = internalMutation({
  args: { memberId: v.id("conversationMembers"), through: v.number() },
  returns: v.null(),
  handler: async (ctx, { memberId, through }) => {
    const side = await ctx.db.get("conversationMembers", memberId);
    if (side) await readThrough(ctx, side, through);
    return null;
  },
});

const findSearch = (ctx: QueryCtx, memberId: Id<"conversationMembers">) =>
  ctx.db
    .query("previewSearches")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

/**
 * Replaces a member's preview, which is about to go, with the newest message
 * before it that they can still see. If they deleted very many in a row it
 * takes several steps, and the inbox shows the chat without a preview.
 */
async function findPreview(
  ctx: MutationCtx,
  side: Doc<"conversationMembers">,
  before: number,
) {
  const memberId = side._id;
  const search = await findSearch(ctx, memberId);
  const older = ctx.db
    .query("messages")
    .withIndex("by_conversation", (q) =>
      q.eq("conversationId", side.conversationId).lt("_creationTime", before),
    )
    .order("desc");
  let scanned = 0;
  // Nothing left, which the inbox skips until the next message.
  let changes: Partial<Doc<"conversationMembers">> = { lastMessageAt: -1 };
  for await (const { _id, _creationTime } of older) {
    if (!(await isHidden(ctx, _id, side.profileId))) {
      changes = { lastMessageId: _id, lastMessageAt: _creationTime };
      break;
    }
    if (++scanned < batch) continue;
    const state = {
      memberId,
      messageId: side.lastMessageId,
      before: _creationTime,
    };
    if (search) await ctx.db.replace("previewSearches", search._id, state);
    else await ctx.db.insert("previewSearches", state);
    await ctx.scheduler.runAfter(0, internal.messages.continuePreview, {
      memberId,
    });
    return;
  }
  if (search) await ctx.db.delete("previewSearches", search._id);
  await ctx.db.patch("conversationMembers", memberId, changes);
}

export const continuePreview = internalMutation({
  args: { memberId: v.id("conversationMembers") },
  returns: v.null(),
  handler: async (ctx, { memberId }) => {
    const search = await findSearch(ctx, memberId);
    if (!search) return null;
    const side = await ctx.db.get("conversationMembers", memberId);
    if (side?.lastMessageId === search.messageId)
      await findPreview(ctx, side, search.before);
    // A newer message has become the preview.
    else await ctx.db.delete("previewSearches", search._id);
    return null;
  },
});

/** Tells apart two messages sent with the same client ID, without the text. */
async function digestOf(
  { messageId, text, mediaIds, postId, storyId }: {
    messageId: Id<"messages">;
    text: string;
    mediaIds: Id<"media">[];
    postId?: Id<"posts">;
    storyId?: Id<"stories">;
  },
) {
  // Written like this for up to one photo since before there could be more.
  const photos = mediaIds.length > 1 ? mediaIds : (mediaIds[0] ?? false);
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    // The ID keeps equal messages from having equal digests.
    new TextEncoder().encode(
      JSON.stringify([
        messageId,
        photos,
        text,
        ...(postId ? [postId] : []),
        ...(storyId ? [{ storyId }] : []),
      ]),
    ),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** The digest of a message as it was sent, whatever has gone since. */
async function sentDigestOf(ctx: QueryCtx, message: Doc<"messages">) {
  const { _id: messageId, text } = message;
  const edit = await findEdit(ctx, messageId);
  if (edit) return edit.digest;
  const photos = await photosOf(ctx, message);
  const mediaIds = photos.map(({ mediaId }) => mediaId);
  const postId = (await findShared(ctx, messageId))?.postId;
  const storyId = (await findReplied(ctx, messageId))?.storyId;
  return await digestOf({ messageId, text, mediaIds, postId, storyId });
}

const inboxRow = v.object({
  person: profileView,
  // Empty without a photo while the next preview is being looked for.
  text: v.string(),
  photo: v.boolean(),
  photoCount: v.number(),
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
      .withIndex("by_recent", (q) =>
        // Negative once the member has deleted everything in it.
        q.eq("profileId", viewer._id).gte("lastMessageAt", 0),
      )
      .order("desc");
    const result = await (
      unreadOnly ? sides.filter((q) => q.gt(q.field("unread"), 0)) : sides
    ).paginate({ ...paginationOpts, maximumRowsRead: 500 });
    const { profile } = viewsFor(ctx, viewer._id);
    const rows = await Promise.all(
      result.page.map(async (side) => {
        const [person, newest, mutual] = await Promise.all([
          profile(side.otherId),
          ctx.db.get("messages", side.lastMessageId),
          areMutual(ctx, viewer._id, side.otherId),
        ]);
        const last =
          newest && !(await isHidden(ctx, newest._id, viewer._id))
            ? newest
            : null;
        // Without one, the next preview is still being looked for, or there's
        // nothing left.
        if (
          !last &&
          (await findSearch(ctx, side._id))?.messageId !== side.lastMessageId
        )
          return null;
        const photos = last ? await photosFor(ctx, last, viewer._id) : [];
        const rooms = mutual
          ? await presence.listUser(ctx, side.otherId, true, 1)
          : [];
        return (
          person && {
            person,
            text: last?.text ?? "",
            photo: photos.length > 0,
            photoCount: photos.length,
            outgoing: last?.senderId === viewer._id,
            createdAt: last?._creationTime ?? side.lastMessageAt,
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

const messageRow = v.object({
  id: v.id("messages"),
  outgoing: v.boolean(),
  text: v.string(),
  // The images come from `/chat-photos`, which checks membership.
  photos: v.array(v.object({ position: v.number(), ratio: v.number() })),
  // Whether it was sent with several, however many of them are left to see. It
  // never changes, so it doesn't tell what the other member deleted.
  batch: v.boolean(),
  // The first one, for phones that only know about one.
  photo: v.optional(v.object({ ratio: v.number() })),
  // Only when the message shares a post. Null once that isn't available.
  post: v.optional(v.union(sharedPostView, v.null())),
  // Only when the message replies to a story. Null once that isn't available.
  story: v.optional(v.union(repliedStoryView, v.null())),
  reactions: reactionsView,
  createdAt: v.number(),
  // Only on the viewer's own messages.
  clientId: v.optional(v.string()),
});

/** What a member can see of a page of messages from their conversation. */
async function rowsFor(
  ctx: QueryCtx,
  side: Doc<"conversationMembers">,
  page: Doc<"messages">[],
) {
  const hidden = await hiddenAmong(ctx, side, page);
  const { sharedPost, repliedStory } = viewsFor(ctx, side.profileId);
  const rows = await Promise.all(
    page.map(async (row) => {
      if (hidden.has(row._id)) return null;
      const outgoing = row.senderId === side.profileId;
      const visible = await photosFor(ctx, row, side.profileId);
      const photos = await Promise.all(
        visible.map(
          async ({ position, mediaId }) => {
            const media = await ctx.db.get("media", mediaId);
            const ratio = (media?.width ?? 1) / (media?.height ?? 1);
            return { position, ratio };
          },
        ),
      );
      const shared = row.mediaId ? null : await findShared(ctx, row._id);
      const replied =
        row.mediaId || shared ? null : await findReplied(ctx, row._id);
      return {
        id: row._id,
        outgoing,
        text: row.text,
        photos,
        batch: visible.length > 0 && (await isBatch(ctx, row)),
        photo: photos[0] && { ratio: photos[0].ratio },
        post: shared ? await sharedPost(shared.postId) : undefined,
        story: replied ? await repliedStory(replied.storyId) : undefined,
        reactions: await reactionsFor(ctx, row._id, side.profileId),
        createdAt: row._creationTime,
        clientId: outgoing ? row.clientId : undefined,
      };
    }),
  );
  return rows.filter((row) => row !== null);
}

/**
 * Newest first. Messages the member deleted are left out, so a page can come
 * back short, or even empty, before the last one.
 */
export const list = query({
  args: { profileId: v.string(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(messageRow),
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
    return { ...result, page: await rowsFor(ctx, side, result.page) };
  },
});

/**
 * The messages of a chat that have photos, going back from one message and
 * including it, or forward from after it. Without `from`, back from the newest.
 * Texts in between are skipped, so a page can come back empty before the last.
 */
export const photos = query({
  args: {
    profileId: v.string(),
    from: v.optional(v.string()),
    direction: v.union(v.literal("older"), v.literal("newer")),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(messageRow),
  handler: async (ctx, { profileId, from, direction, paginationOpts }) => {
    const viewer = await getViewer(ctx);
    const otherId = ctx.db.normalizeId("profiles", profileId);
    const side =
      viewer && otherId && (await findSide(ctx, viewer._id, otherId));
    if (!side) return nothing;
    let time = Infinity;
    if (from !== undefined) {
      const id = ctx.db.normalizeId("messages", from);
      // Deleting it must not move the others, so its time is kept.
      const start =
        id &&
        ((await ctx.db.get("messages", id)) ?? (await findDeleted(ctx, id)));
      if (!start || start.conversationId !== side.conversationId)
        return nothing;
      time = "sentAt" in start ? start.sentAt : start._creationTime;
    }
    const older = direction === "older";
    const result = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => {
        const all = q.eq("conversationId", side.conversationId);
        return older
          ? all.lte("_creationTime", time)
          : all.gt("_creationTime", time);
      })
      .order(older ? "desc" : "asc")
      .filter((q) => q.neq(q.field("mediaId"), undefined))
      .paginate({ ...paginationOpts, maximumRowsRead: photoScan });
    const rows = await rowsFor(ctx, side, result.page);
    return { ...result, page: rows.filter((row) => row.photos.length) };
  },
});

/** One photo, or the first, or null unless the caller can still see it. */
async function findPhoto(ctx: QueryCtx, messageId: string, position?: number) {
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
  const visible = await photosFor(ctx, message, viewer._id);
  const photo =
    position === undefined
      ? visible.at(0)
      : visible.find((photo) => photo.position === position);
  return photo ? await ctx.db.get("media", photo.mediaId) : null;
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
    position: v.optional(v.number()),
    size: v.union(v.literal("chat"), v.literal("chatThumbnail")),
  },
  returns: v.array(v.string()),
  handler: async (ctx, { messageId, position, size }) => {
    const media = await findPhoto(ctx, messageId, position);
    return media ? [await deliveryUrl(media, size)] : [];
  },
});

/** Starts the conversation on its first message. */
export const send = mutation({
  args: {
    to: v.id("profiles"),
    // May be empty when there is a photo.
    text: v.string(),
    mediaIds: v.optional(v.array(v.id("media"))),
    // From phones that only know about one photo.
    mediaId: v.optional(v.id("media")),
    // Shares a post, on its own: without a text or photos.
    postId: v.optional(v.id("posts")),
    // Replies to one of the recipient's stories, with only a text.
    storyId: v.optional(v.id("stories")),
    // Chosen by the phone, so a retried send can't arrive twice.
    clientId: v.string(),
  },
  returns: v.id("messages"),
  handler: async (ctx, { to, clientId, mediaId, postId, storyId, ...args }) => {
    const viewer = await requireViewer(ctx);
    const mediaIds = args.mediaIds ?? (mediaId ? [mediaId] : []);
    if (mediaIds.length > maxPhotos)
      throw new ConvexError(`You can send up to ${maxPhotos} photos at a time.`);
    if (new Set(mediaIds).size < mediaIds.length)
      throw new ConvexError("That photo can’t be used.");
    if (postId && (args.text.trim() || mediaIds.length))
      throw new ConvexError("Posts are shared in a message of their own.");
    if (storyId && (postId || mediaIds.length))
      throw new ConvexError("You can only reply to a story with text.");
    const delivered = await ctx.db
      .query("messages")
      .withIndex("by_sender_and_client", (q) =>
        q.eq("senderId", viewer._id).eq("clientId", clientId),
      )
      .unique();
    const text = postId ? sharedText : args.text.trim();
    if (delivered) {
      // Reporting success for a different message would silently lose it.
      const side = await findSide(ctx, viewer._id, to);
      const { _id: messageId } = delivered;
      if (
        delivered.conversationId !== side?.conversationId ||
        (await sentDigestOf(ctx, delivered)) !==
          (await digestOf({ messageId, text, mediaIds, postId, storyId }))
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
    if (deleted) {
      const side = await findSide(ctx, viewer._id, to);
      const { messageId, digest } = deleted;
      const same = digest
        ? digest ===
          (await digestOf({ messageId, text, mediaIds, postId, storyId }))
        : // From before digests, and before there could be several photos. Its
          // own photo went with it, so one that's still there is another.
          !postId &&
          !storyId &&
          mediaIds.length < 2 &&
          !(mediaIds[0] && (await ctx.db.get("media", mediaIds[0])));
      if (deleted.conversationId !== side?.conversationId || !same)
        throw new ConvexError("This message was already sent differently.");
      return messageId;
    }

    if (!text && !mediaIds.length) throw new ConvexError("Write a message first.");
    if (text.length > maxLength)
      throw new ConvexError("Keep messages under 2,000 characters.");
    if (!(await areMutual(ctx, viewer._id, to)))
      throw new ConvexError(
        "You can message each other once you both follow each other.",
      );
    if (postId && !(await ctx.db.get("posts", postId)))
      throw new ConvexError("This post is no longer available.");
    if (storyId) {
      const story = await findVisibleStory(ctx, viewer._id, storyId, Date.now());
      // The same answer for a story of someone else's as for one that's gone.
      if (story?.authorId !== to)
        throw new ConvexError("This story is no longer available.");
    }
    await limit(ctx, "message", viewer._id);
    const chosen = await Promise.all(
      mediaIds.map((id) => ctx.db.get("media", id)),
    );
    const gone = mediaIds.filter((_, i) => !chosen[i]);
    if (gone.length) throw photoExpired(gone);
    for (const [i, id] of mediaIds.entries()) {
      const media = chosen[i]!;
      if (
        media.ownerId !== viewer._id ||
        media.purpose !== "message" ||
        media.status !== "ready" ||
        !(await isFor(ctx, id, to))
      )
        throw new ConvexError("That photo can’t be used.");
      await attach(ctx, id);
    }

    const [mine, theirs] = await Promise.all([
      findSide(ctx, viewer._id, to),
      findSide(ctx, to, viewer._id),
    ]);
    // Nothing was unread, so everything up to the message before this one is read.
    if (theirs && !theirs.unread) {
      const previous = await received(ctx, theirs).order("desc").first();
      await setMark(ctx, theirs._id, { readAt: previous?._creationTime ?? 0 });
    }
    const conversationId =
      mine?.conversationId ?? (await ctx.db.insert("conversations", {}));
    const lastMessageId = await ctx.db.insert("messages", {
      conversationId,
      senderId: viewer._id,
      text,
      mediaId: mediaIds.at(0),
      clientId,
    });
    if (postId)
      await ctx.db.insert("sharedPosts", { messageId: lastMessageId, postId });
    if (storyId)
      await ctx.db.insert("storyReplies", { messageId: lastMessageId, storyId });
    for (const [position, id] of mediaIds.entries())
      if (position)
        await ctx.db.insert("messagePhotos", {
          messageId: lastMessageId,
          mediaId: id,
          position,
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
    else {
      const memberId = await ctx.db.insert("conversationMembers", {
        ...latest,
        conversationId,
        profileId: to,
        otherId: viewer._id,
        unread: 1,
      });
      await setMark(ctx, memberId, { readAt: 0 });
    }
    // Part of this transaction, so it happens once, and only if this is saved.
    await announce(ctx, lastMessageId, to);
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
  if (side.unread && message.senderId !== side.profileId) {
    const sentAt = message._creationTime;
    const { readAt, search, unread } = await readState(ctx, side);
    if (search && sentAt < search.from)
      // Whether it was unread turns out when the search gets there.
      await setMark(ctx, side._id, {
        readAt,
        search: { ...search, gone: [...search.gone, sentAt] },
      });
    else if (search || sentAt > readAt)
      await ctx.db.patch("conversationMembers", side._id, {
        unread: Math.max(unread - 1, 0),
      });
  }
  // Everything after the preview is already gone.
  if (side.lastMessageId === message._id)
    await findPreview(ctx, side, message._creationTime);
}

/** Deletes a message for one member. */
async function hide(
  ctx: MutationCtx,
  side: Doc<"conversationMembers">,
  message: Doc<"messages">,
) {
  await leaveOut(ctx, side, message);
  await ctx.db.insert("hiddenMessages", {
    messageId: message._id,
    profileId: side.profileId,
    conversationId: message.conversationId,
    sentAt: message._creationTime,
  });
}

/** Removes one photo from a message for both members, and its file with it. */
async function dropPhoto(
  ctx: MutationCtx,
  messageId: Id<"messages">,
  position: number,
) {
  const message = (await ctx.db.get("messages", messageId))!;
  const [first, ...rest] = await photosOf(ctx, message);
  const photo = [first, ...rest].find((photo) => photo.position === position)!;
  // The next one takes the place of the first.
  const next = photo === first ? rest.at(0) : undefined;
  const edit = await findEdit(ctx, messageId);
  const newFirst = (next ?? first).position;
  if (edit) await ctx.db.patch("photoEdits", edit._id, { first: newFirst });
  else
    await ctx.db.insert("photoEdits", {
      messageId,
      digest: await sentDigestOf(ctx, message),
      first: newFirst,
    });
  if (photo === first)
    await ctx.db.patch("messages", messageId, { mediaId: next?.mediaId });
  const leaves = (next ?? photo).position;
  const others = await ctx.db
    .query("messagePhotos")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .collect();
  for (const row of others)
    if (row.position === leaves) await ctx.db.delete("messagePhotos", row._id);
  const hides = await ctx.db
    .query("hiddenPhotos")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .collect();
  for (const row of hides)
    if (row.position === position) await ctx.db.delete("hiddenPhotos", row._id);
  await discardUnused(ctx, photo.mediaId);
}

/**
 * Finishes a deletion: photos that neither member can see any more are removed,
 * and a message with nothing left to show is deleted for whoever sees nothing.
 * A caption is something to show.
 */
async function tidy(ctx: MutationCtx, messageId: Id<"messages">) {
  const before = await ctx.db.get("messages", messageId);
  if (!before) return;
  const sides = await ctx.db
    .query("conversationMembers")
    .withIndex("by_conversation", (q) =>
      q.eq("conversationId", before.conversationId),
    )
    .collect();
  const views = await Promise.all(
    sides.map(async (side) => ({
      side,
      gone: await isHidden(ctx, messageId, side.profileId),
      hidden: await hiddenPhotosOf(ctx, messageId, side.profileId),
    })),
  );
  for (const { position } of await photosOf(ctx, before))
    if (views.every(({ gone, hidden }) => gone || hidden.has(position)))
      await dropPhoto(ctx, messageId, position);
  const message = (await ctx.db.get("messages", messageId))!;
  const left = await photosOf(ctx, message);
  const seesNothing = ({ gone, hidden }: (typeof views)[number]) =>
    gone || (!message.text && left.every(({ position }) => hidden.has(position)));
  if (views.every(seesNothing)) {
    await erase(ctx, message);
    return;
  }
  for (const view of views)
    if (!view.gone && seesNothing(view)) await hide(ctx, view.side, message);
}

/** Removes a message for both members, and its photos with it. */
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
  const photos = await photosOf(ctx, message);
  const digest = await sentDigestOf(ctx, message);
  const edit = await findEdit(ctx, messageId);
  if (edit) await ctx.db.delete("photoEdits", edit._id);
  const hiddenPhotos = await ctx.db
    .query("hiddenPhotos")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .collect();
  for (const { _id } of hiddenPhotos) await ctx.db.delete("hiddenPhotos", _id);
  const others = await ctx.db
    .query("messagePhotos")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .collect();
  for (const { _id } of others) await ctx.db.delete("messagePhotos", _id);
  await dropReactions(ctx, messageId);
  const shared = await findShared(ctx, messageId);
  if (shared) await ctx.db.delete("sharedPosts", shared._id);
  const replied = await findReplied(ctx, messageId);
  if (replied) await ctx.db.delete("storyReplies", replied._id);
  await ctx.db.delete("messages", messageId);
  await ctx.db.insert("deletedMessages", {
    messageId,
    conversationId,
    senderId,
    clientId,
    sentAt: message._creationTime,
    digest,
  });
  // Queued in the same transaction, and retried until Cloudinary confirms it.
  for (const { mediaId } of photos) await discardUnused(ctx, mediaId);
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
    await hide(ctx, side, message);
    // The other member may have deleted some of its photos.
    await tidy(ctx, id);
    return null;
  },
});

/**
 * Deletes one photo of a message for the caller, or for both members if they
 * sent it. The other photos and the caption stay. Repeating it is harmless.
 */
export const removePhoto = mutation({
  args: {
    id: v.id("messages"),
    position: v.number(),
    scope: v.union(v.literal("me"), v.literal("everyone")),
  },
  returns: v.null(),
  handler: async (ctx, { id, position, scope }) => {
    const viewer = await requireViewer(ctx);
    const message = await ctx.db.get("messages", id);
    const found = message ?? (await findDeleted(ctx, id));
    const side =
      found && (await findMember(ctx, found.conversationId, viewer._id));
    // The same answer whether it's someone else's or doesn't exist.
    if (!side) throw new ConvexError("That photo can’t be deleted.");
    if (scope === "everyone" && found.senderId !== viewer._id)
      throw new ConvexError(
        "Only the person who sent a photo can delete it for everyone.",
      );
    const photos = message ? await photosOf(ctx, message) : [];
    if (!photos.some((photo) => photo.position === position)) return null;
    if (scope === "everyone") await dropPhoto(ctx, id, position);
    else {
      if (await isHidden(ctx, id, viewer._id)) return null;
      const hidden = await hiddenPhotosOf(ctx, id, viewer._id);
      if (hidden.has(position)) return null;
      await ctx.db.insert("hiddenPhotos", {
        messageId: id,
        position,
        profileId: viewer._id,
      });
    }
    await tidy(ctx, id);
    return null;
  },
});

/** A message the caller can react to, and their reaction if they have one. */
async function findReacted(ctx: MutationCtx, id: Id<"messages">) {
  const viewer = await requireViewer(ctx);
  const message = await ctx.db.get("messages", id);
  const side =
    message && (await findMember(ctx, message.conversationId, viewer._id));
  // The same answer whether it's gone, someone else's, or never existed.
  if (!side || (await isHidden(ctx, id, viewer._id)))
    throw new ConvexError("This message is no longer available.");
  const mine = (await reactionsTo(ctx, id)).find(
    ({ profileId }) => profileId === viewer._id,
  );
  return { side, mine };
}

/**
 * Sets the caller's one reaction to a message, by the same rules as sending. It
 * isn't a message: previews, unread counts and notifications stay as they are.
 */
export const react = mutation({
  args: { id: v.id("messages"), emoji: emojiValidator },
  returns: v.null(),
  handler: async (ctx, { id, emoji }) => {
    const { side, mine } = await findReacted(ctx, id);
    if (mine?.emoji === emoji) return null;
    const { profileId, otherId } = side;
    if (!(await areMutual(ctx, profileId, otherId)))
      throw new ConvexError(
        "You can react to messages once you both follow each other.",
      );
    await limit(ctx, "reaction", profileId);
    if (mine) await ctx.db.patch("messageReactions", mine._id, { emoji });
    else
      await ctx.db.insert("messageReactions", {
        messageId: id,
        profileId,
        emoji,
      });
    return null;
  },
});

/**
 * Takes back the caller's reaction, also after an unfollow. Only the one that's
 * named: they may have chosen another since, on this phone or a different one,
 * and that one stays.
 */
export const unreact = mutation({
  args: { id: v.id("messages"), emoji: emojiValidator },
  returns: v.null(),
  handler: async (ctx, { id, emoji }) => {
    const { side, mine } = await findReacted(ctx, id);
    if (mine?.emoji !== emoji) return null;
    await limit(ctx, "reaction", side.profileId);
    await ctx.db.delete("messageReactions", mine._id);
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
    await readThrough(ctx, side, seenAt);
    return null;
  },
});
