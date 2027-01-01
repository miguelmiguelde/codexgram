import { usePendingFlags } from "@/use-pending-flags";
import { useMutation } from "convex/react";
import { createContext, useContext, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Comment } from "./Comments";
import type { Post } from "./posts";

export type Likeable = Pick<Post, "id" | "likes" | "liked">;
export type LikeableComment = Pick<Comment, "id" | "likes" | "liked">;
type Flags = ReturnType<typeof usePendingFlags>;

const problem = "Couldn’t update your like";
const LikesContext = createContext<{
  posts: Flags;
  comments: Flags;
  stories: Flags;
} | null>(null);

export function LikesProvider({ children }: { children: ReactNode }) {
  const savePost = useMutation(api.likes.set);
  const saveComment = useMutation(api.likes.setForComment);
  const saveStory = useMutation(api.stories.setLike);
  const posts = usePendingFlags(problem, (id, liked) =>
    savePost({ postId: id as Id<"posts">, liked }),
  );
  const comments = usePendingFlags(problem, (id, liked) =>
    saveComment({ commentId: id as Id<"comments">, liked }),
  );
  const stories = usePendingFlags(problem, (id, liked) =>
    saveStory({ id: id as Id<"stories">, liked }),
  );
  return (
    <LikesContext.Provider value={{ posts, comments, stories }}>
      {children}
    </LikesContext.Provider>
  );
}

function useLikes() {
  const likes = useContext(LikesContext);
  if (!likes) throw new Error("Missing LikesProvider");
  return likes;
}

/** What to show for something, while a change to it may still be saving. */
function likeState(flags: Flags, item: Likeable | LikeableComment) {
  const liked = flags.pending.get(item.id) ?? item.liked;
  return {
    liked,
    likes: item.likes + Number(liked) - Number(item.liked),
    toggleLike: () => flags.toggle(item.id, item.liked),
  };
}

export function usePostLike(post: Likeable) {
  const { posts } = useLikes();
  const state = likeState(posts, post);
  return {
    ...state,
    like: () => {
      if (!state.liked) posts.set(post.id, true);
    },
  };
}

export function useCommentLike(comment: LikeableComment) {
  return likeState(useLikes().comments, comment);
}

/** Nobody but its owner learns how many like a story, so there's no count. */
export function useStoryLike({ id, liked }: { id: string; liked: boolean }) {
  const { stories } = useLikes();
  return {
    liked: stories.pending.get(id) ?? liked,
    toggleLike: () => stories.toggle(id, liked),
  };
}
