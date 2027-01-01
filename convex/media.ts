import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  env,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  chatPublicIdFor,
  credentials,
  deliveryUrl,
  isVideoFile,
  movedPublicIdFor,
  publicIdFor,
  sign,
  videoDeliveryUrl,
  videoPublicIdFor,
} from "./model/cloudinary";
import { photoExpired } from "./model/errors";
import { areMutual } from "./model/follows";
import { maxPhotos } from "./model/photos";
import { limit, limitEveryone } from "./model/limits";
import { findVideo } from "./model/videos";
import { getViewer, requireViewer } from "./model/viewer";
import { mediaPurpose } from "./schema";

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
// How long a move usually takes at most, so when to look for its file first. One
// that takes longer is still found: see `openMoves`.
const moving = 2 * MINUTE;

export const findUpload = (ctx: QueryCtx, mediaId: Id<"media">) =>
  ctx.db
    .query("uploads")
    .withIndex("by_media", (q) => q.eq("mediaId", mediaId))
    .unique();

const findMove = (ctx: QueryCtx, mediaId: Id<"media">) =>
  ctx.db
    .query("mediaMoves")
    .withIndex("by_media", (q) => q.eq("mediaId", mediaId))
    .unique();

const openMovesOf = (ctx: QueryCtx, mediaId: Id<"media">) =>
  ctx.db
    .query("openMoves")
    .withIndex("by_media", (q) => q.eq("mediaId", mediaId));

const findTracked = (ctx: QueryCtx, mediaId: Id<"media">) =>
  ctx.db
    .query("trackedMoves")
    .withIndex("by_media", (q) => q.eq("mediaId", mediaId))
    .unique();

/**
 * Makes `openMoves` complete for a photo. If a backend from before it may have
 * left a move open, that one is added, because nobody will tell how it ended.
 */
async function trackMoves(
  ctx: MutationCtx,
  mediaId: Id<"media">,
  maybeOpen: boolean,
) {
  if (await findTracked(ctx, mediaId)) return;
  if (maybeOpen) await ctx.db.insert("openMoves", { mediaId });
  await ctx.db.insert("trackedMoves", { mediaId });
}

/** Whether a chat photo's check has begun and wasn't confirmed. */
const wasChecked = (upload: Doc<"uploads"> | null) =>
  !upload || upload.checkingUntil > 0 || upload.attempts > 0;

/** For when the file has been seen at its new address, so no move is left. */
async function closeMoves(ctx: MutationCtx, mediaId: Id<"media">) {
  for (const { _id } of await openMovesOf(ctx, mediaId).collect())
    await ctx.db.delete("openMoves", _id);
}

async function stopTracking(ctx: MutationCtx, mediaId: Id<"media">) {
  const tracked = await findTracked(ctx, mediaId);
  if (tracked) await ctx.db.delete("trackedMoves", tracked._id);
}

const findFailures = (ctx: QueryCtx, deletionId: Id<"mediaDeletions">) =>
  ctx.db
    .query("deletionFailures")
    .withIndex("by_deletion", (q) => q.eq("deletionId", deletionId))
    .unique();

/** Forgets about a file, with how often deleting it failed. */
async function endDeletion(ctx: MutationCtx, id: Id<"mediaDeletions">) {
  const failures = await findFailures(ctx, id);
  if (failures) await ctx.db.delete("deletionFailures", failures._id);
  await ctx.db.delete("mediaDeletions", id);
}

const findDeletion = (ctx: QueryCtx, publicId: string) =>
  ctx.db
    .query("mediaDeletions")
    .withIndex("by_public_id", (q) => q.eq("publicId", publicId))
    .unique();

/** Everywhere a photo can have been moved to. */
const destinationsOf = (mediaId: Id<"media">) => [
  chatPublicIdFor(mediaId),
  movedPublicIdFor(mediaId),
];

/**
 * An older backend could stop looking for a photo at its new address while its
 * deletion at the first one was still failing. That deletion is then the only
 * trace of a move that can still finish, so this starts looking again. What the
 * photo was for is gone, so it looks at both places it can be.
 */
async function adoptDeletion(ctx: MutationCtx, mediaId: Id<"media">) {
  if (await findTracked(ctx, mediaId)) return;
  if (await ctx.db.get("media", mediaId)) return;
  await trackMoves(ctx, mediaId, true);
  const places = destinationsOf(mediaId);
  const queued = await Promise.all(places.map((id) => findDeletion(ctx, id)));
  // One that's still queued names the right place, and is kept until it's found.
  if (queued.some(Boolean)) return;
  for (const place of places) await deleteFile(ctx, place, moving);
}

