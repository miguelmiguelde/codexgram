import { useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Post } from "./posts";

export type Thread = FunctionReturnType<
  typeof api.comments.list
>["page"][number];
export type Comment = Thread["replies"][number];

/** The backend pages from the newest back. Screens read from the oldest down. */
export function useComments(postId: string | null) {
  const threads = usePaginatedQuery(
    api.comments.list,
    postId ? { postId } : "skip",
    { initialNumItems: 20 },
  );
  const add = useMutation(api.comments.add);
  const edit = useMutation(api.comments.edit);
  const remove = useMutation(api.comments.remove);
  return {
    loading: threads.status === "LoadingFirstPage",
    threads: [...threads.results].reverse(),
    /** Set while there are earlier comments to load. */
    loadEarlier:
      threads.status === "CanLoadMore"
        ? () => threads.loadMore(20)
        : undefined,
    add: (post: Post, text: string, target?: Comment) =>
      add({ postId: post.id, text, replyTo: target?.id }),
    edit: (row: Comment, text: string) => edit({ id: row.id, text }),
    remove: (row: Comment) => remove({ id: row.id }),
  };
}

/** A thread's latest replies, and every earlier one once asked for. */
export function useReplies(thread: Thread, expanded: boolean) {
  const all = usePaginatedQuery(
    api.comments.replies,
    expanded ? { parentId: thread.id as Id<"comments"> } : "skip",
    { initialNumItems: 30 },
  );
  const loaded = expanded && all.status !== "LoadingFirstPage";
  return {
    replies: [...(loaded ? all.results : thread.replies)].reverse(),
    hasEarlier: loaded ? all.status !== "Exhausted" : thread.hasEarlier,
    loading: expanded && all.isLoading,
    loadMore: () => all.loadMore(30),
  };
}
