/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as comments from "../comments.js";
import type * as crons from "../crons.js";
import type * as follows from "../follows.js";
import type * as http from "../http.js";
import type * as likes from "../likes.js";
import type * as media from "../media.js";
import type * as messages from "../messages.js";
import type * as model_clerk from "../model/clerk.js";
import type * as model_cloudinary from "../model/cloudinary.js";
import type * as model_commentLikes from "../model/commentLikes.js";
import type * as model_errors from "../model/errors.js";
import type * as model_follows from "../model/follows.js";
import type * as model_interests from "../model/interests.js";
import type * as model_limits from "../model/limits.js";
import type * as model_photos from "../model/photos.js";
import type * as model_push from "../model/push.js";
import type * as model_reactions from "../model/reactions.js";
import type * as model_saves from "../model/saves.js";
import type * as model_search from "../model/search.js";
import type * as model_stories from "../model/stories.js";
import type * as model_videoLimits from "../model/videoLimits.js";
import type * as model_videos from "../model/videos.js";
import type * as model_viewer from "../model/viewer.js";
import type * as model_views from "../model/views.js";
import type * as posts from "../posts.js";
import type * as presence from "../presence.js";
import type * as profiles from "../profiles.js";
import type * as push from "../push.js";
import type * as saves from "../saves.js";
import type * as stories from "../stories.js";
import type * as videos from "../videos.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  comments: typeof comments;
  crons: typeof crons;
  follows: typeof follows;
  http: typeof http;
  likes: typeof likes;
  media: typeof media;
  messages: typeof messages;
  "model/clerk": typeof model_clerk;
  "model/cloudinary": typeof model_cloudinary;
  "model/commentLikes": typeof model_commentLikes;
  "model/errors": typeof model_errors;
  "model/follows": typeof model_follows;
  "model/interests": typeof model_interests;
  "model/limits": typeof model_limits;
  "model/photos": typeof model_photos;
  "model/push": typeof model_push;
  "model/reactions": typeof model_reactions;
  "model/saves": typeof model_saves;
  "model/search": typeof model_search;
  "model/stories": typeof model_stories;
  "model/videoLimits": typeof model_videoLimits;
  "model/videos": typeof model_videos;
  "model/viewer": typeof model_viewer;
  "model/views": typeof model_views;
  posts: typeof posts;
  presence: typeof presence;
  profiles: typeof profiles;
  push: typeof push;
  saves: typeof saves;
  stories: typeof stories;
  videos: typeof videos;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  presence: import("@convex-dev/presence/_generated/component.js").ComponentApi<"presence">;
};
