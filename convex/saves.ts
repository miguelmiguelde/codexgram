import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { limit } from "./model/limits";
import { findSave } from "./model/saves";
import { getViewer, requireViewer } from "./model/viewer";
import { postView, viewsFor } from "./model/views";

/** Sets the desired state, so a retried request can't flip it back. */
export const set = mutation({
  args: { postId: v.id("posts"), saved: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { postId, saved }) => {
    const viewer = await requireViewer(ctx);
    const existing = await findSave(ctx, viewer._id, postId);
    if (saved === (existing !== null)) return null;
    // A post that's gone can still be let go of.
    if (saved && !(await ctx.db.get("posts", postId)))
      throw new ConvexError("This post is no longer available.");
    await limit(ctx, "save", viewer._id);

    if (existing) await ctx.db.delete("savedPosts", existing._id);
    else await ctx.db.insert("savedPosts", { profileId: viewer._id, postId });
    return null;
  },
});

/**
 * The member's own saved posts, the last one saved first. Nobody else's can be
 * asked for. Posts that are gone are left out, so a page can come back short.
 */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(postView),
  handler: async (ctx, { paginationOpts }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return { page: [], isDone: true, continueCursor: "" };
    const result = await ctx.db
      .query("savedPosts")
      .withIndex("by_profile", (q) => q.eq("profileId", viewer._id))
      .order("desc")
      .paginate(paginationOpts);
    const rows = await Promise.all(
      result.page.map(({ postId }) => ctx.db.get("posts", postId)),
    );
    return {
      ...result,
      page: await viewsFor(ctx, viewer._id).posts(
        rows.filter((row) => row !== null),
      ),
    };
  },
});
