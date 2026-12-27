import { ConvexError } from "convex/values";

/**
 * The upload is gone, usually because it sat unused for a day. The phone reacts
 * to the code by uploading its own copy again.
 */
export const photoExpired = () =>
  new ConvexError({
    code: "photo_expired",
    message: "The photo has to be uploaded again.",
  });
