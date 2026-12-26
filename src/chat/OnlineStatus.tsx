import { useFeedSession } from "@/feed/FeedSession";
import { usePresence } from "@convex-dev/presence/react-native";
import { api } from "../../convex/_generated/api";

/** Tells people who follow each other that this member has the app open. */
export function OnlineStatus() {
  const { me } = useFeedSession();
  return me ? <Heartbeat id={me.id} /> : null;
}

function Heartbeat({ id }: { id: string }) {
  usePresence(api.presence, id, id, 30000);
  return null;
}
