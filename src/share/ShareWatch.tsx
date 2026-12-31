import { useOutbox } from "@/chat/Outbox";
import type { Outgoing } from "@/chat/outbox-queue";
import { useFeedSession } from "@/feed/FeedSession";
import { useNotice } from "@/Notice";
import { useQuery } from "convex/react";
import { useEffect, useRef } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

/** Whether a post was deleted, or can't be seen any more. */
export function usePostGone(id: Id<"posts">) {
  const { me } = useFeedSession();
  const post = useQuery(api.posts.get, { id });
  // Nobody sees any posts before their own account is there.
  return !!me && post === null;
}

function Watch({ id, onGone }: { id: Id<"posts">; onGone: () => void }) {
  const gone = usePostGone(id);
  useEffect(() => {
    if (gone) onGone();
  }, [gone, onGone, id]);
  return null;
}

/** All in one, as only one notice shows at a time. */
function notSent(items: readonly Outgoing[]) {
  const shares = items.flatMap(({ share }) => share ?? []);
  const posts = new Set(shares.map(({ postId }) => postId)).size;
  const people = [...new Set(shares.map(({ person }) => person.username))];
  const to = people.length > 1 ? `${people.length} people` : people[0];
  return `${posts > 1 ? "Posts" : "Post"} not sent to ${to}. See Messages.`;
}

/**
 * Looks after posts that are on their way to someone, whichever screen is open:
 * takes away what's shown of one that's gone, and says when one wasn't sent. An
 * open sheet would cover that, so it waits until the sheet is closed.
 */
export function ShareWatch({
  openPostId,
}: {
  /** The post whose sheet is open. */
  openPostId: Id<"posts"> | undefined;
}) {
  const { items, forgetPost } = useOutbox();
  const notify = useNotice();
  const shares = items.flatMap(({ share }) =>
    share?.preview ? [share.postId] : [],
  );
  const failed = items.filter(({ share, error }) => share && error);
  /** Failures the member has been told of. One that's sent again starts over. */
  const told = useRef<readonly string[]>([]);
  useEffect(() => {
    const fresh = failed.filter(
      ({ clientId }) => !told.current.includes(clientId),
    );
    // The sheet says so itself for its own post.
    const unseen = fresh.filter(({ share }) => share?.postId !== openPostId);
    const later = openPostId ? unseen : [];
    told.current = failed
      .filter((item) => !later.includes(item))
      .map(({ clientId }) => clientId);
    if (!openPostId && unseen.length) notify(notSent(unseen));
  });
  return [...new Set(shares)].map((id) => (
    <Watch key={id} id={id} onGone={() => forgetPost(id)} />
  ));
}
