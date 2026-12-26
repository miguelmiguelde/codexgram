import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Post } from "./posts";

export type Comment = FunctionReturnType<typeof api.comments.list>[number];

export function useComments(postId: string) {
  const rows = useQuery(api.comments.list, { postId });
  const add = useMutation(api.comments.add);
  const edit = useMutation(api.comments.edit);
  const remove = useMutation(api.comments.remove);
  return {
    loading: rows === undefined,
    rows: rows ?? [],
    count: rows?.filter((row) => row.text).length ?? 0,
    add: (post: Post, text: string, target?: Comment) =>
      add({ postId: post.id, text, replyTo: target?.id }),
    edit: (row: Comment, text: string) => edit({ id: row.id, text }),
    remove: (row: Comment) => remove({ id: row.id }),
  };
}
