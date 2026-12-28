import { useOutbox } from "@/chat/Outbox";
import { PhotoViewer } from "@/feed/PhotoViewer";
import { useMemberPhoto } from "@/photos/MemberPhoto";
import { routeId } from "@/route-id";
import { useQuery } from "convex/react";
import { useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { api } from "../../convex/_generated/api";

/**
 * `message` once it's delivered, `client` for one sent from this phone, and
 * `position` for which of its photos, from 0.
 */
export default function ChatPhotoViewer() {
  const params = useLocalSearchParams<{
    message?: string;
    client?: string;
    position?: string;
  }>();
  const { items, sentPhotos, delivered, forgetPhoto, hold } = useOutbox();
  const position = Number(params.position) || 0;
  const client = typeof params.client === "string" ? params.client : "";
  // The outbox only remembers the latest photos, and this one while it's open.
  useEffect(() => hold(client), [hold, client]);
  // One opened while sending gets its message once that's delivered.
  const message = routeId(params.message) ?? routeId(delivered[client]);
  // Without its file, it can be shown as soon as it arrives.
  const sending = items.some((item) => item.clientId === client && !item.error);
  // Either member can delete it while it's open, and this phone has a copy.
  const deleted =
    useQuery(api.messages.hasPhoto, message ? { messageId: message } : "skip") ===
    false;
  const local: string | undefined = sentPhotos[client]?.[position];
  const remote = useMemberPhoto(
    local || !message
      ? undefined
      : `/chat-photos/${message}/full${position ? `/${position}` : ""}`,
  );
  const source = local ?? remote.source;
  return (
    <PhotoViewer
      fallback="/messages"
      photo={
        deleted || remote.failed || (!local && !message && !sending)
          ? null
          : source
            ? {
                source,
                label: "Photo",
                // Corrected as soon as the photo loads.
                ratio: 1,
                cachePolicy: "memory",
                onError: local ? () => forgetPhoto(client) : remote.onError,
              }
            : undefined
      }
    />
  );
}
