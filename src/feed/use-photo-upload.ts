import { useAction, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { File, UploadType } from "expo-file-system";
import type { ImagePickerAsset } from "expo-image-picker";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

// Cloudinary Free rejects larger images.
const maxBytes = 10 * 1024 * 1024;

export function usePhotoUpload() {
  const authorize = useMutation(api.media.authorizeUpload);
  const verify = useAction(api.media.verify);

  /** Sends the file straight to Cloudinary with a one-time signature. */
  async function send(
    photo: ImagePickerAsset,
    purpose: "post" | "avatar" | "message",
    onProgress?: (fraction: number) => void,
  ): Promise<Id<"media">> {
    const file = new File(photo.uri);
    if (file.size > maxBytes)
      throw new ConvexError("Choose a photo smaller than 10 MB.");
    const { mediaId, url, fields } = await authorize({ purpose });
    let shown = 0;
    const { status } = await file.upload(url, {
      uploadType: UploadType.MULTIPART,
      fieldName: "file",
      mimeType: photo.mimeType ?? "image/jpeg",
      parameters: fields,
      onProgress: ({ bytesSent, totalBytes }) => {
        // Coarse steps keep lists from rerendering on every packet.
        const step = Math.floor((bytesSent / totalBytes) * 20) / 20;
        if (step > shown) {
          shown = step;
          onProgress?.(step);
        }
      },
    });
    if (status === 400)
      throw new ConvexError("This photo can’t be used. Try a JPEG or PNG.");
    if (status !== 200)
      throw new ConvexError("The upload didn’t finish. Please try again.");
    return mediaId;
  }

  return { send, verify: (mediaId: Id<"media">) => verify({ mediaId }) };
}
