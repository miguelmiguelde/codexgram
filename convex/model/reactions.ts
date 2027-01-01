import { v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/** What a message can be reacted with. The app shows these in this order. */
export const emojiValidator = v.union(
  v.literal("❤️"),
  v.literal("👍"),
  v.literal("👎"),
  v.literal("😂"),
  v.literal("😮"),
  v.literal("😢"),
  v.literal("😡"),
);
export type Emoji = Infer<typeof emojiValidator>;

/** Each member's, if they have one. */
export const reactionsView = v.object({
  mine: v.union(emojiValidator, v.null()),
  theirs: v.union(emojiValidator, v.null()),
});

/** All of a message's. There's at most one for each of its two members. */
export const reactionsTo = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("messageReactions")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .collect();

/** The same, as one of the two sees them. */
export async function reactionsFor(
  ctx: QueryCtx,
  messageId: Id<"messages">,
  viewerId: Id<"profiles">,
) {
  const rows = await reactionsTo(ctx, messageId);
  const mine = rows.find(({ profileId }) => profileId === viewerId);
  const theirs = rows.find(({ profileId }) => profileId !== viewerId);
  return { mine: mine?.emoji ?? null, theirs: theirs?.emoji ?? null };
}

export async function dropReactions(
  ctx: MutationCtx,
  messageId: Id<"messages">,
) {
  for (const { _id } of await reactionsTo(ctx, messageId))
    await ctx.db.delete("messageReactions", _id);
}
