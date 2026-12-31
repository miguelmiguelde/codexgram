import type { Post } from "@/feed/posts";
import { createContext, useContext, useState, type ReactNode } from "react";
import { ShareSheet } from "./ShareSheet";
import { ShareWatch } from "./ShareWatch";

const ShareContext = createContext<((post: Post) => void) | null>(null);

/** Shows who a post can be sent to, above whichever screen asked. */
export function ShareProvider({ children }: { children: ReactNode }) {
  const [post, setPost] = useState<Post>();
  return (
    <ShareContext.Provider value={setPost}>
      {children}
      <ShareWatch openPostId={post?.id} />
      {post && <ShareSheet post={post} onClose={() => setPost(undefined)} />}
    </ShareContext.Provider>
  );
}

export function useShare() {
  const share = useContext(ShareContext);
  if (!share) throw new Error("Missing ShareProvider");
  return share;
}