/** Signs one direct upload from the phone to Cloudinary. */
export const authorizeUpload = mutation({
  args: {
    purpose: mediaPurpose,
    // Who a chat photo is for. Required for those.
    to: v.optional(v.id("profiles")),
  },
  returns: v.object({
    mediaId: v.id("media"),
    url: v.string(),
    fields: v.record(v.string(), v.string()),
  }),
  handler: async (ctx, { purpose, to }) => {
    const viewer = await requireViewer(ctx);
    const paused = env.PHOTO_UPLOADS_PAUSED;
    if (paused === "all" || (paused === "chat" && purpose === "message"))
      throw new ConvexError("New photos are paused for now. Try again later.");
    // Cloudinary would store the file before the message itself is refused.
    if (purpose === "message" && !(to && (await areMutual(ctx, viewer._id, to))))
      throw new ConvexError(
        "You can message each other once you both follow each other.",
      );
    // Before anything is counted.
    credentials();
    await limit(ctx, "upload", viewer._id);
    await limitEveryone(ctx, "allUploads");
    const mediaId = await reserveUpload(ctx, viewer._id, purpose, to);
    return {
      mediaId,
      ...(await signUpload("image", {
        allowed_formats: "jpg,png,webp,heic,heif",
        public_id: publicIdFor(mediaId),
        // Resize before storing, which also drops location metadata.
        transformation: "c_limit,h_2048,w_2048",
      })),
    };
  },
});

/** The records of an upload that's about to begin. */
export async function reserveUpload(
  ctx: MutationCtx,
  ownerId: Id<"profiles">,
  purpose: Doc<"media">["purpose"],
  to?: Id<"profiles">,
) {
  const mediaId = await ctx.db.insert("media", {
    ownerId,
    purpose,
    status: "pending",
  });
  await ctx.db.insert("uploads", {
    mediaId,
    recipientId: purpose === "message" ? to : undefined,
    attempts: 0,
    nextCheckAt: 0,
    checkingUntil: 0,
  });
  // Abandoned uploads are removed after a day.
  await ctx.scheduler.runAfter(DAY, internal.media.expire, { mediaId });
  return mediaId;
}

/** What the phone has to send along with the file. */
export async function signUpload(
  type: "image" | "video",
  options: Record<string, string>,
) {
  const { cloud, key, secret } = credentials();
  const params = {
    ...options,
    overwrite: "false",
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: "authenticated",
  };
  return {
    url: `https://api.cloudinary.com/v1_1/${cloud}/${type}/upload`,
    fields: {
      ...params,
      api_key: key,
      signature: await sign(params, secret),
    } as Record<string, string>,
  };
}

/**
 * Marks a photo or video as used by a post, story, profile or message, so it
 * never expires.
 */
export async function attach(ctx: MutationCtx, mediaId: Id<"media">) {
  await ctx.db.patch("media", mediaId, { status: "attached" });
  const upload = await findUpload(ctx, mediaId);
  if (upload) await ctx.db.delete("uploads", upload._id);
}

/** Whether a chat photo was authorized for this person. */
export async function isFor(
  ctx: QueryCtx,
  mediaId: Id<"media">,
  recipientId: Id<"profiles">,
) {
  const upload = await findUpload(ctx, mediaId);
  // Uploads authorized by the previous version name nobody.
  return !upload?.recipientId || upload.recipientId === recipientId;
}

