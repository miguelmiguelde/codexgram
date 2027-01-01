import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** What tells a video from a photo. Null for a photo. */
export const findVideo = (ctx: QueryCtx, mediaId: Id<"media">) =>
  ctx.db
    .query("videos")
    .withIndex("by_media", (q) => q.eq("mediaId", mediaId))
    .unique();

/**
 * The size of a JPEG, from its first bytes. Null if they don't say. Cloudinary
 * describes a video as it was filmed, which can be on its side. Its first frame
 * is made the way it's shown.
 */
export function jpegSize(bytes: Uint8Array) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const word = (at: number) => bytes[at] * 256 + bytes[at + 1];
  for (let at = 2; at + 9 <= bytes.length;) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    // Start of frame, except for the three that are something else.
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    )
      return { height: word(at + 5), width: word(at + 7) };
    at += marker === 0xff ? 1 : 2 + word(at + 2);
  }
  return null;
}
