import { useOutbox } from "@/chat/Outbox";
import { useConfirmedSend } from "@/chat/use-confirmed-send";
import type { Profile } from "@/feed/profiles";
import { useNotice } from "@/Notice";
import { useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { RepliedStory } from "./replied-story";
import { readServerTime, useServerTime } from "./server-time";

/** A reply that's written and not sent. */
export type Draft = {
  story: RepliedStory;
  author: Profile;
  text: string;
};

type Replies = {
  /** By story, so going on and back keeps them. */
  drafts: Readonly<Record<string, Draft>>;
  /** Those whose story went first. The member is asked about one at a time. */
  lost: readonly Draft[];
};

/** Takes all of them at once, so that none replaces another. */
function withLost({ drafts, lost }: Replies, ids: readonly string[]): Replies {
  const gone = ids.flatMap((id) => drafts[id] ?? []);
  return {
    drafts: Object.fromEntries(
      Object.entries(drafts).filter(([id]) => !ids.includes(id)),
    ),
    lost: [...lost, ...gone.filter(({ text }) => text.trim())],
  };
}

/**
 * What's written about stories in the viewer. Once a story goes, its text is
 * put in Messages as a reply that wasn't sent, and then the member is asked
 * about it. So it's safe there, whatever happens to the viewer or the dialog,
 * and the answer is about that one and no other.
 */
export function useReplyDrafts() {
  const { keepReply } = useOutbox();
  const confirmSend = useConfirmedSend();
  const notify = useNotice();
  const [{ drafts, lost }, setReplies] = useState<Replies>({
    drafts: {},
    lost: [],
  });

  const kept = useRef(new Map<Draft, string>());
  const asked = useRef<Draft>(undefined);
  useEffect(() => {
    for (const one of lost)
      if (!kept.current.has(one))
        kept.current.set(
          one,
          keepReply(one.author, one.story.id, one.text.trim()),
        );
    const one = lost.at(0);
    if (!one || asked.current === one) return;
    asked.current = one;
    void confirmSend(kept.current.get(one)!, { isLost: true }).then(() =>
      setReplies((now) => ({
        ...now,
        lost: now.lost.filter((other) => other !== one),
      })),
    );
  }, [lost, keepReply, confirmSend]);

  const latest = useRef(drafts);
  useEffect(() => void (latest.current = drafts), [drafts]);
  useEffect(
    () => () => {
      // Offline it can't be known for sure whether a story is over, whatever the
      // phone's clock says, so the member wasn't asked. But all of them were
      // covered, and their texts couldn't be sent.
      const { earliest, latest: now, isSure } = readServerTime();
      const isOver = ({ story }: Draft) => story.expiresAt <= earliest;
      const over = Object.values(latest.current).filter(
        (one) => one.text.trim() && (!isSure || one.story.expiresAt <= now),
      );
      latest.current = {};
      for (const one of over)
        keepReply(
          one.author,
          one.story.id,
          one.text.trim(),
          isOver(one) ? null : one.story,
        );
      if (over.length)
        notify(
          over.length > 1
            ? "Replies not sent. See Messages."
            : `Reply not sent to ${over[0].author.username}. See Messages.`,
        );
    },
    [keepReply, notify],
  );

  return {
    drafts,
    /** A dialog about one is open, or about to be. */
    isRecovering: lost.length > 0,
    write: (draft: Draft) =>
      setReplies((now) => ({
        ...now,
        drafts: { ...now.drafts, [draft.story.id]: draft },
      })),
    /** Their stories are gone. */
    lose: (ids: readonly string[]) =>
      setReplies((now) =>
        ids.some((id) => id in now.drafts) ? withLost(now, ids) : now,
      ),
  };
}

/** Notices when stories go that aren't open, but have something written. */
export function DraftWatch({
  authorId,
  drafts,
  onLost,
}: {
  authorId: Id<"profiles">;
  drafts: readonly Draft[];
  onLost: (ids: readonly string[]) => void;
}) {
  const data = useQuery(api.stories.byAuthor, { authorId });
  const { earliest } = useServerTime(
    drafts.map(({ story }) => story.expiresAt),
  );
  const gone = drafts.filter(
    ({ story }) =>
      earliest >= story.expiresAt ||
      (data !== undefined && !data?.stories.some(({ id }) => id === story.id)),
  );
  const report = useRef<() => void>(undefined);
  useEffect(() => {
    report.current = () => onLost(gone.map(({ story }) => story.id));
  });
  const key = gone.map(({ story }) => story.id).join();
  useEffect(() => {
    if (key) report.current?.();
  }, [key]);
  return null;
}
