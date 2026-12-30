import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation } from "./_generated/server";
import { changeCount, dropLikes, findLike } from "./model/commentLikes";
import { limit } from "./model/limits";
import { requireViewer } from "./model/viewer";

/** Sets the desired state, so a retried request can't flip it back. */
export const set = mutation({
  args: { postId: v.id("posts"), liked: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { postId, liked }) => {
    const viewer = await requireViewer(ctx);
    const post = await ctx.db.get("posts", postId);
    if (!post) throw new ConvexError("This post is no longer available.");
    const existing = await ctx.db
      .query("likes")
      .withIndex("by_post_and_profile", (q) =>
        q.eq("postId", postId).eq("profileId", viewer._id),
      )
      .unique();
    if (liked === (existing !== null)) return null;
    await limit(ctx, "like", viewer._id);

    if (existing) await ctx.db.delete("likes", existing._id);
    else await ctx.db.insert("likes", { postId, profileId: viewer._id });
    await ctx.db.patch("posts", postId, {
      likeCount: post.likeCount + (liked ? 1 : -1),
    });
    return null;
  },
});

/** The same for a comment or a reply. */
export const setForComment = mutation({
  args: { commentId: v.id("comments"), liked: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { commentId, liked }) => {
    const viewer = await requireViewer(ctx);
    const comment = await ctx.db.get("comments", commentId);
    // A deleted one can still be there without its text, or until its post's
    // cleanup gets to it.
    if (!comment?.text || !(await ctx.db.get("posts", comment.postId)))
      throw new ConvexError("This comment is no longer available.");
    const existing = await findLike(ctx, commentId, viewer._id);
    if (liked === (existing !== null)) return null;
    await limit(ctx, "commentLike", viewer._id);

    if (existing) await ctx.db.delete("commentLikes", existing._id);
    else
      await ctx.db.insert("commentLikes", { commentId, profileId: viewer._id });
    await changeCount(ctx, commentId, liked ? 1 : -1);
    return null;
  },
});

/** Clears a deleted comment's likes in batches. */
export const purgeComment = internalMutation({
  args: { commentId: v.id("comments") },
  returns: v.null(),
  handler: async (ctx, { commentId }) => {
    const batch = 500;
    if ((await dropLikes(ctx, commentId, batch)) === batch)
      await ctx.scheduler.runAfter(0, internal.likes.purgeComment, {
        commentId,
      });
    return null;
  },
});
