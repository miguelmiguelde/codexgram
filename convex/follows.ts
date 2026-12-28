import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";
import { limit, maxFollowing } from "./model/limits";
import { requireViewer } from "./model/viewer";

/** Sets the desired state, so a retried request can't flip it back. */
export const set = mutation({
  args: { profileId: v.id("profiles"), following: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { profileId, following }) => {
    const viewer = await requireViewer(ctx);
    if (profileId === viewer._id)
      throw new ConvexError("You can’t follow yourself.");
    const existing = await ctx.db
      .query("follows")
      .withIndex("by_pair", (q) =>
        q.eq("followerId", viewer._id).eq("followingId", profileId),
      )
      .unique();
    if (following === (existing !== null)) return null;
    if (following && viewer.followingCount >= maxFollowing)
      throw new ConvexError(
        `You can follow up to ${maxFollowing.toLocaleString("en-US")} people.`,
      );
    await limit(ctx, "follow", viewer._id);

    const person = await ctx.db.get("profiles", profileId);
    if (!person) throw new ConvexError("This account is unavailable.");
    if (existing) await ctx.db.delete("follows", existing._id);
    else
      await ctx.db.insert("follows", {
        followerId: viewer._id,
        followingId: profileId,
      });
    const change = following ? 1 : -1;
    await ctx.db.patch("profiles", viewer._id, {
      followingCount: viewer.followingCount + change,
    });
    await ctx.db.patch("profiles", profileId, {
      followerCount: person.followerCount + change,
    });
    return null;
  },
});
