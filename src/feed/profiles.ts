import type { Post } from "./posts";

export type Profile = Post["author"];

/** The part of a profile an avatar needs. */
export type Person = { username: string; avatar?: string | number };
