import type { Post } from "@/feed/posts";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

/** A post in a message. It shows the post's own photo, not a copy. */
export type SharedPost = NonNullable<
  FunctionReturnType<typeof api.messages.list>["page"][number]["post"]
>;

/** The same as the backend makes of it, for while it's being sent. */
export const sharedPost = ({ id, author, photo, caption }: Post): SharedPost => ({
  id,
  author: { username: author.username, avatar: author.avatar },
  photo,
  caption,
});
