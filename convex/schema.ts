import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const mediaPurpose = v.union(
  v.literal("post"),
  v.literal("avatar"),
  v.literal("message"),
);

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
    purpose: mediaPurpose,
    // pending: upload authorized. ready: Cloudinary confirmed the file.
    // attached: used by a post, profile or message.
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

  // Shared by exactly two members, each with their own row below.
  conversations: defineTable({}),

  conversationMembers: defineTable({
    conversationId: v.id("conversations"),
    profileId: v.id("profiles"),
    otherId: v.id("profiles"),
    lastMessageId: v.id("messages"),
    lastMessageAt: v.number(),
    // Private to this member.
    unread: v.number(),
  })
    .index("by_pair", ["profileId", "otherId"])
    .index("by_recent", ["profileId", "lastMessageAt"])
    .index("by_conversation", ["conversationId", "profileId"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    senderId: v.id("profiles"),
    // The caption when there is a photo, and then it may be empty.
    text: v.string(),
    mediaId: v.optional(v.id("media")),
    clientId: v.string(),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_sender_and_client", ["senderId", "clientId"]),
});
