import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  profiles: defineTable({
    // Clerk identity. Never returned to clients.
    tokenIdentifier: v.string(),
    username: v.string(),
    // Lowercase copy that enforces case-insensitive uniqueness.
    usernameKey: v.string(),
    displayName: v.string(),
    bio: v.string(),
    searchText: v.string(),
    // The picture from the sign-in provider, used until one is uploaded.
    providerAvatar: v.optional(v.string()),
    avatarMediaId: v.optional(v.id("media")),
    followerCount: v.number(),
    followingCount: v.number(),
    postCount: v.number(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_username", ["usernameKey"])
    .searchIndex("search_people", { searchField: "searchText" }),

  follows: defineTable({
    followerId: v.id("profiles"),
    followingId: v.id("profiles"),
  })
    .index("by_pair", ["followerId", "followingId"])
    .index("by_follower", ["followerId"]),

  media: defineTable({
    ownerId: v.id("profiles"),
    purpose: v.union(v.literal("post"), v.literal("avatar")),
    // pending: upload authorized. ready: Cloudinary confirmed the file.
    // attached: used by a post or profile.
    status: v.union(
      v.literal("pending"),
      v.literal("ready"),
      v.literal("attached"),
    ),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    version: v.optional(v.number()),
  }),

  posts: defineTable({
    authorId: v.id("profiles"),
    mediaId: v.id("media"),
    caption: v.string(),
    likeCount: v.number(),
    commentCount: v.number(),
  })
    .index("by_author", ["authorId"])
    .index("by_media", ["mediaId"]),

  likes: defineTable({
    postId: v.id("posts"),
    profileId: v.id("profiles"),
  }).index("by_post_and_profile", ["postId", "profileId"]),

  comments: defineTable({
    postId: v.id("posts"),
    authorId: v.id("profiles"),
    // Empty once deleted. The row stays only while it still has replies.
    text: v.string(),
    parentId: v.optional(v.id("comments")),
  })
    .index("by_post", ["postId"])
    .index("by_parent", ["parentId"]),
});
