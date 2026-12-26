import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { areMutual } from "./model/follows";
import { getViewer, requireViewer } from "./model/viewer";
import { profileView, viewsFor } from "./model/views";
import { discard } from "./media";

const maxName = 32;
const maxBio = 150;
const usernamePattern = /^[\w.]{1,32}$/;

const findByUsername = (ctx: QueryCtx, username: string) =>
  ctx.db
    .query("profiles")
    .withIndex("by_username", (q) =>
      q.eq("usernameKey", username.toLowerCase()),
    )
    .unique();

const searchText = (username: string, displayName: string) =>
  `${username} ${displayName}`;

const detailedView = v.object({
  ...profileView.fields,
  posts: v.number(),
  followers: v.number(),
  followed: v.number(),
  canMessage: v.boolean(),
});

async function detailed(ctx: QueryCtx, viewer: Doc<"profiles">, id: Id<"profiles">) {
  const row = await ctx.db.get("profiles", id);
  if (!row) return null;
  return {
    ...(await viewsFor(ctx, viewer._id).build(row)),
    posts: row.postCount,
    followers: row.followerCount,
    followed: row.followingCount,
    canMessage: await areMutual(ctx, viewer._id, id),
  };
}

/** Creates the member's profile on first sign-in. Safe to call every launch. */
export const ensure = mutation({
  args: {
    username: v.optional(v.string()),
    displayName: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Sign in to continue.");
    if (await getViewer(ctx)) return null;

    const displayName =
      (args.displayName?.trim() || args.username?.trim() || "New member").slice(
        0,
        maxName,
      );
    // Split accents from their letters so "José" becomes "jose".
    const base =
      (args.username || displayName)
        .normalize("NFD")
        .replace(/[^\w.]+/g, "")
        .toLowerCase()
        .slice(0, 24) || "member";
    let username = base;
    while (await findByUsername(ctx, username))
      username = base + Math.floor(1000 + Math.random() * 9000);

    await ctx.db.insert("profiles", {
      tokenIdentifier: identity.tokenIdentifier,
      username,
      usernameKey: username,
      displayName,
      bio: "",
      searchText: searchText(username, displayName),
      providerAvatar: args.imageUrl?.startsWith("https://img.clerk.com/")
        ? args.imageUrl
        : undefined,
      followerCount: 0,
      followingCount: 0,
      postCount: 0,
    });
    return null;
  },
});

export const me = query({
  args: {},
  returns: v.union(detailedView, v.null()),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    return viewer && (await detailed(ctx, viewer, viewer._id));
  },
});

export const get = query({
  // Comes from a route, so it may not be a valid ID.
  args: { id: v.string() },
  returns: v.union(detailedView, v.null()),
  handler: async (ctx, args) => {
    const viewer = await getViewer(ctx);
    const id = ctx.db.normalizeId("profiles", args.id);
    return viewer && id && (await detailed(ctx, viewer, id));
  },
});

export const usernameAvailable = query({
  args: { username: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { username }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return false;
    const holder = await findByUsername(ctx, username);
    return !holder || holder._id === viewer._id;
  },
});

export const update = mutation({
  args: {
    username: v.string(),
    displayName: v.string(),
    bio: v.string(),
    avatarMediaId: v.optional(v.id("media")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const viewer = await requireViewer(ctx);
    const username = args.username.trim();
    const displayName = args.displayName.trim();
    const bio = args.bio.trim();
    if (!usernamePattern.test(username))
      throw new ConvexError(
        "Usernames use letters, numbers, dots or underscores.",
      );
    if (!displayName || displayName.length > maxName)
      throw new ConvexError("Enter a display name of up to 32 characters.");
    if (bio.length > maxBio)
      throw new ConvexError("Keep your bio under 150 characters.");
    const holder = await findByUsername(ctx, username);
    if (holder && holder._id !== viewer._id)
      throw new ConvexError("That username is already taken.");

    const avatar = args.avatarMediaId;
    if (avatar && avatar !== viewer.avatarMediaId) {
      const media = await ctx.db.get("media", avatar);
      if (
        media?.ownerId !== viewer._id ||
        media.purpose !== "avatar" ||
        media.status !== "ready"
      )
        throw new ConvexError("That photo can’t be used.");
      await ctx.db.patch("media", avatar, { status: "attached" });
      if (viewer.avatarMediaId) await discard(ctx, viewer.avatarMediaId);
    }
    await ctx.db.patch("profiles", viewer._id, {
      username,
      usernameKey: username.toLowerCase(),
      displayName,
      bio,
      searchText: searchText(username, displayName),
      avatarMediaId: avatar ?? viewer.avatarMediaId,
    });
    return null;
  },
});

/** Accounts the member follows, most recently followed first. */
export const following = query({
  args: {},
  returns: v.array(profileView),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const rows = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q) => q.eq("followerId", viewer._id))
      .order("desc")
      .take(100);
    const { profile } = viewsFor(ctx, viewer._id);
    const people = await Promise.all(rows.map((row) => profile(row.followingId)));
    return people.filter((person) => person !== null);
  },
});

/** Newest members. Includes followed ones, flagged, so buttons can toggle. */
export const suggestions = query({
  args: {},
  returns: v.array(profileView),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const rows = await ctx.db.query("profiles").order("desc").take(50);
    const { build } = viewsFor(ctx, viewer._id);
    return await Promise.all(
      rows.filter((row) => row._id !== viewer._id).map(build),
    );
  },
});

export const search = query({
  args: { term: v.string() },
  returns: v.array(profileView),
  handler: async (ctx, args) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const term = args.term.trim().replace(/^@/, "");
    const rows = term
      ? await ctx.db
          .query("profiles")
          .withSearchIndex("search_people", (q) => q.search("searchText", term))
          .take(30)
      : await ctx.db.query("profiles").order("desc").take(30);
    return await Promise.all(rows.map(viewsFor(ctx, viewer._id).build));
  },
});
