import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError } from "convex/values";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

const limiter = new RateLimiter(components.rateLimiter, {
  like: { kind: "token bucket", rate: 60, period: MINUTE },
  follow: { kind: "token bucket", rate: 30, period: MINUTE },
  comment: { kind: "token bucket", rate: 20, period: MINUTE },
  message: { kind: "token bucket", rate: 60, period: MINUTE },
  photo: { kind: "token bucket", rate: 60, period: HOUR },
  upload: { kind: "token bucket", rate: 30, period: HOUR },
});

export async function limit(
  ctx: MutationCtx,
  name: "like" | "follow" | "comment" | "message" | "photo" | "upload",
  profileId: Id<"profiles">,
) {
  const { ok } = await limiter.limit(ctx, name, { key: profileId });
  if (!ok)
    throw new ConvexError("You’re doing that too often. Try again shortly.");
}
