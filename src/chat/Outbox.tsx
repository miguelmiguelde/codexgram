import { errorMessage } from "@/errors";
import { usePhotoUpload } from "@/feed/use-photo-upload";
import { useMutation } from "convex/react";
import { randomUUID } from "expo-crypto";
import type { ImagePickerAsset } from "expo-image-picker";
import { createContext, useContext, useState, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

export type Outgoing = {
  clientId: string;
  to: Id<"profiles">;
  text: string;
  photo?: ImagePickerAsset;
  /** From 0 to 1, for the photo. */
  progress: number;
  /** Set once the photo is stored, so a retry doesn't send it again. */
  mediaId?: Id<"media">;
  createdAt: number;
  error?: string;
};

/** Messages on their way out. They outlive the chat screen, not a restart. */
function useOutboxState() {
  const deliver = useMutation(api.messages.send);
  const upload = usePhotoUpload();
  const [items, setItems] = useState<Outgoing[]>([]);
  // Files on this phone by clientId, so sent photos aren't downloaded again.
  const [sentPhotos, setSentPhotos] = useState<Record<string, string>>({});

  const discard = (clientId: string) =>
    setItems((current) => current.filter((item) => item.clientId !== clientId));

  const change = (clientId: string, values: Partial<Outgoing>) =>
    setItems((current) =>
      current.map((item) =>
        item.clientId === clientId ? { ...item, ...values } : item,
      ),
    );

  // Convex holds a send until the phone is back online, so an error here
  // means the server refused it or the photo didn't upload.
  async function run({ clientId, to, text, photo, mediaId }: Outgoing) {
    try {
      if (photo && !mediaId) {
        mediaId = await upload.send(photo, "message", (progress) =>
          change(clientId, { progress }),
        );
        change(clientId, { mediaId, progress: 1 });
      }
      if (mediaId) await upload.verify(mediaId);
      await deliver({ clientId, to, text, mediaId });
      discard(clientId);
    } catch (failure) {
      change(clientId, { error: errorMessage(failure) });
    }
  }

  function send(to: Id<"profiles">, text: string, photo?: ImagePickerAsset) {
    const clientId = randomUUID();
    const item = {
      clientId,
      to,
      text,
      photo,
      progress: 0,
      createdAt: Date.now(),
    };
    if (photo)
      setSentPhotos((current) => ({ ...current, [clientId]: photo.uri }));
    setItems((current) => [item, ...current]);
    run(item);
  }

  function retry(item: Outgoing) {
    // The same clientId, so it can't be delivered twice.
    change(item.clientId, { error: undefined });
    run(item);
  }

  return { items, sentPhotos, send, retry, discard };
}

const OutboxContext = createContext<ReturnType<typeof useOutboxState> | null>(
  null,
);

export function OutboxProvider({ children }: { children: ReactNode }) {
  const value = useOutboxState();
  return (
    <OutboxContext.Provider value={value}>{children}</OutboxContext.Provider>
  );
}

export function useOutbox() {
  const value = useContext(OutboxContext);
  if (!value) throw new Error("Missing OutboxProvider");
  return value;
}
