import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";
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
