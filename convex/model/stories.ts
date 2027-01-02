import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { findFollow } from "./follows";

/** Owners see their own stories, and followers those of who they follow. */
export const canSeeStories = async (
  ctx: QueryCtx,
  viewerId: Id<"profiles">,
  authorId: Id<"profiles">,
) =>
  viewerId === authorId || (await findFollow(ctx, viewerId, authorId)) !== null;

/**
 * Whether a story's time is up. Its row is removed at that moment, which is what
 * makes it go from phones that show it. This also holds if that runs late.
 */
export const isOver = ({ expiresAt }: Doc<"stories">, now: number) =>
  expiresAt <= now;

/** A story, if it's still there and the member may see it. */
export async function findVisibleStory(
  ctx: QueryCtx,
  viewerId: Id<"profiles">,
  id: Id<"stories">,
  now: number,
) {
  const story = await ctx.db.get("stories", id);
  if (!story || isOver(story, now)) return null;
  return (await canSeeStories(ctx, viewerId, story.authorId)) ? story : null;
}

/** A member's stories that can still be seen, by age. */
export const activeStories = (
  ctx: QueryCtx,
  authorId: Id<"profiles">,
  now: number,
  order: "asc" | "desc" = "asc",
) =>
  ctx.db
    .query("stories")
    .withIndex("by_author", (q) =>
      q.eq("authorId", authorId).gt("expiresAt", now),
    )
    .order(order);

export const findStoryView = (
  ctx: QueryCtx,
  storyId: Id<"stories">,
  profileId: Id<"profiles">,
) =>
  ctx.db
    .query("storyViews")
    .withIndex("by_story_and_profile", (q) =>
      q.eq("storyId", storyId).eq("profileId", profileId),
    )
    .unique();

export const findStoryLike = (
  ctx: QueryCtx,
  storyId: Id<"stories">,
  profileId: Id<"profiles">,
) =>
  ctx.db
    .query("storyLikes")
    .withIndex("by_story_and_profile", (q) =>
      q.eq("storyId", storyId).eq("profileId", profileId),
    )
    .unique();

export const findViewCount = (ctx: QueryCtx, storyId: Id<"stories">) =>
  ctx.db
    .query("storyViewCounts")
    .withIndex("by_story", (q) => q.eq("storyId", storyId))
    .unique();
