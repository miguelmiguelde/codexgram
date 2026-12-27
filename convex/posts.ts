import { mergedStream, stream } from "convex-helpers/server/stream";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { attach, discard } from "./media";
import { photoExpired } from "./model/errors";
import { findFollow } from "./model/follows";
import { maxFollowing } from "./model/limits";
import { getViewer, requireViewer } from "./model/viewer";
import { postView, viewsFor } from "./model/views";
import schema from "./schema";

const maxCaption = 500;
// How many posts one page may look through for someone who follows very many.
const maxScanned = 500;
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
      ).paginate(paginationOpts);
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
        .paginate({ ...paginationOpts, maximumRowsRead: maxScanned });
    }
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

/** Publishes a verified photo. Repeating the call returns the same post. */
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
    const existing = await ctx.db
      .query("posts")
      .withIndex("by_media", (q) => q.eq("mediaId", media._id))
      .unique();
    if (existing) return existing._id;
    if (media.status !== "ready")
      throw new ConvexError("The photo didn’t finish uploading.");

    await attach(ctx, media._id);
    await ctx.db.patch("profiles", viewer._id, {
      postCount: viewer.postCount + 1,
    });
    return await ctx.db.insert("posts", {
      authorId: viewer._id,
      mediaId: media._id,
      caption,
      likeCount: 0,
      commentCount: 0,
    });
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
    await ctx.db.patch("profiles", viewer._id, {
      postCount: viewer.postCount - 1,
    });
    await discard(ctx, post.mediaId);
    await ctx.scheduler.runAfter(0, internal.posts.purge, { id });
    return null;
  },
});

/** Clears a deleted post's likes and comments in batches. */
export const purge = internalMutation({
  args: { id: v.id("posts") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const batch = 200;
    const likes = await ctx.db
      .query("likes")
      .withIndex("by_post_and_profile", (q) => q.eq("postId", id))
      .take(batch);
    const comments = await ctx.db
      .query("comments")
      .withIndex("by_post", (q) => q.eq("postId", id))
      .take(batch);
    for (const row of likes) await ctx.db.delete("likes", row._id);
    for (const row of comments) await ctx.db.delete("comments", row._id);
    if (likes.length === batch || comments.length === batch)
      await ctx.scheduler.runAfter(0, internal.posts.purge, { id });
    return null;
  },
});
