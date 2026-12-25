import { createContext, useContext, useState, type ReactNode } from "react";

type LikeState = { liked: boolean; likes: number };
export type Likeable = { id: string; likes: number; liked?: boolean };

function useSessionLikes() {
  const [changes, setChanges] = useState(new Map<string, LikeState>());

  function update(post: Likeable, action: "toggle" | "like") {
    setChanges((current) => {
      const { liked, likes } = current.get(post.id) ?? post;
      if (action === "like" && liked) return current;
      const next = new Map(current);
      next.set(post.id, { liked: !liked, likes: likes + (liked ? -1 : 1) });
      return next;
    });
  }

  return { changes, update };
}

const LikesContext = createContext<ReturnType<typeof useSessionLikes> | null>(
  null,
);

export function LikesProvider({ children }: { children: ReactNode }) {
  const value = useSessionLikes();
  return (
    <LikesContext.Provider value={value}>{children}</LikesContext.Provider>
  );
}

export function usePostLike(post: Likeable) {
  const session = useContext(LikesContext);
  if (!session) throw new Error("Missing LikesProvider");
  const { liked = false, likes } = session.changes.get(post.id) ?? post;
  return {
    liked,
    likes,
    like: () => session.update(post, "like"),
    toggleLike: () => session.update(post, "toggle"),
  };
}
