import { usePendingFlags } from "@/use-pending-flags";
import { useMutation } from "convex/react";
import { createContext, useContext, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Post } from "./posts";

export type Likeable = Pick<Post, "id" | "likes" | "liked">;

const LikesContext = createContext<ReturnType<typeof usePendingFlags> | null>(
  null,
);

export function LikesProvider({ children }: { children: ReactNode }) {
  const save = useMutation(api.likes.set);
  const value = usePendingFlags("Couldn’t update your like", (id, liked) =>
    save({ postId: id as Id<"posts">, liked }),
  );
  return (
    <LikesContext.Provider value={value}>{children}</LikesContext.Provider>
  );
}

export function usePostLike(post: Likeable) {
  const likes = useContext(LikesContext);
  if (!likes) throw new Error("Missing LikesProvider");
  const liked = likes.pending.get(post.id) ?? post.liked;
  return {
    liked,
    likes: post.likes + Number(liked) - Number(post.liked),
    like: () => {
      if (!liked) likes.set(post.id, true);
    },
    toggleLike: () => likes.set(post.id, !liked),
  };
}
