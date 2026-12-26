import { ConvexError, v } from "convex/values";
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
import { credentials, publicIdFor, sign } from "./model/cloudinary";
import { limit } from "./model/limits";
import { requireViewer } from "./model/viewer";

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

/** Signs one direct upload from the phone to Cloudinary. */
export const authorizeUpload = mutation({
  args: { purpose: v.union(v.literal("post"), v.literal("avatar")) },
  returns: v.object({
    mediaId: v.id("media"),
    url: v.string(),
    fields: v.record(v.string(), v.string()),
  }),
  handler: async (ctx, { purpose }) => {
    const viewer = await requireViewer(ctx);
    const { cloud, key, secret } = credentials();
    await limit(ctx, "upload", viewer._id);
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
    const pending: boolean = await ctx.runQuery(internal.media.isPending, {
      mediaId,
    });
    if (!pending) return null;
    const { cloud, key, secret } = credentials();
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${cloud}/resources/image/authenticated/${publicIdFor(mediaId)}`,
      { headers: { Authorization: `Basic ${btoa(`${key}:${secret}`)}` } },
    );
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

export const isPending = internalQuery({
  args: { mediaId: v.id("media") },
  returns: v.boolean(),
  handler: async (ctx, { mediaId }) => {
    const viewer = await requireViewer(ctx);
    const media = await ctx.db.get("media", mediaId);
    if (media?.ownerId !== viewer._id)
      throw new ConvexError("That photo can’t be used.");
    return media.status === "pending";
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
      const { cloud, key, secret } = credentials();
      const params = {
        invalidate: "true",
        public_id: publicIdFor(mediaId),
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: "authenticated",
      };
      const response = await fetch(
        `https://api.cloudinary.com/v1_1/${cloud}/image/destroy`,
        {
          method: "POST",
          body: new URLSearchParams({
            ...params,
            api_key: key,
            signature: await sign(params, secret),
          }),
        },
      );
      if (!response.ok) throw new Error(`Cloudinary ${response.status}`);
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
