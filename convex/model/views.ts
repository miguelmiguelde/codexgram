import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { findSave } from "./saves";
import { findVisibleStory } from "./stories";
import { findVideo } from "./videos";

/**
 * What a phone gets instead of a link. It's a path on this backend that only
 * answers signed-in members, so copying it shares nothing.
 */
const photoPath = (
  mediaId: Id<"media">,
  size: "full" | "thumbnail" | "avatar",
) => `/photos/${mediaId}/${size}`;

/** What's there on top of the first frame, which is what `photo` is then. */
export const videoView = v.object({
  /** Answers members only, just like a photo's path. */
  path: v.string(),
  /** In seconds. */
  duration: v.number(),
});

export const profileView = v.object({
  id: v.id("profiles"),
  username: v.string(),
  displayName: v.string(),
  bio: v.string(),
  avatar: v.optional(v.string()),
  own: v.boolean(),
  following: v.boolean(),
});

export const postView = v.object({
  id: v.id("posts"),
  author: profileView,
  photo: v.string(),
  thumbnail: v.string(),
  ratio: v.number(),
  /** Whether `ratio` is real. Older photos can be without a width or height. */
  measured: v.boolean(),
  caption: v.string(),
  createdAt: v.number(),
  likes: v.number(),
  liked: v.boolean(),
  /** By this member. Nobody else can tell. A backend from before it says none. */
  saved: v.boolean(),
  comments: v.number(),
  /** Only there for a video. */
  video: v.optional(videoView),
});

/** A post as it's shown in a message. */
export const sharedPostView = v.object({
  id: v.id("posts"),
  author: v.object({ username: v.string(), avatar: v.optional(v.string()) }),
  photo: v.string(),
  caption: v.string(),
});

/** A story as it's shown in a reply to it. */
export const repliedStoryView = v.object({
  id: v.id("stories"),
  /** Answers only who may see the story, for as long as it's there. */
  photo: v.string(),
  /** `photo` is its first frame then. */
  isVideo: v.boolean(),
  // The server can be late to say that it's over.
  expiresAt: v.number(),
});

/** Builds client-safe records, loading each profile once per query. */
export function viewsFor(ctx: QueryCtx, viewerId: Id<"profiles">) {
  const cache = new Map<
    Id<"profiles">,
    Promise<Infer<typeof profileView> | null>
  >();

  async function build(row: Doc<"profiles">) {
    const follow = await ctx.db
      .query("follows")
      .withIndex("by_pair", (q) =>
        q.eq("followerId", viewerId).eq("followingId", row._id),
      )
      .unique();
    return {
      id: row._id,
      username: row.username,
      displayName: row.displayName,
      bio: row.bio,
      avatar: row.avatarMediaId
        ? photoPath(row.avatarMediaId, "avatar")
        : row.providerAvatar,
      own: row._id === viewerId,
      following: follow !== null,
    };
  }

  function profile(id: Id<"profiles">) {
    let view = cache.get(id);
    if (!view) {
      view = ctx.db
        .get("profiles", id)
        .then((row) => (row ? build(row) : null));
      cache.set(id, view);
    }
    return view;
  }

  async function post(row: Doc<"posts">) {
    const [author, media, like, save, video] = await Promise.all([
      profile(row.authorId),
      ctx.db.get("media", row.mediaId),
      ctx.db
        .query("likes")
        .withIndex("by_post_and_profile", (q) =>
          q.eq("postId", row._id).eq("profileId", viewerId),
        )
        .unique(),
      findSave(ctx, viewerId, row._id),
      findVideo(ctx, row.mediaId),
    ]);
    if (!author || !media) return null;
    return {
      id: row._id,
      author,
      photo: photoPath(media._id, "full"),
      thumbnail: photoPath(media._id, "thumbnail"),
      ratio: (media.width ?? 1) / (media.height ?? 1),
      measured: !!media.width && !!media.height,
      caption: row.caption,
      createdAt: row._creationTime,
      likes: row.likeCount,
      liked: like !== null,
      saved: save !== null,
      comments: row.commentCount,
      ...(video && {
        video: { path: `/videos/${media._id}`, duration: video.duration ?? 0 },
      }),
    };
  }

  async function posts(rows: Doc<"posts">[]) {
    const views = await Promise.all(rows.map(post));
    return views.filter((view) => view !== null);
  }

  /** Null once it's gone. The photo's path only answers signed-in members. */
  async function sharedPost(id: Id<"posts">) {
    const row = await ctx.db.get("posts", id);
    if (!row) return null;
    const [author, media] = await Promise.all([
      profile(row.authorId),
      ctx.db.get("media", row.mediaId),
    ]);
    if (!author || !media) return null;
    const { username, avatar } = author;
    return {
      id,
      author: { username, avatar },
      photo: photoPath(media._id, "full"),
      caption: row.caption,
    };
  }

  /** Null once it's over or deleted, or if the viewer may no longer see it. */
  async function repliedStory(id: Id<"stories">) {
    const story = await findVisibleStory(ctx, viewerId, id, Date.now());
    return (
      story && {
        id,
        photo: `/story-photos/${id}/full`,
        isVideo: (await findVideo(ctx, story.mediaId)) !== null,
        expiresAt: story.expiresAt,
      }
    );
  }

  return { build, profile, post, posts, sharedPost, repliedStory };
}
