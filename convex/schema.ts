import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { emojiValidator } from "./model/reactions";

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

  /**
   * What a member says they like. Without any there's no row. Separate from
   * `profiles` for the same reason as the upload tables below.
   */
  profileInterests: defineTable({
    profileId: v.id("profiles"),
    interests: v.array(v.string()),
  }).index("by_profile", ["profileId"]),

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
    // attached: used by a post, story, profile or message.
    status: v.union(
      v.literal("pending"),
      v.literal("ready"),
      v.literal("attached"),
    ),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    version: v.optional(v.number()),
  }),

  // The tables from here to `posts` hold upload and cleanup state. They are
  // separate, rather than fields on `media`, so that the previous backend's
  // schema still accepts every stored document if it has to be redeployed.

  /** One authorized upload, until its photo is used or removed. */
  uploads: defineTable({
    mediaId: v.id("media"),
    // Chat photos can only be sent to the person they were authorized for.
    recipientId: v.optional(v.id("profiles")),
    // Failed checks with Cloudinary, and when the next one is allowed.
    attempts: v.number(),
    nextCheckAt: v.number(),
    // While in the future, a check is already running.
    checkingUntil: v.number(),
  }).index("by_media", ["mediaId"]),

  /**
   * What makes a `media` a video. Written when its upload is authorized, and
   * removed along with it.
   */
  videos: defineTable({
    mediaId: v.id("media"),
    // The next three are set once Cloudinary has the file. In seconds.
    duration: v.optional(v.number()),
    version: v.optional(v.number()),
    /** Since when Cloudinary has been converting it, as far as is known. */
    storedAt: v.optional(v.number()),
  }).index("by_media", ["mediaId"]),

  /**
   * Photos given a new address, which ends links copied before the move. The
   * row is written first, so a move that's cut short is never forgotten.
   */
  mediaMoves: defineTable({
    mediaId: v.id("media"),
    // Unset until the move is confirmed. The file can be at either address.
    movedAt: v.optional(v.number()),
  }).index("by_media", ["mediaId"]),

  /**
   * Moves asked of Cloudinary whose outcome isn't known, one row for each. It
   * outlives the photo: until it's settled, the file can still turn up at its
   * new address, and a deletion that finds nothing there isn't finished.
   */
  openMoves: defineTable({ mediaId: v.id("media") }).index("by_media", [
    "mediaId",
  ]),

  /**
   * Photos whose every open move is in `openMoves`. Backends from before that
   * table noted none, so without a row here a move can still be open. A deleted
   * photo keeps its row for as long as it has one in `mediaDeletions`.
   */
  trackedMoves: defineTable({ mediaId: v.id("media") }).index("by_media", [
    "mediaId",
  ]),

  /**
   * Files Cloudinary still has to delete. Keep checking while an upload or
   * a move could still leave a file there.
   */
  mediaDeletions: defineTable({
    publicId: v.string(),
    /** A cancelled video needs a final check after its upload signature expires. */
    videoUntil: v.optional(v.number()),
    attempts: v.number(),
    // The sweep picks up rows whose own retry never ran.
    overdueAt: v.number(),
    lastError: v.optional(v.string()),
  })
    .index("by_public_id", ["publicId"])
    .index("by_overdue", ["overdueAt"]),

  /**
   * How often Cloudinary failed to answer for a row in `mediaDeletions`. Those
   * times don't count when deciding how soon to look for a late file again.
   */
  deletionFailures: defineTable({
    deletionId: v.id("mediaDeletions"),
    total: v.number(),
    // Since its last answer.
    inARow: v.number(),
  }).index("by_deletion", ["deletionId"]),

  /**
   * The next batch of a cleanup that has more to do than one can. At most one
   * row, so that only one such cleanup runs at a time.
   */
  deletionSweeps: defineTable({ next: v.id("_scheduled_functions") }),

  /** Set after Cloudinary reports that the hourly quota is used up. */
  providerPauses: defineTable({ until: v.number() }),

  posts: defineTable({
    authorId: v.id("profiles"),
    mediaId: v.id("media"),
    caption: v.string(),
    likeCount: v.number(),
    commentCount: v.number(),
  })
    .index("by_author", ["authorId"])
    .index("by_media", ["mediaId"]),

  /** The posts that are videos, to find a member's without the others. */
  videoPosts: defineTable({
    authorId: v.id("profiles"),
    postId: v.id("posts"),
  })
    .index("by_author", ["authorId"])
    .index("by_post", ["postId"]),

  likes: defineTable({
    postId: v.id("posts"),
    profileId: v.id("profiles"),
  }).index("by_post_and_profile", ["postId", "profileId"]),

  /**
   * Posts a member keeps for later, which only they can see. Separate from
   * `posts` for the same reason as the upload tables above.
   */
  savedPosts: defineTable({
    profileId: v.id("profiles"),
    postId: v.id("posts"),
  })
    .index("by_profile", ["profileId"])
    .index("by_profile_and_post", ["profileId", "postId"])
    .index("by_post", ["postId"]),

  /**
   * Photos and videos that can be seen for a day. Their media has the purpose
   * "post", and these five are separate tables, for the same reason as the
   * upload tables above. Removed once deleted or expired, along with the file.
   */
  stories: defineTable({
    authorId: v.id("profiles"),
    mediaId: v.id("media"),
    // Recognizes a phone publishing the same story again.
    clientId: v.string(),
    expiresAt: v.number(),
  })
    .index("by_author", ["authorId", "expiresAt"])
    .index("by_author_and_client", ["authorId", "clientId"])
    .index("by_media", ["mediaId"])
    .index("by_expiry", ["expiresAt"]),

  /**
   * Stories deleted before their time was up, kept until then, so that a phone
   * publishing one again doesn't bring it back.
   */
  deletedStories: defineTable({
    authorId: v.id("profiles"),
    clientId: v.string(),
    expiresAt: v.number(),
  })
    .index("by_author_and_client", ["authorId", "clientId"])
    .index("by_expiry", ["expiresAt"]),

  /** One row for each member who saw a story. Only its owner can list them. */
  storyViews: defineTable({
    storyId: v.id("stories"),
    // Whose story it is.
    authorId: v.id("profiles"),
    profileId: v.id("profiles"),
  })
    .index("by_story", ["storyId"])
    .index("by_story_and_profile", ["storyId", "profileId"])
    .index("by_profile_and_author", ["profileId", "authorId"]),

  /**
   * One row for each member who likes a story, who always has one in
   * `storyViews` too. Only its owner learns of the others'.
   */
  storyLikes: defineTable({
    storyId: v.id("stories"),
    profileId: v.id("profiles"),
  }).index("by_story_and_profile", ["storyId", "profileId"]),

  /**
   * Missing while nobody saw it. Not on the story itself, or each view would
   * have every follower's phone load the stories again.
   */
  storyViewCounts: defineTable({
    storyId: v.id("stories"),
    views: v.number(),
  }).index("by_story", ["storyId"]),

  comments: defineTable({
    postId: v.id("posts"),
    authorId: v.id("profiles"),
    // Empty once deleted. The row stays only while it still has replies.
    text: v.string(),
    parentId: v.optional(v.id("comments")),
  })
    .index("by_post", ["postId"])
    .index("by_thread", ["postId", "parentId"])
    .index("by_parent", ["parentId"]),

  // Separate from `comments` for the same reason as the upload tables above.
  commentLikes: defineTable({
    commentId: v.id("comments"),
    profileId: v.id("profiles"),
  }).index("by_comment_and_profile", ["commentId", "profileId"]),

  /** How many likes a comment has. Missing while it has none. */
  commentLikeCounts: defineTable({
    commentId: v.id("comments"),
    likes: v.number(),
  }).index("by_comment", ["commentId"]),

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
    .index("by_unread", ["profileId", "unread"])
    .index("by_conversation", ["conversationId", "profileId"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    senderId: v.id("profiles"),
    // The caption when there is a photo, and then it may be empty.
    text: v.string(),
    // The first photo. Any others are in `messagePhotos`.
    mediaId: v.optional(v.id("media")),
    clientId: v.string(),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_conversation_and_sender", ["conversationId", "senderId"])
    .index("by_media", ["mediaId"])
    .index("by_sender_and_client", ["senderId", "clientId"]),

  // The next ten are separate from `messages` for the same reason as the upload
  // tables above.

  /**
   * The photos of a message after its first one, from position 1. A photo keeps
   * its position, which is how phones name it, when others are deleted.
   */
  messagePhotos: defineTable({
    messageId: v.id("messages"),
    mediaId: v.id("media"),
    position: v.number(),
  })
    .index("by_message", ["messageId", "position"])
    .index("by_media", ["mediaId"]),

  /**
   * The post a message shares. Only a reference: what it shows is read from the
   * post each time, so nothing of it stays once that's deleted.
   */
  sharedPosts: defineTable({
    messageId: v.id("messages"),
    postId: v.id("posts"),
  }).index("by_message", ["messageId"]),

  /**
   * The story a message replies to, which is always the recipient's. Also only a
   * reference, so nothing of the story stays once it's over or deleted.
   */
  storyReplies: defineTable({
    messageId: v.id("messages"),
    storyId: v.id("stories"),
  }).index("by_message", ["messageId"]),

  /** At most one for each member of the chat. */
  messageReactions: defineTable({
    messageId: v.id("messages"),
    profileId: v.id("profiles"),
    emoji: emojiValidator,
  }).index("by_message", ["messageId", "profileId"]),

  /** Single photos one member deleted for themselves. The other sees them. */
  hiddenPhotos: defineTable({
    messageId: v.id("messages"),
    position: v.number(),
    profileId: v.id("profiles"),
  }).index("by_message", ["messageId", "profileId"]),

  /** Kept for a message that had photos deleted from it. */
  photoEdits: defineTable({
    messageId: v.id("messages"),
    // Of the message as it was sent. Recognizes a phone sending it again, like
    // the digest of a deleted message.
    digest: v.string(),
    // The position of the photo that is on the message itself now.
    first: v.number(),
  }).index("by_message", ["messageId"]),

  /**
   * Which messages a member's `unread` stands for: the received ones after this
   * time that they can still see. Missing until it's first needed for chats
   * from before this table.
   */
  readMarks: defineTable({
    memberId: v.id("conversationMembers"),
    readAt: v.number(),
    // Set while `readAt` is still being worked out from the count, newest first.
    search: v.optional(
      v.object({
        // Everything from this time on is unread, and so are the newest `left`
        // of those before it.
        from: v.number(),
        left: v.number(),
        // What the member has read up to in the meantime.
        readTo: v.number(),
        // When messages before `from` were sent that have gone since. They're
        // in `left` if they were unread.
        gone: v.array(v.number()),
      }),
    ),
  }).index("by_member", ["memberId"]),

  /** Chats whose next preview is being looked for, after `messageId` went. */
  previewSearches: defineTable({
    memberId: v.id("conversationMembers"),
    messageId: v.id("messages"),
    // Everything from this time on has been looked at.
    before: v.number(),
  }).index("by_member", ["memberId"]),

  /** Messages one member deleted for themselves. The other still sees them. */
  hiddenMessages: defineTable({
    messageId: v.id("messages"),
    profileId: v.id("profiles"),
    conversationId: v.id("conversations"),
    // When the message was sent, to go through these alongside the messages.
    sentAt: v.number(),
  })
    .index("by_message", ["messageId", "profileId"])
    .index("by_side", ["conversationId", "profileId", "sentAt"]),

  /**
   * What's left of a message that's gone for both: nothing of its content, but
   * enough that a phone sending or deleting it again gets the right answer.
   */
  deletedMessages: defineTable({
    messageId: v.id("messages"),
    conversationId: v.id("conversations"),
    senderId: v.id("profiles"),
    clientId: v.string(),
    sentAt: v.number(),
    // Recognizes the same message without keeping it.
    digest: v.optional(v.string()),
  })
    .index("by_message", ["messageId"])
    .index("by_sender_and_client", ["senderId", "clientId"]),

  /**
   * Phones that get a notification for a member's new messages. Never returned
   * to clients. A phone has at most one row, for whoever is signed in on it.
   */
  pushDevices: defineTable({
    profileId: v.id("profiles"),
    // Where Expo delivers to. It stands for the phone, whoever uses it.
    token: v.string(),
    // Made up by the phone for one sign-in. Knowing it is the permission to
    // remove the row, as signing out ends the login that could prove it.
    secret: v.string(),
    // Counted by the phone for each time it registers with this secret. Tells
    // what's about an earlier registration from what's about this one.
    generation: v.number(),
    // When the app last said that this is still right.
    seenAt: v.number(),
  })
    .index("by_profile", ["profileId", "seenAt"])
    .index("by_token", ["token"])
    .index("by_secret", ["secret"])
    .index("by_seen", ["seenAt"]),

  /**
   * What was known of phones that aren't in `pushDevices` any more, so that a
   * registration that was still on its way can't bring one back. Kept for two
   * months.
   */
  endedPhones: defineTable({
    secret: v.string(),
    // The last one that counted. Only a later one may return. Without it the
    // secret is over for good, as after signing out.
    generation: v.optional(v.number()),
    endedAt: v.number(),
  })
    .index("by_secret", ["secret"])
    .index("by_ended", ["endedAt"]),

  /**
   * Accounts that Clerk deleted. Their last login still works for a moment, and
   * must not register a phone again.
   */
  closedAccounts: defineTable({ tokenIdentifier: v.string() }).index(
    "by_token",
    ["tokenIdentifier"],
  ),
});
