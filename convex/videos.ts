import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  action,
  env,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import {
  discardUnused,
  findUpload,
  lookUp,
  request,
  reserveUpload,
  signUpload,
  waitText,
} from "./media";
import {
  credentials,
  videoConversions,
  videoDeliveryUrl,
  videoPublicIdFor,
} from "./model/cloudinary";
import { photoExpired, videoRefused } from "./model/errors";
import { limit, limitEveryone } from "./model/limits";
import {
  isShortEnough,
  maxVideoBytes,
  tooLarge,
  tooLong,
} from "./model/videoLimits";
import { findVideo, jpegSize } from "./model/videos";
import { getViewer, requireViewer } from "./model/viewer";
import { postView, viewsFor } from "./model/views";

const MINUTE = 60 * 1000;
/** Cloudinary usually needs less than a minute. After this it has given up. */
const patience = 15 * MINUTE;
const unusable = "This video can’t be used. Try another one.";

/**
 * Signs one direct upload of a video for a post or story from the phone to
 * Cloudinary. What the phone says about it only saves a useless upload. `verify`
 * finds out for itself.
 */
export const authorize = mutation({
  args: {
    /** In seconds. */
    duration: v.number(),
    /** In bytes. */
    size: v.number(),
  },
  returns: v.object({
    mediaId: v.id("media"),
    url: v.string(),
    fields: v.record(v.string(), v.string()),
  }),
  handler: async (ctx, { duration, size }) => {
    const viewer = await requireViewer(ctx);
    if (env.PHOTO_UPLOADS_PAUSED === "all")
      throw new ConvexError("New videos are paused for now. Try again later.");
    if (!isShortEnough(duration)) throw videoRefused(tooLong);
    if (!(size > 0 && size <= maxVideoBytes)) throw videoRefused(tooLarge);
    // Before anything is counted.
    credentials();
    await limit(ctx, "upload", viewer._id);
    await limit(ctx, "video", viewer._id);
    await limitEveryone(ctx, "allUploads", "Videos");
    await limitEveryone(ctx, "allVideos", "Videos");
    const mediaId = await reserveUpload(ctx, viewer._id, "post");
    await ctx.db.insert("videos", { mediaId });
    return {
      mediaId,
      ...(await signUpload("video", {
        allowed_formats: "mp4,mov,m4v,webm,mkv,3gp",
        // In the background, as the upload would otherwise wait for them, and
        // the free plan refuses that for files over 40 MB.
        eager: videoConversions,
        eager_async: "true",
        public_id: videoPublicIdFor(mediaId),
      })),
    };
  },
});

/**
 * Confirms the upload with Cloudinary instead of trusting the phone, and then
 * that the converted video is there. That takes a while, so the phone asks again
 * every few seconds until `isReady`.
 */
export const verify = action({
  args: { mediaId: v.id("media") },
  returns: v.object({ isReady: v.boolean() }),
  handler: async (ctx, { mediaId }): Promise<{ isReady: boolean }> => {
    const check: { version?: number } | "ready" | "busy" =
      await ctx.runMutation(internal.videos.startCheck, { mediaId });
    if (check === "ready") return { isReady: true };
    // Its answer may have been lost on the way to the phone.
    if (check === "busy") return { isReady: false };
    let { version } = check;
    let status = 0;
    let retryAt: number | undefined;
    try {
      if (version === undefined) {
        const response = await lookUp(videoPublicIdFor(mediaId));
        status = response.status;
        // Cloudinary answers 420 once the hourly quota is used up.
        if (status === 420 || status === 429)
          retryAt =
            Date.parse(
              response.headers.get("X-FeatureRateLimit-Reset") ?? "",
            ) || Date.now() + 15 * MINUTE;
        const file = response.ok ? await response.json() : {};
        if (response.ok && file.version) {
          const duration = Number(file.duration ?? file.video?.duration);
          // One that doesn't say how long it is isn't a video.
          const problem =
            !(duration > 0) || !(file.width > 0)
              ? unusable
              : !isShortEnough(duration)
                ? tooLong
                : file.bytes > maxVideoBytes
                  ? tooLarge
                  : undefined;
          if (problem) {
            await ctx.runMutation(internal.videos.refuse, { mediaId });
            throw videoRefused(problem);
          }
          await ctx.runMutation(internal.videos.saveFile, {
            mediaId,
            duration,
            version: file.version,
          });
          version = file.version as number;
        }
      }
      if (version !== undefined) {
        const size = await convertedSize(mediaId, version);
        const result: "ready" | "waiting" | "failed" = await ctx.runMutation(
          internal.videos.endCheck,
          { mediaId, size: size ?? undefined },
        );
        if (result === "failed") throw videoRefused(unusable);
        return { isReady: result === "ready" };
      }
    } catch (error) {
      if (error instanceof ConvexError) throw error;
      console.error(`Cloudinary couldn't be reached for ${mediaId}`, error);
    }
    await ctx.runMutation(internal.media.failCheck, {
      mediaId,
      purpose: "post",
      retryAt,
    });
    if (status === 404)
      throw new ConvexError("The video didn’t finish uploading.");
    console.error(`Cloudinary verification failed: ${status}`);
    throw new ConvexError("Couldn’t check the video. Please try again.");
  },
});

/**
 * How large the video is as it's shown, or null while any of it is still being
 * made. Cloudinary has different answers for that, so only the right one counts.
 */
