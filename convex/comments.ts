import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { dropLikes, likesOf } from "./model/commentLikes";
import { limit } from "./model/limits";
import { getViewer, requireViewer } from "./model/viewer";
import { profileView, viewsFor } from "./model/views";

const maxLength = 500;
const inlineReplies = 10;
const nothing = { page: [], isDone: true, continueCursor: "" };

function clean(value: string) {
  const text = value.trim();
  if (!text) throw new ConvexError("Write a comment first.");
  if (text.length > maxLength)
    throw new ConvexError("Keep comments under 500 characters.");
  return text;
}

async function requireOwn(ctx: MutationCtx, id: Id<"comments">) {
  const viewer = await requireViewer(ctx);
  const comment = await ctx.db.get("comments", id);
  if (!comment || !comment.text || comment.authorId !== viewer._id)
    throw new ConvexError("This comment can’t be changed.");
  return comment;
}

const commentView = v.object({
  id: v.id("comments"),
  author: profileView,
  // Empty for a deleted comment that still has replies.
  text: v.string(),
  createdAt: v.number(),
  parentId: v.optional(v.id("comments")),
  likes: v.number(),
  liked: v.boolean(),
});

function commentsFor(ctx: QueryCtx, viewerId: Id<"profiles">) {
  const { profile } = viewsFor(ctx, viewerId);
  return async (rows: Doc<"comments">[]) => {
    const views = await Promise.all(
      rows.map(async (row) => {
        const [author, likes] = await Promise.all([
          profile(row.authorId),
          row.text
            ? likesOf(ctx, row._id, viewerId)
            : { likes: 0, liked: false },
        ]);
        return (
          author && {
            id: row._id,
            author,
            text: row.text,
            createdAt: row._creationTime,
            parentId: row.parentId,
            ...likes,
          }
        );
      }),
    );
    return views.filter((view) => view !== null);
  };
}

/**
 * Comments without a parent, newest first, each with its latest replies. The
 * phone shows both oldest first and loads earlier ones on request, so a new
 * comment is always on screen however long the thread is.
 */
export const list = query({
  args: { postId: v.string(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      ...commentView.fields,
      replies: v.array(commentView),
      // There are more replies before these. `replies` pages through them all.
      hasEarlier: v.boolean(),
    }),
  ),
  handler: async (ctx, { paginationOpts, ...args }) => {
    const viewer = await getViewer(ctx);
    const postId = ctx.db.normalizeId("posts", args.postId);
    // A deleted post's comments are still being cleaned up for a moment.
    if (!viewer || !postId || !(await ctx.db.get("posts", postId)))
      return nothing;
    const result = await ctx.db
      .query("comments")
      .withIndex("by_thread", (q) =>
        q.eq("postId", postId).eq("parentId", undefined),
      )
      .order("desc")
      .paginate(paginationOpts);
    const view = commentsFor(ctx, viewer._id);
    const threads = await Promise.all(
      result.page.map(async (row) => {
        const [root] = await view([row]);
        if (!root) return null;
        const replies = await ctx.db
          .query("comments")
          .withIndex("by_parent", (q) => q.eq("parentId", row._id))
          .order("desc")
          .take(inlineReplies + 1);
        return {
          ...root,
          replies: await view(replies.slice(0, inlineReplies)),
          hasEarlier: replies.length > inlineReplies,
        };
      }),
    );
    return { ...result, page: threads.filter((thread) => thread !== null) };
  },
});

/** All replies to one comment, newest first. */
export const replies = query({
  args: { parentId: v.id("comments"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(commentView),
  handler: async (ctx, { parentId, paginationOpts }) => {
    const viewer = await getViewer(ctx);
    const parent = await ctx.db.get("comments", parentId);
    if (!viewer || !parent || !(await ctx.db.get("posts", parent.postId)))
      return nothing;
    const result = await ctx.db
      .query("comments")
      .withIndex("by_parent", (q) => q.eq("parentId", parentId))
      .order("desc")
      .paginate(paginationOpts);
    return { ...result, page: await commentsFor(ctx, viewer._id)(result.page) };
  },
});

export const add = mutation({
  args: {
    postId: v.id("posts"),
    text: v.string(),
    replyTo: v.optional(v.id("comments")),
  },
  returns: v.id("comments"),
  handler: async (ctx, { postId, replyTo, ...args }) => {
    const viewer = await requireViewer(ctx);
    const text = clean(args.text);
    const post = await ctx.db.get("posts", postId);
    if (!post) throw new ConvexError("This post is no longer available.");
    let parentId: Id<"comments"> | undefined;
    if (replyTo) {
      const target = await ctx.db.get("comments", replyTo);
      if (!target?.text || target.postId !== postId)
        throw new ConvexError("That comment was deleted.");
      // Threads are one level deep, so a reply to a reply joins its thread.
      parentId = target.parentId ?? target._id;
    }
    await limit(ctx, "comment", viewer._id);
    const id = await ctx.db.insert("comments", {
      postId,
      authorId: viewer._id,
      text,
      parentId,
    });
    await ctx.db.patch("posts", postId, {
      commentCount: post.commentCount + 1,
    });
    return id;
  },
});

export const edit = mutation({
  args: { id: v.id("comments"), text: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const comment = await requireOwn(ctx, args.id);
    if (!(await ctx.db.get("posts", comment.postId)))
      throw new ConvexError("This post is no longer available.");
    await ctx.db.patch("comments", comment._id, { text: clean(args.text) });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("comments") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const comment = await requireOwn(ctx, id);
    const reply = (parentId: Id<"comments">) =>
      ctx.db
        .query("comments")
        .withIndex("by_parent", (q) => q.eq("parentId", parentId))
        .first();

    if (await reply(id)) await ctx.db.patch("comments", id, { text: "" });
    else await ctx.db.delete("comments", id);

    const batch = 100;
    if ((await dropLikes(ctx, id, batch)) === batch)
      await ctx.scheduler.runAfter(0, internal.likes.purgeComment, {
        commentId: id,
      });

    // A deleted comment goes away along with its last reply.
    if (comment.parentId) {
      const parent = await ctx.db.get("comments", comment.parentId);
      if (parent && !parent.text && !(await reply(parent._id)))
        await ctx.db.delete("comments", parent._id);
    }
    const post = await ctx.db.get("posts", comment.postId);
    if (post)
      await ctx.db.patch("posts", post._id, {
        commentCount: post.commentCount - 1,
      });
    return null;
  },
});
