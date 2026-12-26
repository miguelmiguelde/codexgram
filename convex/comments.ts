import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { limit } from "./model/limits";
import { getViewer, requireViewer } from "./model/viewer";
import { profileView, viewsFor } from "./model/views";

const maxLength = 500;
const maxRows = 500;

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

/** Oldest first, with each comment's replies directly after it. */
export const list = query({
  args: { postId: v.string() },
  returns: v.array(
    v.object({
      id: v.id("comments"),
      author: profileView,
      text: v.string(),
      createdAt: v.number(),
      parentId: v.optional(v.id("comments")),
    }),
  ),
  handler: async (ctx, args) => {
    const viewer = await getViewer(ctx);
    const postId = ctx.db.normalizeId("posts", args.postId);
    if (!viewer || !postId) return [];
    const rows = (
      await ctx.db
        .query("comments")
        .withIndex("by_post", (q) => q.eq("postId", postId))
        .order("desc")
        .take(maxRows)
    ).reverse();

    const replies = new Map<Id<"comments">, Doc<"comments">[]>();
    for (const row of rows)
      if (row.parentId)
        replies.set(row.parentId, [...(replies.get(row.parentId) ?? []), row]);
    const { profile } = viewsFor(ctx, viewer._id);
    const ordered = rows
      .filter((row) => !row.parentId)
      .flatMap((row) => [row, ...(replies.get(row._id) ?? [])]);
    const views = await Promise.all(
      ordered.map(async (row) => {
        const author = await profile(row.authorId);
        return (
          author && {
            id: row._id,
            author,
            text: row.text,
            createdAt: row._creationTime,
            parentId: row.parentId,
          }
        );
      }),
    );
    return views.filter((view) => view !== null);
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
