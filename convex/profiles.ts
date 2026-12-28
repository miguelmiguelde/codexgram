import {
  paginationOptsValidator,
  paginationResultValidator,
  type UserIdentity,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { photoExpired } from "./model/errors";
import { areMutual } from "./model/follows";
import { searchTerm } from "./model/search";
import { getViewer, requireViewer } from "./model/viewer";
import { profileView, viewsFor } from "./model/views";
import { attach, discard } from "./media";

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

/** Shared by first-time setup and later edits. */
async function checkNames(
  ctx: QueryCtx,
  input: { username: string; displayName: string },
  viewerId?: Id<"profiles">,
) {
  const username = input.username.trim();
  const displayName = input.displayName.trim();
  if (!usernamePattern.test(username))
    throw new ConvexError(
      "Usernames use letters, numbers, dots or underscores.",
    );
  if (!displayName || displayName.length > maxName)
    throw new ConvexError("Enter a display name of up to 32 characters.");
  const holder = await findByUsername(ctx, username);
  if (holder && holder._id !== viewerId)
    throw new ConvexError("That username is already taken.");
  return {
    username,
    usernameKey: username.toLowerCase(),
    displayName,
    searchText: `${username} ${displayName}`,
  };
}

/**
 * The picture from the signed login token, never one the phone claims to have.
 * Needs `picture` in Clerk's `convex` token template (see README.md).
 */
function providerPicture({ pictureUrl }: UserIdentity) {
  if (!pictureUrl || pictureUrl.length > 1000) return undefined;
  try {
    const { protocol, host } = new URL(pictureUrl);
    return protocol === "https:" && host === "img.clerk.com"
      ? pictureUrl
      : undefined;
  } catch {
    return undefined;
  }
}

/** What to ask a new member to confirm. Null for everyone else. */
export const setup = query({
  args: {},
  returns: v.union(v.object({ picture: v.optional(v.string()) }), v.null()),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || (await getViewer(ctx))) return null;
    return { picture: providerPicture(identity) };
  },
});

/**
 * Creates the member's profile from what they confirmed. Until then nothing
 * about them is visible to anyone. Repeating it changes nothing.
 */
export const create = mutation({
  args: {
    username: v.string(),
    displayName: v.string(),
    usePicture: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { usePicture, ...names }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Sign in to continue.");
    if (await getViewer(ctx)) return null;
    await ctx.db.insert("profiles", {
      ...(await checkNames(ctx, names)),
      tokenIdentifier: identity.tokenIdentifier,
      bio: "",
      providerAvatar: usePicture ? providerPicture(identity) : undefined,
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
    // New members choose a username before they have a profile.
    if (!(await ctx.auth.getUserIdentity())) return false;
    const holder = await findByUsername(ctx, username);
    return !holder || holder._id === (await getViewer(ctx))?._id;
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
    const names = await checkNames(ctx, args, viewer._id);
    const bio = args.bio.trim();
    if (bio.length > maxBio)
      throw new ConvexError("Keep your bio under 150 characters.");

    const avatar = args.avatarMediaId;
    if (avatar && avatar !== viewer.avatarMediaId) {
      const media = await ctx.db.get("media", avatar);
      if (!media) throw photoExpired();
      if (
        media.ownerId !== viewer._id ||
        media.purpose !== "avatar" ||
        media.status !== "ready"
      )
        throw new ConvexError("That photo can’t be used.");
      await attach(ctx, avatar);
      if (viewer.avatarMediaId) await discard(ctx, viewer.avatarMediaId);
    }
    await ctx.db.patch("profiles", viewer._id, {
      ...names,
      bio,
      avatarMediaId: avatar ?? viewer.avatarMediaId,
    });
    return null;
  },
});

/** Accounts the member follows, most recently followed first. */
export const following = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(profileView),
  handler: async (ctx, { paginationOpts }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return { page: [], isDone: true, continueCursor: "" };
    const result = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q) => q.eq("followerId", viewer._id))
      .order("desc")
      .paginate(paginationOpts);
    const { profile } = viewsFor(ctx, viewer._id);
    const people = await Promise.all(
      result.page.map((row) => profile(row.followingId)),
    );
    return { ...result, page: people.filter((person) => person !== null) };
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
    const term = searchTerm(args.term);
    // Only punctuation or emoji, which no name can match.
    if (!term && args.term.trim().replace(/^@/, "")) return [];
    const rows = term
      ? await ctx.db
          .query("profiles")
          .withSearchIndex("search_people", (q) => q.search("searchText", term))
          .take(30)
      : await ctx.db.query("profiles").order("desc").take(30);
    return await Promise.all(rows.map(viewsFor(ctx, viewer._id).build));
  },
});
