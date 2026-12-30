import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

export type Post = NonNullable<FunctionReturnType<typeof api.posts.get>>;

/**
 * What the Videos tab shows. Every post is a photo so far: the picker offers
 * nothing else and uploads accept nothing else. Once videos can be posted, this
 * has to tell them apart, and the backend has to find older ones by itself.
 */
export const isVideo = (_post: Post): boolean => false;
