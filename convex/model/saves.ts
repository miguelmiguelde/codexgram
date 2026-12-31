import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** This member's bookmark of a post. */
export const findSave = (
  ctx: QueryCtx,
  profileId: Id<"profiles">,
  postId: Id<"posts">,
) =>
  ctx.db
    .query("savedPosts")
    .withIndex("by_profile_and_post", (q) =>
      q.eq("profileId", profileId).eq("postId", postId),
    )
    .unique();
