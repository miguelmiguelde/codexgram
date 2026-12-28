import { isPhotoExpired } from "@/errors";
import type { Id } from "../../convex/_generated/dataModel";

type MediaId = Id<"media">;

type Options = {
  /** Uploads the file on this phone. */
  upload: () => Promise<MediaId>;
  /** Has the server confirm the upload. */
  verify: (mediaId: MediaId) => Promise<unknown>;
  /** From an earlier attempt that failed after uploading. */
  mediaId?: MediaId;
  /** Called with a new upload, to keep for the next attempt. */
  onUploaded?: (mediaId: MediaId) => void;
};

/**
 * Gets a photo onto the server, reusing an earlier upload if it's still there.
 * The server drops unused uploads after a day, so an old one is sent again.
 */
export async function preparePhoto({
  upload,
  verify,
  mediaId,
  onUploaded,
}: Options) {
  if (mediaId)
    try {
      await verify(mediaId);
      return mediaId;
    } catch (error) {
      if (!isPhotoExpired(error)) throw error;
    }
  const fresh = await upload();
  onUploaded?.(fresh);
  await verify(fresh);
  return fresh;
}