/** Confirms the upload with Cloudinary instead of trusting the phone. */
export const verify = action({
  args: { mediaId: v.id("media") },
  returns: v.null(),
  handler: async (ctx, { mediaId }) => {
    const check: {
      purpose: Doc<"media">["purpose"];
      moveId?: Id<"openMoves">;
    } | null = await ctx.runMutation(internal.media.startCheck, { mediaId });
    if (!check) return null;
    const { purpose, moveId } = check;
    let status = 0;
    let refused = false;
    let retryAt: number | undefined;
    try {
      let response: Response;
      if (purpose === "message") {
        response = await moveChatPhoto(mediaId);
        // Only a clear no means that this move won't happen after all.
        refused =
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408;
        // Already moved, if an earlier attempt stopped before saving the result.
        if (response.status === 404)
          response = await lookUp(chatPublicIdFor(mediaId));
      } else response = await lookUp(publicIdFor(mediaId));
      status = response.status;
      // Cloudinary answers 420 once the hourly quota is used up.
      if (status === 420 || status === 429)
        retryAt =
          Date.parse(response.headers.get("X-FeatureRateLimit-Reset") ?? "") ||
          Date.now() + 15 * MINUTE;
      const { width, height, version } = response.ok
        ? await response.json()
        : {};
      if (width > 0 && height > 0 && version) {
        await ctx.runMutation(internal.media.markReady, {
          mediaId,
          purpose,
          width,
          height,
          version,
        });
        return null;
      }
    } catch (error) {
      console.error(`Cloudinary couldn't be reached for ${mediaId}`, error);
    }
    await ctx.runMutation(internal.media.failCheck, {
      mediaId,
      purpose,
      refusedMove: refused ? moveId : undefined,
      retryAt,
    });
    if (status === 404)
      throw new ConvexError("The photo didn’t finish uploading.");
    console.error(`Cloudinary verification failed: ${status}`);
    throw new ConvexError("Couldn’t check the photo. Please try again.");
  },
});

/**
 * Reserves the right to check the viewer's upload with Cloudinary, and returns
 * what it's for, or null once it's verified. Only one check runs at a time, and
 * failed ones have to wait longer and longer. A chat photo's move is noted here,
 * before it's asked for, so it's never forgotten.
 */
export const startCheck = internalMutation({
  args: { mediaId: v.id("media") },
  returns: v.union(
    v.object({
      purpose: mediaPurpose,
      moveId: v.optional(v.id("openMoves")),
    }),
    v.null(),
  ),
  handler: async (ctx, { mediaId }) => {
    const viewer = await requireViewer(ctx);
    const media = await ctx.db.get("media", mediaId);
    if (!media) throw photoExpired();
    if (media.ownerId !== viewer._id)
      throw new ConvexError("That photo can’t be used.");
    if (media.status !== "pending") return null;
    const now = Date.now();
    const upload = await findUpload(ctx, mediaId);
    if (upload && upload.checkingUntil > now)
      throw new ConvexError("Still checking the photo. Try again in a moment.");
    if (upload && upload.nextCheckAt > now)
      throw new ConvexError(
        `Couldn’t check the photo. Try again in ${waitText(upload.nextCheckAt - now)}.`,
      );
    const pause = await ctx.db.query("providerPauses").first();
    if (pause && pause.until > now)
      throw new ConvexError("Photos are busy right now. Try again later.");
    await limit(ctx, "verify", viewer._id);
    await limitEveryone(ctx, "allVerifications");
    if (media.purpose === "message")
      await trackMoves(ctx, mediaId, wasChecked(upload));
    const checkingUntil = now + MINUTE;
    if (upload) await ctx.db.patch("uploads", upload._id, { checkingUntil });
    else
      await ctx.db.insert("uploads", {
        mediaId,
        attempts: 0,
        nextCheckAt: 0,
        checkingUntil,
      });
    const { purpose } = media;
    return purpose === "message"
      ? { purpose, moveId: await ctx.db.insert("openMoves", { mediaId }) }
      : { purpose };
  },
});

export const waitText = (ms: number) =>
  ms > MINUTE
    ? "a few minutes"
    : `${Math.max(2, Math.ceil(ms / 1000))} seconds`;

export const failCheck = internalMutation({
  args: {
    mediaId: v.id("media"),
    purpose: v.optional(mediaPurpose),
    refusedMove: v.optional(v.id("openMoves")),
    retryAt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { mediaId, purpose, refusedMove, retryAt }) => {
    const now = Date.now();
    if (refusedMove && (await ctx.db.get("openMoves", refusedMove)))
      await ctx.db.delete("openMoves", refusedMove);
    // Removed during the check. The move may have worked, or still be about to,
    // with only its answer lost. Older checks didn't say what the photo was for.
    if (
      (purpose ?? "message") === "message" &&
      !(await ctx.db.get("media", mediaId))
    )
      await deleteFile(ctx, chatPublicIdFor(mediaId), moving);
    const upload = await findUpload(ctx, mediaId);
    if (upload)
      await ctx.db.patch("uploads", upload._id, {
        attempts: upload.attempts + 1,
        // 2 seconds, 4, 8, up to 5 minutes.
        nextCheckAt: now + Math.min(2 ** upload.attempts * 2000, 5 * MINUTE),
        checkingUntil: 0,
      });
    if (!retryAt) return null;
    const until = Math.min(retryAt, now + 60 * MINUTE);
    const pause = await ctx.db.query("providerPauses").first();
    if (pause) await ctx.db.patch("providerPauses", pause._id, { until });
    else await ctx.db.insert("providerPauses", { until });
    return null;
  },
});

