import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/** This member's like of a comment or reply. */
export const findLike = (
  ctx: QueryCtx,
  commentId: Id<"comments">,
  profileId: Id<"profiles">,
) =>
  ctx.db
    .query("commentLikes")
    .withIndex("by_comment_and_profile", (q) =>
      q.eq("commentId", commentId).eq("profileId", profileId),
    )
    .unique();

const findCount = (ctx: QueryCtx, commentId: Id<"comments">) =>
  ctx.db
    .query("commentLikeCounts")
    .withIndex("by_comment", (q) => q.eq("commentId", commentId))
    .unique();

/** How many like a comment, and whether this member does. */
export async function likesOf(
  ctx: QueryCtx,
  commentId: Id<"comments">,
  viewerId: Id<"profiles">,
) {
  const count = await findCount(ctx, commentId);
  // Most comments have none, which saves looking for the member's own.
  if (!count) return { likes: 0, liked: false };
  const like = await findLike(ctx, commentId, viewerId);
  return { likes: count.likes, liked: like !== null };
}

/** Keeps the count in step. Without likes there's no row. */
export async function changeCount(
  ctx: MutationCtx,
  commentId: Id<"comments">,
  change: 1 | -1,
) {
  const count = await findCount(ctx, commentId);
  const likes = (count?.likes ?? 0) + change;
  if (!count) await ctx.db.insert("commentLikeCounts", { commentId, likes });
  else if (likes > 0)
    await ctx.db.patch("commentLikeCounts", count._id, { likes });
  else await ctx.db.delete("commentLikeCounts", count._id);
}

/**
 * Removes the count of a comment that's gone, and up to `most` of its likes.
 * Returns how many of those there were. When it's `most`, there may be more.
 */
export async function dropLikes(
  ctx: MutationCtx,
  commentId: Id<"comments">,
  most: number,
) {
  const count = await findCount(ctx, commentId);
  if (count) await ctx.db.delete("commentLikeCounts", count._id);
  const rows = await ctx.db
    .query("commentLikes")
    .withIndex("by_comment_and_profile", (q) => q.eq("commentId", commentId))
    .take(most);
  for (const row of rows) await ctx.db.delete("commentLikes", row._id);
  return rows.length;
}
