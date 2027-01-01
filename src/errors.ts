import { ConvexError } from "convex/values";
import { SessionEnded } from "./session/client";

const details = (error: unknown) =>
  error instanceof ConvexError ? error.data : undefined;

/** Shows messages written for members, and a generic one for anything else. */
export function errorMessage(error: unknown): string {
  const data = details(error);
  if (typeof data === "string") return data;
  return typeof data?.message === "string"
    ? data.message
    : "Check your connection and try again.";
}

/** The upload expired on the server, so the photo has to be sent again. */
export const isPhotoExpired = (error: unknown) =>
  details(error)?.code === "photo_expired";

/** This video can't be shared, so sending it again is no use. */
export const isVideoRefused = (error: unknown) =>
  details(error)?.code === "video_refused";

/** Which uploads expired, or undefined if the server didn't say. */
export const expiredPhotos = (error: unknown): string[] | undefined =>
  details(error)?.mediaIds;

/** Work cut short by signing out isn't worth an alert in the next session. */
export const isSessionEnded = (error: unknown) => error instanceof SessionEnded;
