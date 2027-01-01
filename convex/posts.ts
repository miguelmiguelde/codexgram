import { mergedStream, stream } from "convex-helpers/server/stream";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { attach, discardUnused } from "./media";
import { photoExpired } from "./model/errors";
import { dropLikes } from "./model/commentLikes";
import { findFollow } from "./model/follows";
import { maxFollowing } from "./model/limits";
import { findVideo } from "./model/videos";
import { getViewer, requireViewer } from "./model/viewer";
import { postView, viewsFor } from "./model/views";
import schema from "./schema";

const maxCaption = 500;
// Convex allows 4,096 index ranges in one query. Showing a post takes up to 6:
// its author, whether they're followed, its photo, whether that's a video, and
// the viewer's like and bookmark. Merging takes 3 for each account when a page
// has a start and an end, so 1,001 accounts leave room for about 180 posts.
const maxMerged = 100;
// How many posts one page may look through for someone who follows very many.
// That takes 1 each on top, for up to twice as many posts.
const maxScanned = 285;
const nothing = { page: [], isDone: true, continueCursor: "" };

/** The member's own posts and those of accounts they follow, newest first. */
export const feed = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(postView),
  handler: async (ctx, { paginationOpts }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return nothing;
    const follows = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q) => q.eq("followerId", viewer._id))
      .order("desc")
      .take(maxFollowing + 1);
    // Set on pages that are already on a phone. They grow with new posts.
    const { endCursor } = paginationOpts;
    let result;
    if (follows.length <= maxFollowing) {
      const authors = [viewer._id, ...follows.map((row) => row.followingId)];
      result = await mergedStream(
        authors.map((id) =>
          stream(ctx.db, schema)
            .query("posts")
            .withIndex("by_author", (q) => q.eq("authorId", id))
            .order("desc"),
        ),
        ["_creationTime"],
      ).paginate({ ...paginationOpts, maximumRowsRead: maxMerged });
    } else {
      // Follows from before the limit are too many to merge, so this goes
      // through everyone's posts instead. A page can come back short, or empty
      // with more after it.
      const known = new Map<Id<"profiles">, boolean>([[viewer._id, true]]);
      result = await stream(ctx.db, schema)
        .query("posts")
        .order("desc")
        .filterWith(async ({ authorId }) => {
          let shown = known.get(authorId);
          if (shown === undefined) {
            shown = (await findFollow(ctx, viewer._id, authorId)) !== null;
            known.set(authorId, shown);
          }
          return shown;
        })
        .paginate({
          ...paginationOpts,
          // A page that's already on a phone has room to grow.
          maximumRowsRead: endCursor ? 2 * maxScanned : maxScanned,
        });
    }
    // The helper asks for a split whenever it reaches the limit. A page that got
    // to its end doesn't need one, and if its only post is the last one it read,
    // the phone would split it at that end over and over.
    if (
      result.pageStatus === "SplitRequired" &&
      (!endCursor || result.continueCursor === endCursor)
    )
      result = { ...result, pageStatus: undefined, splitCursor: undefined };
    // One that didn't is split up to where it ends, not to where this stopped
    // reading, or the posts between the two would be missing.
    else if (endCursor) result = { ...result, continueCursor: endCursor };
    return {
      ...result,
      page: await viewsFor(ctx, viewer._id).posts(result.page),
    };
  },
});

export const explore = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(postView),
  handler: async (ctx, { paginationOpts }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return nothing;
    const result = await ctx.db
      .query("posts")
      .order("desc")
      .paginate(paginationOpts);
    return {
      ...result,
      page: await viewsFor(ctx, viewer._id).posts(result.page),
    };
  },
});

