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
import { attach, discardUnused, photoPlaces } from "./media";
import { videoDeliveryUrl } from "./model/cloudinary";
import { photoExpired } from "./model/errors";
import { areMutual } from "./model/follows";
import { limit, maxFollowing } from "./model/limits";
import { maxStories, storyLifetime } from "./model/photos";
import {
  activeStories,
  canSeeStories,
  findStoryLike,
  findStoryView,
  findViewCount,
  findVisibleStory,
  isOver,
} from "./model/stories";
import { findVideo } from "./model/videos";
import { getViewer, requireViewer } from "./model/viewer";
import { profileView, videoView, viewsFor } from "./model/views";

// Convex allows 4,096 index ranges in one query. Looking for stories takes 1 for
// each followed member, and showing those who have any up to 4 more.
const maxPeople = 200;

/**
 * Who has stories now: the member, and those they follow, with the ones they
 * haven't seen first. Null before they have a profile.
 */
export const strip = query({
  args: {},
  returns: v.union(
    v.object({
      /** How many the member has themselves. */
      own: v.number(),
      // The server can be late to say that a story is over, so phones are told
      // beforehand, and keep to it themselves.
      /** When each of those ends. */
      ownEnds: v.array(v.number()),
      people: v.array(
        v.object({
          profile: profileView,
          /** Whether any of their stories hasn't been seen. */
          unseen: v.boolean(),
          /** When the last of their stories ends. */
          endsAt: v.number(),
          /** The same for those that haven't been seen. Null without any. */
          unseenEndsAt: v.union(v.number(), v.null()),
        }),
      ),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return null;
    const now = Date.now();
    const [own, follows] = await Promise.all([
      activeStories(ctx, viewer._id, now).take(maxStories),
      ctx.db
        .query("follows")
        .withIndex("by_follower", (q) => q.eq("followerId", viewer._id))
        .order("desc")
        .take(maxFollowing),
    ]);
    const newest = await Promise.all(
      follows.map(({ followingId }) =>
        activeStories(ctx, followingId, now, "desc").first(),
      ),
    );
    const views = viewsFor(ctx, viewer._id);
    const people = await Promise.all(
      newest
        .filter((story) => story !== null)
        .sort((a, b) => b._creationTime - a._creationTime)
        .slice(0, maxPeople)
        .map(async ({ authorId }) => {
          const [profile, stories, seen] = await Promise.all([
            views.profile(authorId),
            activeStories(ctx, authorId, now).take(maxStories),
            ctx.db
              .query("storyViews")
              .withIndex("by_profile_and_author", (q) =>
                q.eq("profileId", viewer._id).eq("authorId", authorId),
              )
              .order("desc")
              // Those of stories that went a moment ago can still be there.
              .take(2 * maxStories),
          ]);
          const ids = new Set(seen.map(({ storyId }) => storyId));
          const ends = (rows: Doc<"stories">[]) =>
            Math.max(...rows.map(({ expiresAt }) => expiresAt));
          const unseen = stories.filter(({ _id }) => !ids.has(_id));
          return (
            profile && {
              profile,
              unseen: unseen.length > 0,
              endsAt: ends(stories),
              unseenEndsAt: unseen.length ? ends(unseen) : null,
            }
          );
        }),
    );
    const shown = people.filter((one) => one !== null);
    return {
      own: own.length,
      ownEnds: own.map(({ expiresAt }) => expiresAt),
      people: [
        ...shown.filter(({ unseen }) => unseen),
        ...shown.filter(({ unseen }) => !unseen),
      ],
    };
  },
});

/**
 * One member's stories, oldest first. Null if they have none that the caller may
 * see, which doesn't say why.
 */
export const byAuthor = query({
  // Comes from a route, so it may not be a valid ID.
  args: { authorId: v.string() },
  returns: v.union(
    v.object({
      author: profileView,
      /**
       * Whether this member can reply right now, by the same rule as messages.
       * Left out for their own.
       */
      canReply: v.optional(v.boolean()),
      stories: v.array(
        v.object({
          id: v.id("stories"),
          photo: v.string(),
          /** Only there for a video. `photo` is its first frame then. */
          video: v.optional(videoView),
          createdAt: v.number(),
          expiresAt: v.number(),
          /** By this member. Always true for their own. */
          seen: v.boolean(),
          /** How many have seen it. Only told to its owner. */
          views: v.optional(v.number()),
          /** Whether this member likes it. Left out for their own. */
          liked: v.optional(v.boolean()),
        }),
      ),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const viewer = await getViewer(ctx);
    const authorId = ctx.db.normalizeId("profiles", args.authorId);
    if (!viewer || !authorId) return null;
    if (!(await canSeeStories(ctx, viewer._id, authorId))) return null;
    const own = authorId === viewer._id;
    const [author, rows] = await Promise.all([
      viewsFor(ctx, viewer._id).profile(authorId),
      activeStories(ctx, authorId, Date.now()).take(maxStories),
    ]);
    if (!author || !rows.length) return null;
    const stories = await Promise.all(
      rows.map(async ({ _id, _creationTime, mediaId, expiresAt }) => {
        const video = await findVideo(ctx, mediaId);
        return {
          id: _id,
          photo: `/story-photos/${_id}/full`,
          ...(video && {
            video: {
              path: `/story-videos/${_id}`,
              duration: video.duration ?? 0,
            },
          }),
          createdAt: _creationTime,
          expiresAt,
          seen: own || (await findStoryView(ctx, _id, viewer._id)) !== null,
          ...(own && { views: (await findViewCount(ctx, _id))?.views ?? 0 }),
          ...(!own && {
            liked: (await findStoryLike(ctx, _id, viewer._id)) !== null,
          }),
        };
      }),
    );
    return {
      author,
      ...(!own && { canReply: await areMutual(ctx, viewer._id, authorId) }),
      stories,
    };
  },
});

/**
 * Who has seen a story, the latest first, and which of them like it. Nobody but
 * its owner is told.
 */
export const viewers = query({
  args: { id: v.id("stories"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      profile: profileView,
      viewedAt: v.number(),
      liked: v.boolean(),
    }),
  ),
  handler: async (ctx, { id, paginationOpts }) => {
    const viewer = await getViewer(ctx);
    const story = viewer && (await ctx.db.get("stories", id));
    if (!story || story.authorId !== viewer._id || isOver(story, Date.now()))
      return { page: [], isDone: true, continueCursor: "" };
    const result = await ctx.db
      .query("storyViews")
      .withIndex("by_story", (q) => q.eq("storyId", id))
      .order("desc")
      .paginate(paginationOpts);
    const { profile } = viewsFor(ctx, viewer._id);
    const page = await Promise.all(
      result.page.map(async ({ profileId, _creationTime }) => ({
        profile: await profile(profileId),
        viewedAt: _creationTime,
        liked: (await findStoryLike(ctx, id, profileId)) !== null,
      })),
    );
    return {
      ...result,
      page: page.flatMap(({ profile, ...rest }) =>
        profile ? [{ profile, ...rest }] : [],
      ),
    };
  },
});

/**
 * Publishes a verified photo or video for a day. A phone that doesn't know whether that
 * worked asks again with the same `clientId`, which never makes a second story,
 * not even with another copy of it or after the first was deleted.
 */
export const publish = mutation({
  args: { mediaId: v.id("media"), clientId: v.string() },
  returns: v.null(),
  handler: async (ctx, { mediaId, clientId }) => {
    const viewer = await requireViewer(ctx);
    if (!clientId || clientId.length > 100)
      throw new ConvexError("Couldn’t share your story. Please try again.");
    const media = await ctx.db.get("media", mediaId);
    if (media && (media.ownerId !== viewer._id || media.purpose !== "post"))
      throw new ConvexError("That photo can’t be used.");
    if (await wasPublished(ctx, viewer._id, clientId)) {
      // The copy that was uploaded again isn't needed.
      if (media) await discardUnused(ctx, mediaId);
      return null;
    }
    if (!media) throw photoExpired();
    if (media.status === "attached")
      throw new ConvexError("That photo can’t be used.");
    if (media.status !== "ready")
      throw new ConvexError(
        `The ${(await findVideo(ctx, mediaId)) ? "video" : "photo"} didn’t finish uploading.`,
      );
    const now = Date.now();
    const active = await activeStories(ctx, viewer._id, now).take(maxStories);
    if (active.length >= maxStories)
      throw new ConvexError(
        `You can have up to ${maxStories} stories at a time. Delete one, or wait until the oldest is a day old.`,
      );

    await attach(ctx, mediaId);
    const expiresAt = now + storyLifetime;
    const id = await ctx.db.insert("stories", {
      authorId: viewer._id,
      mediaId,
      clientId,
      expiresAt,
    });
    await ctx.scheduler.runAt(expiresAt, internal.stories.expire, { id });
    return null;
  },
});

async function wasPublished(
  ctx: MutationCtx,
  authorId: Id<"profiles">,
  clientId: string,
) {
  const [story, deleted] = await Promise.all([
    ctx.db
      .query("stories")
      .withIndex("by_author_and_client", (q) =>
        q.eq("authorId", authorId).eq("clientId", clientId),
      )
      .first(),
    ctx.db
      .query("deletedStories")
      .withIndex("by_author_and_client", (q) =>
        q.eq("authorId", authorId).eq("clientId", clientId),
      )
      .first(),
  ]);
  return !!story || !!deleted;
}

/**
 * Notes that the member has seen a story, once. Does nothing for one that's gone
 * or that they may not see, as there's nothing they could do about it.
 */
export const view = mutation({
  args: { id: v.id("stories") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const viewer = await requireViewer(ctx);
    const story = await ctx.db.get("stories", id);
    if (!story || isOver(story, Date.now())) return null;
    const { authorId } = story;
    if (authorId === viewer._id) return null;
    if (!(await canSeeStories(ctx, viewer._id, authorId))) return null;
    await noteView(ctx, story, viewer._id);
    return null;
  },
});

async function noteView(
  ctx: MutationCtx,
  { _id: storyId, authorId }: Doc<"stories">,
  profileId: Id<"profiles">,
) {
  if (await findStoryView(ctx, storyId, profileId)) return;
  await limit(ctx, "storyView", profileId);
  await ctx.db.insert("storyViews", { storyId, authorId, profileId });
  const count = await findViewCount(ctx, storyId);
  if (count)
    await ctx.db.patch("storyViewCounts", count._id, {
      views: count.views + 1,
    });
  else await ctx.db.insert("storyViewCounts", { storyId, views: 1 });
}

/** Likes someone else's story, or takes that back. Repeating it is harmless. */
export const setLike = mutation({
  args: { id: v.id("stories"), liked: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { id, liked }) => {
    const viewer = await requireViewer(ctx);
    const story = await findVisibleStory(ctx, viewer._id, id, Date.now());
    // The same answer whether it's gone or not for them to see.
    if (!story) throw new ConvexError("This story is no longer available.");
    if (story.authorId === viewer._id)
      throw new ConvexError("You can’t like your own story.");
    const like = await findStoryLike(ctx, id, viewer._id);
    if (liked === (like !== null)) return null;
    await limit(ctx, "storyLike", viewer._id);
    if (like) await ctx.db.delete("storyLikes", like._id);
    else {
      await ctx.db.insert("storyLikes", { storyId: id, profileId: viewer._id });
      // The owner finds likes among the views, and one can get here first.
      await noteView(ctx, story, viewer._id);
    }
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("stories") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const viewer = await requireViewer(ctx);
    const story = await ctx.db.get("stories", id);
    if (!story) return null;
    const { authorId, clientId, expiresAt } = story;
    if (authorId !== viewer._id)
      throw new ConvexError("You can only delete your own stories.");
    await ctx.db.insert("deletedStories", { authorId, clientId, expiresAt });
    await end(ctx, story);
    return null;
  },
});

/** Removes a story and its photo or video now, and its views and likes in batches. */
async function end(ctx: MutationCtx, { _id, mediaId }: Doc<"stories">) {
  await ctx.db.delete("stories", _id);
  const count = await findViewCount(ctx, _id);
  if (count) await ctx.db.delete("storyViewCounts", count._id);
  await discardUnused(ctx, mediaId);
  await ctx.scheduler.runAfter(0, internal.stories.purge, { id: _id });
}

export const purge = internalMutation({
  args: { id: v.id("stories") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const batch = 200;
    const rows = await ctx.db
      .query("storyViews")
      .withIndex("by_story", (q) => q.eq("storyId", id))
      .take(batch);
    const likes = await ctx.db
      .query("storyLikes")
      .withIndex("by_story_and_profile", (q) => q.eq("storyId", id))
      .take(batch);
    for (const { _id } of rows) await ctx.db.delete("storyViews", _id);
    for (const { _id } of likes) await ctx.db.delete("storyLikes", _id);
    if (rows.length === batch || likes.length === batch)
      await ctx.scheduler.runAfter(0, internal.stories.purge, { id });
    return null;
  },
});

/** Runs the moment a story's time is up. */
export const expire = internalMutation({
  args: { id: v.id("stories") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const story = await ctx.db.get("stories", id);
    if (story && isOver(story, Date.now())) await end(ctx, story);
    return null;
  },
});

/**
 * Removes stories whose own `expire` was lost, and what's kept of deleted ones
 * once they would have expired. Runs every half hour.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const batch = 50;
    const now = Date.now();
    const [stories, deleted] = await Promise.all([
      ctx.db
        .query("stories")
        .withIndex("by_expiry", (q) => q.lte("expiresAt", now))
        .take(batch),
      ctx.db
        .query("deletedStories")
        .withIndex("by_expiry", (q) => q.lte("expiresAt", now))
        .take(batch),
    ]);
    for (const story of stories) await end(ctx, story);
    for (const { _id } of deleted) await ctx.db.delete("deletedStories", _id);
    if (stories.length === batch || deleted.length === batch)
      await ctx.scheduler.runAfter(0, internal.stories.sweep, {});
    return null;
  },
});

/**
 * Where to look for a story's photo, in order. Empty unless the caller may see
 * it right now. `now` is given, as a query's own clock can lag behind.
 */
export const photoUrl = internalQuery({
  // The ID comes from a URL, so it may not be a valid one.
  args: { id: v.string(), now: v.number() },
  returns: v.array(v.string()),
  handler: async (ctx, { id, now }) => {
    const media = await findShown(ctx, id, now);
    return media ? await photoPlaces(ctx, media, "full") : [];
  },
});

/** Where a story's video is, or null. By the same rules as `photoUrl`. */
export const videoUrl = internalQuery({
  args: { id: v.string(), now: v.number() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { id, now }) => {
    const media = await findShown(ctx, id, now);
    return media && (await findVideo(ctx, media._id))
      ? await videoDeliveryUrl(media._id, media.version, "playback")
      : null;
  },
});

/** What a story shows, if the caller may see it. */
async function findShown(ctx: QueryCtx, storyId: string, now: number) {
  const viewer = await getViewer(ctx);
  const id = ctx.db.normalizeId("stories", storyId);
  const story =
    viewer && id && (await findVisibleStory(ctx, viewer._id, id, now));
  return story ? await ctx.db.get("media", story.mediaId) : null;
}
