import { config } from "@/config";
import { useFeedSession } from "@/feed/FeedSession";
import { useMutation } from "convex/react";
import { randomUUID } from "expo-crypto";
import { useEffect } from "react";
import { AppState } from "react-native";
import { api } from "../../convex/_generated/api";
import { startHeartbeat } from "./heartbeat";

const interval = 30000;

/** Tells people who follow each other that this member has the app open. */
export function OnlineStatus() {
  const { me } = useFeedSession();
  return me ? <Heartbeat id={me.id} /> : null;
}

/** Sent without the session, which is often ending at the same moment. */
function leave(sessionToken: string) {
  fetch(`${config!.convexUrl}/api/mutation`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: "presence:disconnect",
      args: { sessionToken },
    }),
  }).catch(() => {});
}

function Heartbeat({ id }: { id: string }) {
  const beat = useMutation(api.presence.heartbeat);
  useEffect(() => {
    const heartbeat = startHeartbeat({
      interval,
      leave,
      newVisit: randomUUID,
      beat: async (sessionId) =>
        (await beat({ roomId: id, userId: id, sessionId, interval }))
          .sessionToken,
    });
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") heartbeat.pause();
      else if (state === "active") heartbeat.resume();
    });
    return () => {
      subscription.remove();
      heartbeat.pause();
    };
  }, [id, beat]);
  return null;
}
