import { useOutbox } from "@/chat/Outbox";
import { PhotoViewer } from "@/feed/PhotoViewer";
import { useMemberPhoto } from "@/photos/MemberPhoto";
import { routeId } from "@/route-id";
import { useLocalSearchParams } from "expo-router";

/** `message` once it's delivered, `client` for one sent from this phone. */
export default function ChatPhotoViewer() {
  const params = useLocalSearchParams<{ message?: string; client?: string }>();
  const message = routeId(params.message);
  const { sentPhotos, forgetPhoto } = useOutbox();
  const client = typeof params.client === "string" ? params.client : "";
  const local: string | undefined = sentPhotos[client];
  const remote = useMemberPhoto(
    local || !message ? undefined : `/chat-photos/${message}/full`,
  );
  const source = local ?? remote.source;
  return (
    <PhotoViewer
      fallback="/messages"
      photo={
        remote.failed || (!local && !message)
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