/** Cloudinary usually answers in a second. Never outlive the reservation. */
export async function request(url: string, init: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function lookUp(publicId: string) {
  const { cloud, key, secret } = credentials();
  const path = isVideoFile(publicId)
    ? // It leaves out how long a video is unless it's asked for the rest too.
      `video/authenticated/${publicId}?media_metadata=true`
    : `image/authenticated/${publicId}`;
  return request(`https://api.cloudinary.com/v1_1/${cloud}/resources/${path}`, {
    headers: { Authorization: `Basic ${btoa(`${key}:${secret}`)}` },
  });
}

/** Calls a signed Cloudinary method on an authenticated image or video. */
async function manage(
  method: "rename" | "destroy",
  options: Record<string, string>,
  type: "image" | "video" = "image",
) {
  const { cloud, key, secret } = credentials();
  const params = {
    ...options,
    invalidate: "true",
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: "authenticated",
  };
  return request(`https://api.cloudinary.com/v1_1/${cloud}/${type}/${method}`, {
    method: "POST",
    body: new URLSearchParams({
      ...params,
      api_key: key,
      signature: await sign(params, secret),
    }),
  });
}

const move = (from: string, to: string) =>
  manage("rename", { from_public_id: from, to_public_id: to });

const moveChatPhoto = (mediaId: Id<"media">) =>
  move(publicIdFor(mediaId), chatPublicIdFor(mediaId));

export const markReady = internalMutation({
  args: {
    mediaId: v.id("media"),
    // Checks that an older backend had begun don't say it.
    purpose: v.optional(mediaPurpose),
    width: v.number(),
    height: v.number(),
    version: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { mediaId, purpose, ...details }) => {
    const media = await ctx.db.get("media", mediaId);
    // Removed while Cloudinary was moving it, so the cleanup may have missed it.
    // Only chat photos move.
    if (!media && (purpose ?? "message") === "message")
      await deleteFile(ctx, chatPublicIdFor(mediaId));
    if (media?.status !== "pending") return null;
    await closeMoves(ctx, mediaId);
    await stopTracking(ctx, mediaId);
    await ctx.db.patch("media", mediaId, { status: "ready", ...details });
    const upload = await findUpload(ctx, mediaId);
    if (upload)
      await ctx.db.patch("uploads", upload._id, { checkingUntil: 0 });
    return null;
  },
});

/**
 * Where to look for a post's photo or a profile picture, in order. Empty unless
 * the caller is a member and it's still in use. Blocking will belong here too,
 * and in `videos.url`. A video's photo is its first frame.
 */
export const photoUrl = internalQuery({
  args: {
    // Comes from a URL, so it may not be a valid ID.
    mediaId: v.string(),
    size: v.union(
      v.literal("full"),
      v.literal("thumbnail"),
      v.literal("avatar"),
    ),
  },
  returns: v.array(v.string()),
  handler: async (ctx, { mediaId, size }) => {
    const id = ctx.db.normalizeId("media", mediaId);
    const media =
      id && (await getViewer(ctx)) && (await ctx.db.get("media", id));
    if (!media) return [];
    if (media.purpose === "post") {
      const post = await ctx.db
        .query("posts")
        .withIndex("by_media", (q) => q.eq("mediaId", media._id))
        .unique();
      if (!post || size === "avatar") return [];
    } else if (media.purpose === "avatar") {
      const owner = await ctx.db.get("profiles", media.ownerId);
      if (owner?.avatarMediaId !== media._id || size !== "avatar") return [];
    } else return [];
    return await photoPlaces(ctx, media, size);
  },
});

/** The addresses a photo's file can be at, for whoever may see it. */
export async function photoPlaces(
  ctx: QueryCtx,
  media: Doc<"media">,
  size: "full" | "thumbnail" | "avatar",
) {
  if (await findVideo(ctx, media._id))
    return size === "avatar"
      ? []
      : [await videoDeliveryUrl(media._id, media.version, size)];
  const move = await findMove(ctx, media._id);
  // The old address first: if the file has left it, it's at the new one.
  const places = !move ? [false] : move.movedAt ? [true] : [false, true];
  return await Promise.all(
    places.map((moved) => deliveryUrl(media, size, moved)),
  );
}

export const expire = internalMutation({
  args: { mediaId: v.id("media") },
  returns: v.null(),
  handler: async (ctx, { mediaId }) => {
    const media = await ctx.db.get("media", mediaId);
    if (media && media.status !== "attached") await discardUnused(ctx, mediaId);
    return null;
  },
});

/**
 * Drops the record now, and queues every place its file can be. Each place
 * succeeds or fails on its own.
 */
export async function discard(ctx: MutationCtx, mediaId: Id<"media">) {
  const media = await ctx.db.get("media", mediaId);
  const upload = await findUpload(ctx, mediaId);
  const moved = await findMove(ctx, mediaId);
  const video = await findVideo(ctx, mediaId);
  if (media) await ctx.db.delete("media", mediaId);
  if (upload) await ctx.db.delete("uploads", upload._id);
  if (video) {
    await ctx.db.delete("videos", video._id);
    // Videos never move. But one that's still arriving or being converted could
    // leave something behind if it was deleted right now.
    const isBusy = media?.status === "pending";
    await deleteFile(
      ctx,
      videoPublicIdFor(mediaId),
      isBusy ? converting : 0,
      media && media.status !== "attached"
        ? media._creationTime + videoUploadWindow
        : undefined,
    );
    return;
  }
  if (moved) await ctx.db.delete("mediaMoves", moved._id);
  await deleteFile(ctx, publicIdFor(mediaId));
  if (media?.purpose === "message") {
    // A check that has begun, even one that failed, could still put the file
    // there after a deletion.
    const maybeOpen = media.status === "pending" && wasChecked(upload);
    await trackMoves(ctx, mediaId, maybeOpen);
    await deleteFile(ctx, chatPublicIdFor(mediaId), maybeOpen ? moving : 0);
    return;
  }
  await trackMoves(ctx, mediaId, false);
  if (moved) {
    // One that's still under way could put the file there after a deletion.
    if (!moved.movedAt) await ctx.db.insert("openMoves", { mediaId });
    await deleteFile(
      ctx,
      movedPublicIdFor(mediaId),
      moved.movedAt ? 0 : MINUTE,
    );
  }
}

/** How long Cloudinary may still be busy with a video that was given up. */
const converting = 10 * MINUTE;
// Cloudinary accepts a signed upload for one hour. Allow another 15 minutes
// for a transfer or conversion begun just before the signature expired.
const videoUploadWindow = 75 * MINUTE;

async function isPublished(ctx: QueryCtx, mediaId: Id<"media">) {
  const [post, story] = await Promise.all([
    ctx.db
      .query("posts")
      .withIndex("by_media", (q) => q.eq("mediaId", mediaId))
      .first(),
    ctx.db
      .query("stories")
      .withIndex("by_media", (q) => q.eq("mediaId", mediaId))
      .first(),
  ]);
  return !!(post || story);
}

/**
 * Discards a photo or video once no message, post, story or profile shows it any
 * more.
 */
export async function discardUnused(ctx: MutationCtx, mediaId: Id<"media">) {
  const media = await ctx.db.get("media", mediaId);
  if (!media) return;
  const [message, extra, published, owner] = await Promise.all([
    ctx.db
      .query("messages")
      .withIndex("by_media", (q) => q.eq("mediaId", mediaId))
      .first(),
    ctx.db
      .query("messagePhotos")
      .withIndex("by_media", (q) => q.eq("mediaId", mediaId))
      .first(),
    isPublished(ctx, mediaId),
    ctx.db.get("profiles", media.ownerId),
  ]);
  const isUsed =
    message || extra || published || owner?.avatarMediaId === mediaId;
  if (!isUsed) await discard(ctx, mediaId);
}

/**
 * Removes what was uploaded for a message, post or stories the member then gave
 * up, instead of keeping them for a day. One that was used after all stays.
 */
export const abandon = mutation({
  args: { mediaIds: v.array(v.id("media")) },
  returns: v.null(),
  handler: async (ctx, { mediaIds }) => {
    const viewer = await requireViewer(ctx);
    for (const mediaId of mediaIds.slice(0, maxPhotos)) {
      const media = await ctx.db.get("media", mediaId);
      if (
        media?.ownerId === viewer._id &&
        media.purpose !== "avatar" &&
        media.status !== "attached"
      )
        await discardUnused(ctx, mediaId);
    }
    return null;
  },
});

/**
 * Remembers the file until Cloudinary confirms that it's gone. Asking again
 * starts over: a deletion that's under way may have looked before the file got
 * there, and its answer must not settle this one.
 */
async function deleteFile(
  ctx: MutationCtx,
  publicId: string,
  delay = 0,
  videoUntil?: number,
) {
  const queued = await findDeletion(ctx, publicId);
  if (queued) await endDeletion(ctx, queued._id);
  const id = await ctx.db.insert("mediaDeletions", {
    publicId,
    videoUntil,
    attempts: 0,
    overdueAt: Date.now() + delay + grace,
  });
  await ctx.scheduler.runAfter(delay, internal.media.runDeletion, { id });
}

// How long a scheduled deletion may take before the sweep starts it again.
const grace = 15 * MINUTE;

/**
 * Which photo or video a file belongs to, and whether it was being moved there.
 * `canMove` if it's where one is before that. Videos stay where they are.
 */
function ownerOf(ctx: QueryCtx, publicId: string) {
  const mediaId = ctx.db.normalizeId("media", publicId.split("/").at(-1)!);
  const canMove = !!mediaId && publicId === publicIdFor(mediaId);
  const isMoved = !!mediaId && !canMove && !isVideoFile(publicId);
  return { mediaId, canMove, isMoved };
}

/** Check again on every attempt, including a sweep or a late video check. */
export const deletionTarget = internalMutation({
  args: { id: v.id("mediaDeletions") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get("mediaDeletions", id);
    if (!row) return null;
    const { mediaId, canMove } = ownerOf(ctx, row.publicId);
    const inUse =
      mediaId &&
      ((await ctx.db.get("media", mediaId)) ||
        (isVideoFile(row.publicId) && (await isPublished(ctx, mediaId))));
    if (!inUse) {
      // Before asking Cloudinary, so it's kept whatever comes of that.
      if (mediaId && canMove) await adoptDeletion(ctx, mediaId);
      return row.publicId;
    }
    console.error(`${row.publicId} is in use, so it wasn't deleted`);
    await endDeletion(ctx, id);
    return null;
  },
});

export const runDeletion = internalAction({
  args: { id: v.id("mediaDeletions") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const publicId: string | null = await ctx.runMutation(
      internal.media.deletionTarget,
      { id },
    );
    if (!publicId) return null;
    let error: string | undefined;
    let missing = false;
    const startedAt = Date.now();
    try {
      const response = await manage(
        "destroy",
        { public_id: publicId },
        isVideoFile(publicId) ? "video" : "image",
      );
      const result = response.ok && (await response.json()).result;
      missing = result === "not found";
      if (result !== "ok" && result !== "not found")
        error = `Cloudinary ${response.status} ${result || ""}`.trim();
    } catch (failure) {
      error = String(failure);
    }
    await ctx.runMutation(internal.media.settleDeletion, {
      id,
      error,
      missing,
      startedAt,
    });
    return null;
  },
});

export const settleDeletion = internalMutation({
  args: {
    id: v.id("mediaDeletions"),
    error: v.optional(v.string()),
    missing: v.optional(v.boolean()),
    startedAt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { id, error, missing, startedAt }) => {
    const row = await ctx.db.get("mediaDeletions", id);
    if (!row) return null;
    const failures = await findFailures(ctx, id);
    const { mediaId, canMove, isMoved } = ownerOf(ctx, row.publicId);
    // One that an older backend had begun.
    if (mediaId && canMove) await adoptDeletion(ctx, mediaId);
    if (!error) {
      // Even a successful destroy can't rule out another arrival while the
      // signature works. Older rows have only their queue time to go by.
      if (isVideoFile(row.publicId)) {
        const until =
          row.videoUntil ??
          (missing !== false ? row._creationTime + videoUploadWindow : 0);
        if ((startedAt ?? row._creationTime) < until) {
          // Replace the row atomically. An older reply can't settle the final
          // attempt, and the existing sweep recovers a lost scheduled run.
          await deleteFile(
            ctx,
            row.publicId,
            Math.max(0, Math.ceil(until - Date.now())),
            until,
          );
          return null;
        }
      }
      if (mediaId && isMoved) {
        // An older backend's deletion doesn't say whether it found anything,
        // and one it queued doesn't say whether a move was open.
        const unsure = missing !== false;
        if (unsure) await trackMoves(ctx, mediaId, true);
        if (unsure && (await openMovesOf(ctx, mediaId).first())) {
          // It may still arrive. However late, the sweep keeps looking: after
          // a minute, 2, 4, up to a day.
          const looks = row.attempts - (failures?.total ?? 0);
          const delay = Math.min(2 ** Math.max(looks, 0) * MINUTE, DAY);
          if (failures?.inARow)
            await ctx.db.patch("deletionFailures", failures._id, { inARow: 0 });
          await ctx.db.patch("mediaDeletions", id, {
            attempts: row.attempts + 1,
            lastError: undefined,
            overdueAt: Date.now() + delay,
          });
          return null;
        }
        await closeMoves(ctx, mediaId);
        await lookAgain(ctx, mediaId, row.publicId);
      }
      await endDeletion(ctx, id);
      if (mediaId) {
        const places = [publicIdFor(mediaId), ...destinationsOf(mediaId)];
        const left = await Promise.all(
          places.map((place) => findDeletion(ctx, place)),
        );
        if (!left.some(Boolean)) await stopTracking(ctx, mediaId);
      }
      return null;
    }
    console.error(`Deleting ${row.publicId} failed: ${error}`);
    // On its own scale, however rarely the file is looked for by now: after a
    // minute, 2, 4, up to an hour, for as long as it takes.
    const inARow = (failures?.inARow ?? 0) + 1;
    const delay = Math.min(2 ** (inARow - 1) * MINUTE, 60 * MINUTE);
    const total = (failures?.total ?? 0) + 1;
    if (failures)
      await ctx.db.patch("deletionFailures", failures._id, { inARow, total });
    else
      await ctx.db.insert("deletionFailures", { deletionId: id, inARow, total });
    await ctx.db.patch("mediaDeletions", id, {
      attempts: row.attempts + 1,
      lastError: error.slice(0, 300),
      overdueAt: Date.now() + delay + grace,
    });
    await ctx.scheduler.runAfter(delay, internal.media.runDeletion, { id });
    return null;
  },
});

/**
 * Once a photo turned up at one address, nothing can arrive at the other. If
 * that one was looked at first, its row would wait up to a day to find out, so
 * it's looked at again now. It still only goes when Cloudinary has nothing there
 * either. One that has an error or is due soon has, or gets, a run of its own.
 */
async function lookAgain(
  ctx: MutationCtx,
  mediaId: Id<"media">,
  settled: string,
) {
  for (const place of destinationsOf(mediaId)) {
    if (place === settled) continue;
    const waiting = await findDeletion(ctx, place);
    const soon = Date.now() + grace;
    if (!waiting || waiting.lastError || waiting.overdueAt <= soon) continue;
    // Not by the sweep as well.
    await ctx.db.patch("mediaDeletions", waiting._id, {
      overdueAt: soon,
    });
    await ctx.scheduler.runAfter(0, internal.media.runDeletion, {
      id: waiting._id,
    });
  }
}

/**
 * Restarts deletions whose scheduled run was lost, and looks again for files
 * whose move is still open. Runs every half hour.
 *
 * Takes the longest overdue first, and goes on with the next batch until none
 * is left. The pause keeps Cloudinary from getting them all at once. A row it
 * starts isn't overdue again for a while, so no batch takes it a second time.
 */
export const sweepDeletions = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const planned = await ctx.db.query("deletionSweeps").first();
    const next =
      planned &&
      (await ctx.db.system.get("_scheduled_functions", planned.next));
    // The last one isn't through yet, and gets to everything itself.
    if (next?.state.kind === "pending" || next?.state.kind === "inProgress")
      return null;
    await sweepBatchOf(ctx);
    return null;
  },
});

