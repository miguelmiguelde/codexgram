import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/**
 * How long a message waits before its notification. By then a member who has
 * the chat open has read it, so their other phones stay quiet too.
 */
const delay = 2000;

/** Plans the notification for a message that's being saved. */
export async function announce(
  ctx: MutationCtx,
  messageId: Id<"messages">,
  to: Id<"profiles">,
) {
  const device = await ctx.db
    .query("pushDevices")
    .withIndex("by_profile", (q) => q.eq("profileId", to))
    .first();
  if (device)
    await ctx.scheduler.runAfter(delay, internal.push.deliver, {
      messageId,
      attempt: 0,
    });
}
