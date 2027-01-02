import { useOutbox } from "@/chat/Outbox";
import type { Outgoing } from "@/chat/outbox-queue";
import { useFeedSession } from "@/feed/FeedSession";
import { useQuery } from "convex/react";
import { useEffect } from "react";
import { api } from "../../convex/_generated/api";
import type { RepliedStory } from "./replied-story";
import { useServerTime } from "./server-time";

type Reply = NonNullable<Outgoing["reply"]>;

function Watch({
  person,
  story: { id, expiresAt },
  onGone,
}: {
  person: Reply["person"];
  story: RepliedStory;
  onGone: () => void;
}) {
  const { me } = useFeedSession();
  const theirs = useQuery(api.stories.byAuthor, { authorId: person.id });
  const { earliest } = useServerTime([expiresAt]);
  const isGone =
    earliest >= expiresAt ||
    // Nobody sees any stories before their own account is there.
    (!!me &&
      theirs !== undefined &&
      !theirs?.stories.some((story) => story.id === id));
  useEffect(() => {
    if (isGone) onGone();
  }, [isGone, onGone]);
  return null;
}

/**
 * Takes away what's shown of a story in replies that are on their way or weren't
 * sent, once it's over, deleted, or not for this member to see any more.
 */
export function ReplyWatch() {
  const { items, forgetStory } = useOutbox();
  const replies = new Map(
    items.flatMap(({ reply }) =>
      reply?.preview
        ? [[reply.storyId, { ...reply, preview: reply.preview }] as const]
        : [],
    ),
  );
  return Array.from(replies, ([id, { person, preview }]) => (
    <Watch
      key={id}
      person={person}
      story={preview}
      onGone={() => forgetStory(id)}
    />
  ));
}
