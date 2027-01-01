import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";

/**
 * The upload is gone, usually because it sat unused for a day. The phone reacts
 * to the code by uploading its own copy again, of just these photos if they're
 * named.
 */
export const photoExpired = (
  mediaIds?: Id<"media">[],
  kind: "photo" | "video" = "photo",
) =>
  new ConvexError({
    code: "photo_expired",
    message: `The ${kind} has to be uploaded again.`,
    ...(mediaIds && { mediaIds }),
  });

/**
 * This video can't be shared, however often it's uploaded. The phone reacts to
 * the code by deleting its copy and not offering to try again.
 */
export const videoRefused = (message: string) =>
  new ConvexError({ code: "video_refused", message });
