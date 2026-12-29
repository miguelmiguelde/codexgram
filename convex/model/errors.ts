import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";

/**
 * The upload is gone, usually because it sat unused for a day. The phone reacts
 * to the code by uploading its own copy again, of just these photos if they're
 * named.
 */
export const photoExpired = (mediaIds?: Id<"media">[]) =>
  new ConvexError({
    code: "photo_expired",
    message: "The photo has to be uploaded again.",
    ...(mediaIds && { mediaIds }),
  });
