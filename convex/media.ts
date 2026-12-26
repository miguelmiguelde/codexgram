import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
} from "./_generated/server";
import {
  chatPublicIdFor,
  credentials,
  publicIdFor,
  sign,
} from "./model/cloudinary";
import { limit } from "./model/limits";
import { requireViewer } from "./model/viewer";
import { mediaPurpose } from "./schema";

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

/** Signs one direct upload from the phone to Cloudinary. */
export const authorizeUpload = mutation({
  args: { purpose: mediaPurpose },
  returns: v.object({
    mediaId: v.id("media"),
    url: v.string(),
    fields: v.record(v.string(), v.string()),
  }),
  handler: async (ctx, { purpose }) => {
    const viewer = await requireViewer(ctx);
    const { cloud, key, secret } = credentials();
    await limit(ctx, purpose === "message" ? "photo" : "upload", viewer._id);
    const mediaId = await ctx.db.insert("media", {
      ownerId: viewer._id,
      purpose,
      status: "pending",
    });
    // Abandoned uploads are removed after a day.
    await ctx.scheduler.runAfter(DAY, internal.media.expire, { mediaId });
    const params = {
      allowed_formats: "jpg,png,webp,heic,heif",
      overwrite: "false",
      public_id: publicIdFor(mediaId),
      timestamp: String(Math.floor(Date.now() / 1000)),
      // Resize before storing, which also drops location metadata.
      transformation: "c_limit,h_2048,w_2048",
      type: "authenticated",
    };
    return {
      mediaId,
      url: `https://api.cloudinary.com/v1_1/${cloud}/image/upload`,
      fields: {
        ...params,
        api_key: key,
        signature: await sign(params, secret),
      },
    };
  },
});

/** Confirms the upload with Cloudinary instead of trusting the phone. */
export const verify = action({
  args: { mediaId: v.id("media") },
  returns: v.null(),
  handler: async (ctx, { mediaId }) => {
    const purpose: Infer<typeof mediaPurpose> | null = await ctx.runQuery(
      internal.media.pendingPurpose,
      { mediaId },
    );
    if (!purpose) return null;
    let response: Response;
    if (purpose === "message") {
      response = await moveChatPhoto(mediaId);
      // Already moved, if an earlier attempt stopped before saving the result.
      if (response.status === 404)
        response = await lookUp(chatPublicIdFor(mediaId));
    } else response = await lookUp(publicIdFor(mediaId));
    if (response.status === 404)
      throw new ConvexError("The photo didn’t finish uploading.");
    if (!response.ok) {
      console.error(`Cloudinary verification failed: ${response.status}`);
      throw new ConvexError("Couldn’t check the photo. Please try again.");
    }
    const { width, height, version } = await response.json();
    await ctx.runMutation(internal.media.markReady, {
      mediaId,
      width,
      height,
      version,
    });
    return null;
  },
});

function lookUp(publicId: string) {
  const { cloud, key, secret } = credentials();
  return fetch(
    `https://api.cloudinary.com/v1_1/${cloud}/resources/image/authenticated/${publicId}`,
    { headers: { Authorization: `Basic ${btoa(`${key}:${secret}`)}` } },
  );
}

/** Calls a signed Cloudinary method on an authenticated image. */
async function manage(
  method: "rename" | "destroy",
  options: Record<string, string>,
) {
  const { cloud, key, secret } = credentials();
  const params = {
    ...options,
    invalidate: "true",
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: "authenticated",
  };
  return fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/${method}`, {
    method: "POST",
    body: new URLSearchParams({
      ...params,
      api_key: key,
      signature: await sign(params, secret),
    }),
  });
}

const moveChatPhoto = (mediaId: Id<"media">) =>
  manage("rename", {
    from_public_id: publicIdFor(mediaId),
    to_public_id: chatPublicIdFor(mediaId),
  });

/** What the viewer's upload is for, or null once it's verified. */
export const pendingPurpose = internalQuery({
  args: { mediaId: v.id("media") },
  returns: v.union(mediaPurpose, v.null()),
  handler: async (ctx, { mediaId }) => {
    const viewer = await requireViewer(ctx);
    const media = await ctx.db.get("media", mediaId);
    if (media?.ownerId !== viewer._id)
      throw new ConvexError("That photo can’t be used.");
    return media.status === "pending" ? media.purpose : null;
  },
});

export const markReady = internalMutation({
  args: {
    mediaId: v.id("media"),
    width: v.number(),
    height: v.number(),
    version: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { mediaId, ...details }) => {
    const media = await ctx.db.get("media", mediaId);
    if (media?.status === "pending")
      await ctx.db.patch("media", mediaId, { status: "ready", ...details });
    return null;
  },
});

export const expire = internalMutation({
  args: { mediaId: v.id("media") },
  returns: v.null(),
  handler: async (ctx, { mediaId }) => {
    const media = await ctx.db.get("media", mediaId);
    if (media && media.status !== "attached") await discard(ctx, mediaId);
    return null;
  },
});

/** Drops the record now and the Cloudinary file in the background. */
export async function discard(ctx: MutationCtx, mediaId: Id<"media">) {
  await ctx.db.delete("media", mediaId);
  await ctx.scheduler.runAfter(0, internal.media.destroy, {
    mediaId,
    attempt: 0,
  });
}

export const destroy = internalAction({
  args: { mediaId: v.id("media"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { mediaId, attempt }) => {
    try {
      // An abandoned chat photo can be in either place. Deleting a file that
      // isn't there succeeds.
      for (const id of [publicIdFor(mediaId), chatPublicIdFor(mediaId)]) {
        const response = await manage("destroy", { public_id: id });
        if (!response.ok) throw new Error(`Cloudinary ${response.status}`);
      }
    } catch (error) {
      console.error(`Media cleanup failed for ${mediaId}`, error);
      if (attempt < 8)
        await ctx.scheduler.runAfter(
          2 ** attempt * MINUTE,
          internal.media.destroy,
          { mediaId, attempt: attempt + 1 },
        );
    }
    return null;
  },
});
