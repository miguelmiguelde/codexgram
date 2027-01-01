import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError } from "convex/values";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** The most accounts the feed can merge. Nobody can follow more from now on. */
export const maxFollowing = 1000;

const limiter = new RateLimiter(components.rateLimiter, {
  like: { kind: "token bucket", rate: 60, period: MINUTE },
  commentLike: { kind: "token bucket", rate: 60, period: MINUTE },
  save: { kind: "token bucket", rate: 60, period: MINUTE },
  // One for each story that's shown, which can be skipped through quickly.
  storyView: { kind: "token bucket", rate: 240, period: MINUTE },
  storyLike: { kind: "token bucket", rate: 60, period: MINUTE },
  reaction: { kind: "token bucket", rate: 60, period: MINUTE },
  follow: { kind: "token bucket", rate: 30, period: MINUTE },
  comment: { kind: "token bucket", rate: 20, period: MINUTE },
  message: { kind: "token bucket", rate: 60, period: MINUTE },
  // About once for each time the app is opened.
  pushDevice: { kind: "token bucket", rate: 60, period: HOUR },
  // Phones signing out that the server doesn't know, which needs no login. Ones
  // it knows aren't limited.
  unknownPhones: { kind: "token bucket", rate: 300, period: MINUTE },
  // Posts, stories, profile pictures and chat photos share one budget per member, and
  // everyone shares one Cloudinary account.
  upload: { kind: "token bucket", rate: 30, period: HOUR },
  allUploads: { kind: "token bucket", rate: 200, period: HOUR },
  // On top of that for videos. Converting a minute takes about a hundredth of
  // what Cloudinary's free plan has for a month.
  video: { kind: "token bucket", rate: 20, period: HOUR },
  allVideos: { kind: "token bucket", rate: 60, period: HOUR },
  // Asking whether one is converted, every few seconds. No Admin API call.
  videoCheck: { kind: "token bucket", rate: 900, period: HOUR },
  verify: { kind: "token bucket", rate: 60, period: HOUR },
  // Each check makes at most one Admin API call. A full bucket plus an hour of
  // refills is 480, under the free plan's 500 an hour.
  allVerifications: { kind: "token bucket", rate: 240, period: HOUR },
});

export async function limit(
  ctx: MutationCtx,
  name:
    | "like"
    | "commentLike"
    | "save"
    | "storyView"
    | "storyLike"
    | "reaction"
    | "follow"
    | "comment"
    | "message"
    | "pushDevice"
    | "upload"
    | "video"
    | "videoCheck"
    | "verify",
  profileId: Id<"profiles">,
) {
  const { ok } = await limiter.limit(ctx, name, { key: profileId });
  if (!ok)
    throw new ConvexError("You’re doing that too often. Try again shortly.");
}

/** Protects what everyone shares, whoever is asking. */
export async function limitEveryone(
  ctx: MutationCtx,
  name: "allUploads" | "allVideos" | "allVerifications" | "unknownPhones",
  what: "Photos" | "Videos" | "Phones" = "Photos",
) {
  const { ok } = await limiter.limit(ctx, name);
  if (!ok)
    throw new ConvexError(`${what} are busy right now. Try again later.`);
}