/** The batches after the first. Only for `sweepBatchOf` to schedule. */
export const continueSweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await sweepBatchOf(ctx);
    return null;
  },
});

async function sweepBatchOf(ctx: MutationCtx) {
  const now = Date.now();
  const rows = await ctx.db
    .query("mediaDeletions")
    .withIndex("by_overdue", (q) => q.lt("overdueAt", now))
    .take(sweepBatch + 1);
  for (const { _id } of rows.slice(0, sweepBatch)) {
    await ctx.db.patch("mediaDeletions", _id, { overdueAt: now + grace });
    await ctx.scheduler.runAfter(0, internal.media.runDeletion, { id: _id });
  }
  const planned = await ctx.db.query("deletionSweeps").first();
  if (planned) await ctx.db.delete("deletionSweeps", planned._id);
  if (rows.length > sweepBatch)
    await ctx.db.insert("deletionSweeps", {
      next: await ctx.scheduler.runAfter(
        sweepPause,
        internal.media.continueSweep,
        {},
      ),
    });
}

const sweepBatch = 100;
const sweepPause = 10_000;

/** Finishes cleanups that the previous version had already scheduled. */
export const destroy = internalAction({
  args: { mediaId: v.id("media"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { mediaId }) => {
    await ctx.runMutation(internal.media.queueDeletion, { mediaId });
    return null;
  },
});

export const queueDeletion = internalMutation({
  args: { mediaId: v.id("media") },
  returns: v.null(),
  handler: async (ctx, { mediaId }) => {
    await deleteFile(ctx, publicIdFor(mediaId));
    await deleteFile(ctx, chatPublicIdFor(mediaId));
    return null;
  },
});

/**
 * Gives posts and profile pictures shared before this version a new address,
 * because phones used to receive permanent links to the old one. Started by
 * hand, once: `npx convex run media:moveOldPhotos '{"before": <time in ms>}'`.
 * Safe to stop and repeat: photos stay visible throughout, and a repeat
 * finishes any that were cut short.
 */
export const moveOldPhotos = internalAction({
  args: { before: v.number(), cursor: v.optional(v.string()) },
  returns: v.object({ moved: v.number(), failed: v.number() }),
  handler: async (
    ctx,
    { before, cursor },
  ): Promise<{ moved: number; failed: number }> => {
    const { ids, next }: { ids: Id<"media">[]; next: string | null } =
      await ctx.runQuery(internal.media.oldPhotos, {
        before,
        cursor: cursor ?? null,
      });
    let moved = 0;
    let failed = 0;
    for (const mediaId of ids) {
      // Deleted or replaced since the list was made.
      if (!(await ctx.runMutation(internal.media.startMove, { mediaId })))
        continue;
      const response = await move(
        publicIdFor(mediaId),
        movedPublicIdFor(mediaId),
      ).catch(() => null);
      // Not found: moved by a run that stopped before saving it.
      const done =
        response?.ok ||
        (response?.status === 404 &&
          (await lookUp(movedPublicIdFor(mediaId)).catch(() => null))?.ok);
      if (done) {
        await ctx.runMutation(internal.media.saveMove, { mediaId });
        moved++;
      } else {
        console.error(`Couldn't move ${mediaId}: ${response?.status}`);
        failed++;
      }
    }
    if (next)
      await ctx.scheduler.runAfter(MINUTE, internal.media.moveOldPhotos, {
        before,
        cursor: next,
      });
    return { moved, failed };
  },
});

export const oldPhotos = internalQuery({
  args: { before: v.number(), cursor: v.union(v.string(), v.null()) },
  returns: v.object({
    ids: v.array(v.id("media")),
    next: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { before, cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("media")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", before))
      .paginate({ numItems: 25, cursor });
    const ids: Id<"media">[] = [];
    for (const media of page)
      if (
        media.purpose !== "message" &&
        media.status === "attached" &&
        !(await findVideo(ctx, media._id)) &&
        !(await findMove(ctx, media._id))?.movedAt
      )
        ids.push(media._id);
    return { ids, next: isDone ? null : continueCursor };
  },
});

/** Notes that a photo is about to move. False if there's nothing to move. */
export const startMove = internalMutation({
  args: { mediaId: v.id("media") },
  returns: v.boolean(),
  handler: async (ctx, { mediaId }) => {
    const media = await ctx.db.get("media", mediaId);
    if (media?.status !== "attached" || (await findVideo(ctx, mediaId)))
      return false;
    const move = await findMove(ctx, mediaId);
    if (!move) await ctx.db.insert("mediaMoves", { mediaId });
    return !move?.movedAt;
  },
});

export const saveMove = internalMutation({
  args: { mediaId: v.id("media") },
  returns: v.null(),
  handler: async (ctx, { mediaId }) => {
    const move = await findMove(ctx, mediaId);
    if (move)
      await ctx.db.patch("mediaMoves", move._id, { movedAt: Date.now() });
    // Removed during the move.
    else await deleteFile(ctx, movedPublicIdFor(mediaId));
    return null;
  },
});