export const byAuthor = query({
  args: {
    // Comes from a route, so it may not be a valid ID.
    authorId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(postView),
  handler: async (ctx, { paginationOpts, ...args }) => {
    const viewer = await getViewer(ctx);
    const authorId = ctx.db.normalizeId("profiles", args.authorId);
    if (!viewer || !authorId) return nothing;
    const result = await ctx.db
      .query("posts")
      .withIndex("by_author", (q) => q.eq("authorId", authorId))
      .order("desc")
      .paginate(paginationOpts);
    return {
      ...result,
      page: await viewsFor(ctx, viewer._id).posts(result.page),
    };
  },
});

export const get = query({
  // Comes from a route, so it may not be a valid ID.
  args: { id: v.string() },
  returns: v.union(postView, v.null()),
  handler: async (ctx, args) => {
    const viewer = await getViewer(ctx);
    const id = ctx.db.normalizeId("posts", args.id);
    const post = viewer && id && (await ctx.db.get("posts", id));
    return post ? await viewsFor(ctx, viewer._id).post(post) : null;
  },
});

/** Publishes a verified photo or video. Repeating the call returns the same post. */
export const create = mutation({
  args: { mediaId: v.id("media"), caption: v.string() },
  returns: v.id("posts"),
  handler: async (ctx, args) => {
    const viewer = await requireViewer(ctx);
    const caption = args.caption.trim();
    if (caption.length > maxCaption)
      throw new ConvexError("Keep captions under 500 characters.");
    const media = await ctx.db.get("media", args.mediaId);
    if (!media) throw photoExpired();
    if (media.ownerId !== viewer._id || media.purpose !== "post")
      throw new ConvexError("That photo can’t be used.");
    const video = await findVideo(ctx, media._id);
    const existing = await ctx.db
      .query("posts")
      .withIndex("by_media", (q) => q.eq("mediaId", media._id))
      .unique();
    if (existing) return existing._id;
    if (media.status !== "ready")
      throw new ConvexError(
        `The ${video ? "video" : "photo"} didn’t finish uploading.`,
      );

    await attach(ctx, media._id);
    await ctx.db.patch("profiles", viewer._id, {
      postCount: viewer.postCount + 1,
    });
    const postId = await ctx.db.insert("posts", {
      authorId: viewer._id,
      mediaId: media._id,
      caption,
      likeCount: 0,
      commentCount: 0,
    });
    if (video)
      await ctx.db.insert("videoPosts", { authorId: viewer._id, postId });
    return postId;
  },
});

export const remove = mutation({
  args: { id: v.id("posts") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const viewer = await requireViewer(ctx);
    const post = await ctx.db.get("posts", id);
    if (!post) return null;
    if (post.authorId !== viewer._id)
      throw new ConvexError("You can only delete your own posts.");
    await ctx.db.delete("posts", id);
    const video = await ctx.db
      .query("videoPosts")
      .withIndex("by_post", (q) => q.eq("postId", id))
      .unique();
    if (video) await ctx.db.delete("videoPosts", video._id);
    await ctx.db.patch("profiles", viewer._id, {
      postCount: viewer.postCount - 1,
    });
    await discardUnused(ctx, post.mediaId);
    await ctx.scheduler.runAfter(0, internal.posts.purge, { id });
    return null;
  },
});

/** Clears a deleted post's likes, bookmarks, comments and theirs in batches. */
export const purge = internalMutation({
  args: { id: v.id("posts") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const batch = 200;
    const likes = await ctx.db
      .query("likes")
      .withIndex("by_post_and_profile", (q) => q.eq("postId", id))
      .take(batch);
    const saves = await ctx.db
      .query("savedPosts")
      .withIndex("by_post", (q) => q.eq("postId", id))
      .take(batch);
    const comments = await ctx.db
      .query("comments")
      .withIndex("by_post", (q) => q.eq("postId", id))
      .take(batch);
    for (const row of likes) await ctx.db.delete("likes", row._id);
    for (const row of saves) await ctx.db.delete("savedPosts", row._id);
    let left = batch;
    for (const row of comments) {
      left -= await dropLikes(ctx, row._id, left);
      // It has to stay until all its likes are gone, to find the others.
      if (!left) break;
      await ctx.db.delete("comments", row._id);
    }
    if ([likes, saves, comments].some((rows) => rows.length === batch) || !left)
      await ctx.scheduler.runAfter(0, internal.posts.purge, { id });
    return null;
  },
});
