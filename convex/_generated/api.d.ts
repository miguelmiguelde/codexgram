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
import type * as follows from "../follows.js";
import type * as http from "../http.js";
import type * as likes from "../likes.js";
import type * as media from "../media.js";
import type * as messages from "../messages.js";
import type * as model_cloudinary from "../model/cloudinary.js";
import type * as model_follows from "../model/follows.js";
import type * as model_limits from "../model/limits.js";
import type * as model_viewer from "../model/viewer.js";
import type * as model_views from "../model/views.js";
import type * as posts from "../posts.js";
import type * as presence from "../presence.js";
import type * as profiles from "../profiles.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  comments: typeof comments;
  follows: typeof follows;
  http: typeof http;
  likes: typeof likes;
  media: typeof media;
  messages: typeof messages;
  "model/cloudinary": typeof model_cloudinary;
  "model/follows": typeof model_follows;
  "model/limits": typeof model_limits;
  "model/viewer": typeof model_viewer;
  "model/views": typeof model_views;
  posts: typeof posts;
  presence: typeof presence;
  profiles: typeof profiles;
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