async function convertedSize(mediaId: Id<"media">, version: number) {
  const get = async (size: "playback" | "full" | "thumbnail", range: string) =>
    await request(await videoDeliveryUrl(mediaId, version, size), {
      headers: { Range: range },
    }).catch(() => null);
  // An iPhone can't play it unless parts of it can be asked for.
  const playback = await get("playback", "bytes=0-1");
  await playback?.body?.cancel();
  if (
    playback?.status !== 206 ||
    !playback.headers.get("Content-Type")?.startsWith("video/")
  )
    return null;
  const thumbnail = await get("thumbnail", "bytes=0-1");
  await thumbnail?.body?.cancel();
  const frame = thumbnail?.ok ? await get("full", "bytes=0-65535") : null;
  return frame?.ok ? jpegSize(new Uint8Array(await frame.arrayBuffer())) : null;
}

/**
 * Reserves the right to check the viewer's upload with Cloudinary, unless it's
 * verified already. Only one check runs at a time, and failed ones have to wait
 * longer and longer. `version` is there once the file has been seen.
 */
export const startCheck = internalMutation({
  args: { mediaId: v.id("media") },
  returns: v.union(
    v.object({ version: v.optional(v.number()) }),
    v.literal("ready"),
    v.literal("busy"),
  ),
  handler: async (ctx, { mediaId }) => {
    const viewer = await requireViewer(ctx);
    const media = await ctx.db.get("media", mediaId);
    if (!media) throw photoExpired(undefined, "video");
    const video = await findVideo(ctx, mediaId);
    const upload = await findUpload(ctx, mediaId);
    if (media.ownerId !== viewer._id || !video)
      throw new ConvexError("That video can’t be used.");
    if (media.status !== "pending" || !upload) return "ready";
    const now = Date.now();
    if (upload.checkingUntil > now) return "busy";
    if (upload.nextCheckAt > now)
      throw new ConvexError(
        `Couldn’t check the video. Try again in ${waitText(upload.nextCheckAt - now)}.`,
      );
    if (video.version === undefined) {
      const pause = await ctx.db.query("providerPauses").first();
      if (pause && pause.until > now)
        throw new ConvexError("Videos are busy right now. Try again later.");
      await limit(ctx, "verify", viewer._id);
      await limitEveryone(ctx, "allVerifications", "Videos");
    } else await limit(ctx, "videoCheck", viewer._id);
    await ctx.db.patch("uploads", upload._id, {
      checkingUntil: now + 2 * MINUTE,
    });
    return { version: video.version };
  },
});

/** Cloudinary has the file, and it's one that can be shared. */
export const saveFile = internalMutation({
  args: { mediaId: v.id("media"), duration: v.number(), version: v.number() },
  returns: v.null(),
  handler: async (ctx, { mediaId, ...file }) => {
    const video = await findVideo(ctx, mediaId);
    if (video)
      await ctx.db.patch("videos", video._id, {
        ...file,
        storedAt: Date.now(),
      });
    return null;
  },
});

/** Ends a check. The video can be used once its size is known. */
export const endCheck = internalMutation({
  args: {
    mediaId: v.id("media"),
    size: v.optional(v.object({ width: v.number(), height: v.number() })),
  },
  returns: v.union(
    v.literal("ready"),
    v.literal("waiting"),
    v.literal("failed"),
  ),
  handler: async (ctx, { mediaId, size }) => {
    const media = await ctx.db.get("media", mediaId);
    const video = await findVideo(ctx, mediaId);
    // Given up in the meantime.
    if (!media || !video) throw photoExpired(undefined, "video");
    if (media.status !== "pending") return "ready";
    const upload = await findUpload(ctx, mediaId);
    if (upload)
      await ctx.db.patch("uploads", upload._id, {
        attempts: 0,
        checkingUntil: 0,
      });
    if (size) {
      const { version } = video;
      await ctx.db.patch("media", mediaId, {
        status: "ready",
        version,
        ...size,
      });
      return "ready";
    }
    if (Date.now() - (video.storedAt ?? 0) <= patience) return "waiting";
    // Not thrown here, as that would undo it.
    await discardUnused(ctx, mediaId);
    console.error(`Cloudinary didn't convert ${mediaId}`);
    return "failed";
  },
});

/** Removes a video that can't be shared, whatever the phone does next. */
export const refuse = internalMutation({
  args: { mediaId: v.id("media") },
  returns: v.null(),
  handler: async (ctx, { mediaId }) => {
    const media = await ctx.db.get("media", mediaId);
    if (media?.status === "pending") await discardUnused(ctx, mediaId);
    return null;
  },
});

/** One member's posts that are videos, newest first. */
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
    if (!viewer || !authorId)
      return { page: [], isDone: true, continueCursor: "" };
    const result = await ctx.db
      .query("videoPosts")
      .withIndex("by_author", (q) => q.eq("authorId", authorId))
      .order("desc")
      .paginate(paginationOpts);
    const posts = await Promise.all(
      result.page.map(({ postId }) => ctx.db.get("posts", postId)),
    );
    return {
      ...result,
      page: await viewsFor(ctx, viewer._id).posts(
        posts.filter((post) => post !== null),
      ),
    };
  },
});

/**
 * Where a post's video is. Null unless the caller is a member and it's still in
 * use. The same rules as for photos: see `media.photoUrl`.
 */
export const url = internalQuery({
  // Comes from a URL, so it may not be a valid ID.
  args: { mediaId: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const mediaId = ctx.db.normalizeId("media", args.mediaId);
    const media =
      mediaId && (await getViewer(ctx)) && (await ctx.db.get("media", mediaId));
    if (!media || !(await findVideo(ctx, media._id))) return null;
    const post = await ctx.db
      .query("posts")
      .withIndex("by_media", (q) => q.eq("mediaId", media._id))
      .unique();
    return post
      ? await videoDeliveryUrl(media._id, media.version, "playback")
      : null;
  },
});
