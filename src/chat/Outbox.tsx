import { usePhotoUpload } from "@/feed/use-photo-upload";
import { useNotice } from "@/Notice";
import { useMutation } from "convex/react";
import { randomUUID } from "expo-crypto";
import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { api } from "../../convex/_generated/api";
import { OutboxQueue } from "./outbox-queue";

const OutboxContext = createContext<OutboxQueue | null>(null);

/** Mounted once per session, so nothing carries over to the next member. */
export function OutboxProvider({ children }: { children: ReactNode }) {
  const deliver = useMutation(api.messages.send);
  const abandon = useMutation(api.media.abandon);
  const { send, verify } = usePhotoUpload();
  const notify = useNotice();
  const [queue] = useState(
    () =>
      new OutboxQueue({
        upload: (photo, to, onProgress, signal) =>
          send(photo, { purpose: "message", to }, onProgress, signal),
        verify,
        deliver,
        abandon: (mediaIds) => abandon({ mediaIds }),
        // The story is still open, or something else by now.
        onReplied: ({ username }, isSent, isAlone) => {
          const what = isAlone ? "Message" : "Reply";
          notify(
            isSent
              ? `${what} sent`
              : `${what} not sent to ${username}. See Messages.`,
          );
        },
        newId: randomUUID,
      }),
  );
  return (
    <OutboxContext.Provider value={queue}>{children}</OutboxContext.Provider>
  );
}

export function useOutbox() {
  const queue = useContext(OutboxContext);
  if (!queue) throw new Error("Missing OutboxProvider");
  const state = useSyncExternalStore(queue.subscribe, queue.getState);
  const { send, share, reply, sendAlone, retry, discard, hold } = queue;
  const { forgetPhoto, forgetPost, forgetStory, keepReply, find, resendReply } =
    queue;
  return {
    ...state,
    send,
    share,
    reply,
    sendAlone,
    resendReply,
    keepReply,
    find,
    retry,
    discard,
    forgetPhoto,
    forgetPost,
    forgetStory,
    hold,
  };
}
