import { usePhotoUpload } from "@/feed/use-photo-upload";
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
  const [queue] = useState(
    () =>
      new OutboxQueue({
        upload: (photo, to, onProgress, signal) =>
          send(photo, { purpose: "message", to }, onProgress, signal),
        verify,
        deliver,
        abandon: (mediaIds) => abandon({ mediaIds }),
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
  const { send, share, retry, discard, forgetPhoto, forgetPost, hold } = queue;
  return {
    ...state,
    send,
    share,
    retry,
    discard,
    forgetPhoto,
    forgetPost,
    hold,
  };
}
