import { useAction, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { File, UploadType } from "expo-file-system";
import { abortWith } from "@/abort-with";
import type { Photo } from "@/photos/picker";
import { isVideo, lengthOf, videoProblem } from "@/video/asset";
import { waitForVideo } from "@/video/wait";
import type { FunctionReturnType } from "convex/server";
import { useSessionState } from "@/session/ConvexSession";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { videoRefused } from "../../convex/model/errors";

// Cloudinary Free rejects larger images. Videos have their own limit.
const maxBytes = 10 * 1024 * 1024;

export function usePhotoUpload() {
  const authorize = useMutation(api.media.authorizeUpload);
  const authorizeVideo = useMutation(api.videos.authorize);
  const abandon = useMutation(api.media.abandon);
  const verifyPhoto = useAction(api.media.verify);
  const checkVideo = useAction(api.videos.verify);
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
      throw isVideo(photo)
        ? videoRefused(
            "This video is no longer on your phone. Please choose it again.",
          )
        : new ConvexError(
            "This photo is no longer on your phone. Please choose it again.",
          );
    if (isVideo(photo)) {
      const problem = videoProblem({ ...photo, fileSize: file.size });
      if (problem) throw videoRefused(problem);
      const upload = await authorizeVideo({
        // The server finds out for itself.
        duration: lengthOf(photo) ?? 1,
        size: file.size,
      });
      try {
        return await sendFile(file, photo, upload, onProgress, signal);
      } catch (error) {
        // Some of it may have arrived. If this fails, it goes after a day.
        abandon({ mediaIds: [upload.mediaId] }).catch(() => {});
        throw error;
      }
    }
    if (file.size > maxBytes)
      throw new ConvexError("Choose a photo smaller than 10 MB.");
    const upload = await authorize(target);
    return await sendFile(file, photo, upload, onProgress, signal);
  }

  async function sendFile(
    file: File,
    photo: Photo,
    { mediaId, url, fields }: FunctionReturnType<typeof api.videos.authorize>,
    onProgress?: (fraction: number) => void,
    signal?: AbortSignal,
  ) {
    let shown = 0;
    // Signing out stops the upload too.
    const stop = abortWith(session, signal);
    const { status, body } = await file
      .upload(url, {
        signal: stop.signal,
        uploadType: UploadType.MULTIPART,
        fieldName: "file",
        mimeType:
          photo.mimeType ?? (isVideo(photo) ? "video/mp4" : "image/jpeg"),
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
    // A signature that's too old by the time everything has arrived. The next
    // attempt gets a new one.
    const isLate = isVideo(photo) && /stale request/i.test(body ?? "");
    if (status === 400 && !isLate)
      throw isVideo(photo)
        ? videoRefused("This video can’t be used. Try another one.")
        : new ConvexError("This photo can’t be used. Try a JPEG or PNG.");
    if (status !== 200)
      throw new ConvexError("The upload didn’t finish. Please try again.");
    return mediaId;
  }

  /** Has the server confirm the upload, and waits until a video is converted. */
  async function verify(
    mediaId: Id<"media">,
    photo?: Photo,
    signal?: AbortSignal,
  ) {
    if (!photo || !isVideo(photo)) return void (await verifyPhoto({ mediaId }));
    const stop = abortWith(session, signal);
    try {
      await waitForVideo(() => checkVideo({ mediaId }), stop.signal);
    } finally {
      stop.release();
    }
  }

  return { send, verify };
}
