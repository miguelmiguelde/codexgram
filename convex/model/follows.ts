import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export const findFollow = (
  ctx: QueryCtx,
  followerId: Id<"profiles">,
  followingId: Id<"profiles">,
) =>
  ctx.db
    .query("follows")
    .withIndex("by_pair", (q) =>
      q.eq("followerId", followerId).eq("followingId", followingId),
    )
    .unique();

/** Members can message each other only while both follow each other. */
export async function areMutual(
  ctx: QueryCtx,
  a: Id<"profiles">,
  b: Id<"profiles">,
) {
  if (a === b) return false;
  const [there, back] = await Promise.all([
    findFollow(ctx, a, b),
    findFollow(ctx, b, a),
  ]);
  return there !== null && back !== null;
}
