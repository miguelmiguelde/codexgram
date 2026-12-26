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
import type * as likes from "../likes.js";
import type * as media from "../media.js";
import type * as model_cloudinary from "../model/cloudinary.js";
import type * as model_limits from "../model/limits.js";
import type * as model_viewer from "../model/viewer.js";
import type * as model_views from "../model/views.js";
import type * as posts from "../posts.js";
import type * as profiles from "../profiles.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  comments: typeof comments;
  follows: typeof follows;
  likes: typeof likes;
  media: typeof media;
  "model/cloudinary": typeof model_cloudinary;
  "model/limits": typeof model_limits;
  "model/viewer": typeof model_viewer;
  "model/views": typeof model_views;
  posts: typeof posts;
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
};
