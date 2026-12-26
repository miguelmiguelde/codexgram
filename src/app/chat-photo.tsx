import { useOutbox } from "@/chat/Outbox";
import { usePrivatePhoto } from "@/chat/private-photo";
import { PhotoViewer } from "@/feed/PhotoViewer";
import { useLocalSearchParams } from "expo-router";

/** `message` once it's delivered, `client` for one sent from this phone. */
export default function ChatPhotoViewer() {
  const { message, client } = useLocalSearchParams<{
    message?: string;
    client?: string;
  }>();
  const { sentPhotos } = useOutbox();
  const local = client ? sentPhotos[client] : undefined;
  const remote = usePrivatePhoto(local ? undefined : message, "full");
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
                onError: local ? undefined : remote.onError,
              }
            : undefined
      }
    />
  );
}
