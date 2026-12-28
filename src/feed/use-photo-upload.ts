import { useAction, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { File, UploadType } from "expo-file-system";
import { abortWith } from "@/abort-with";
import type { Photo } from "@/photos/picker";
import { useSessionState } from "@/session/ConvexSession";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

// Cloudinary Free rejects larger images.
const maxBytes = 10 * 1024 * 1024;

export function usePhotoUpload() {
  const authorize = useMutation(api.media.authorizeUpload);
  const verify = useAction(api.media.verify);
  const { signal: session } = useSessionState();

  /** Sends the file straight to Cloudinary with a one-time signature. */
  async function send(
    photo: Photo,
    target:
      | { purpose: "post" | "avatar" }
      | { purpose: "message"; to: Id<"profiles"> },
    onProgress?: (fraction: number) => void,
    /** Stops the upload when aborted. */
    signal?: AbortSignal,
  ): Promise<Id<"media">> {
    const file = new File(photo.uri);
    // The phone may have cleared its temporary files since.
    if (!file.exists)
      throw new ConvexError(
        "This photo is no longer on your phone. Please choose it again.",
      );
    if (file.size > maxBytes)
      throw new ConvexError("Choose a photo smaller than 10 MB.");
    const { mediaId, url, fields } = await authorize(target);
    let shown = 0;
    // Signing out stops the upload too.
    const stop = abortWith(session, signal);
    const { status } = await file
      .upload(url, {
        signal: stop.signal,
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
      })
      .finally(stop.release);
    if (status === 400)
      throw new ConvexError("This photo can’t be used. Try a JPEG or PNG.");
    if (status !== 200)
      throw new ConvexError("The upload didn’t finish. Please try again.");
    return mediaId;
  }

  return { send, verify: (mediaId: Id<"media">) => verify({ mediaId }) };
}
