import { useOutbox } from "@/chat/Outbox";
import {
  around,
  photoKey,
  photoTimeline,
  type Place,
  type TimelinePhoto,
} from "@/chat/photo-timeline";
import { useDeleteMessage } from "@/chat/use-delete-message";
import { PhotoViewer, type ViewerPhoto } from "@/feed/PhotoViewer";
import type { PhotoPlaces } from "@/photos/gallery";
import { useSavePhoto } from "@/photos/save-photo";
import { routeId } from "@/route-id";
import { useLoadUntil } from "@/use-load-until";
import { usePaginatedQuery } from "convex/react";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";

// How many photos to have ready on each side, and messages to load at a time.
const ahead = 3;
const pageSize = 15;

/**
 * Swipes through the photos of the chat with `chat`, starting at one of them:
 * `message` once it's delivered, `client` for one sent from this phone, and
 * `position` for which of its photos, from 0.
 */
export default function ChatPhotoViewer() {
  const params = useLocalSearchParams<{
    chat?: string;
    message?: string;
    client?: string;
    position?: string;
  }>();
  // Loading starts here and goes both ways, so an old photo opens at once.
  const [opened] = useState(() => ({
    chat: routeId(params.chat),
    message: routeId(params.message) ?? undefined,
    client: typeof params.client === "string" ? params.client : undefined,
    position: Number(params.position) || 0,
  }));
  const { chat, message, client } = opened;
  const { items, sentPhotos, forgetPhoto, hold } = useOutbox();
  const older = usePaginatedQuery(
    api.messages.photos,
    chat ? { profileId: chat, from: message, direction: "older" } : "skip",
    { initialNumItems: pageSize },
  );
  // One that's still being sent is the newest, or close to it.
  const newer = usePaginatedQuery(
    api.messages.photos,
    chat && message
      ? { profileId: chat, from: message, direction: "newer" }
      : "skip",
    { initialNumItems: pageSize },
  );
  const atStart = older.status === "Exhausted";
  const atEnd = !message || newer.status === "Exhausted";
  const { photos, apart } = photoTimeline(
    { older: older.results, newer: newer.results, atStart, atEnd },
    items.filter((item) => item.to === chat),
    client,
  );

  const [current, setCurrent] = useState(() =>
    photoKey({ messageId: message, clientId: client }, opened.position),
  );
  // Where each photo is, or was before it was deleted.
  const [places, setPlaces] = useState<Readonly<Record<string, Place>>>({});
  const moved = photos.filter(
    ({ key, createdAt }) => places[key]?.createdAt !== createdAt,
  );
  if (moved.length)
    setPlaces({
      ...places,
      ...Object.fromEntries(
        moved.map(({ key, createdAt, position }) => [
          key,
          { createdAt, position },
        ]),
      ),
    });
  const place: Place | undefined = places[current];
  const { item, before, after } = around(photos, current, place);
  const previous = photos.at(before - 1);
  const next = photos.at(photos.length - after);
  // One that isn't there at all is no reason to go through the whole chat.
  const found = !!item || !!place;
  // Loading back from the newest is also what leads to the photos after one
  // that's apart, however many of its own message come before it.
  useLoadUntil(older, found && (apart || before < ahead), pageSize);
  useLoadUntil(newer, found && after < ahead, pageSize);

  // The outbox only remembers the latest photos, and the open one.
  const held = item?.clientId ?? client ?? "";
  useEffect(() => hold(held), [hold, held]);

  const askDelete = useDeleteMessage();
  // After deleting the open photo, go on to the one that takes its place.
  const [deleted, setDeleted] = useState<string>();
  const leaving = deleted === current && !item;
  // Only back once it's certain that nothing newer is left to load.
  const neighbor = after ? next : atEnd && before ? previous : undefined;
  if (leaving && neighbor) setCurrent(neighbor.key);
  const close = leaving && !neighbor && atStart && atEnd;
  useEffect(() => {
    if (!close) return;
    if (router.canGoBack()) router.back();
    else router.replace("/messages");
  }, [close]);

  /** Empty while it's only known to be on its way. */
  const placesOf = (photo: TimelinePhoto): PhotoPlaces => ({
    file: sentPhotos[photo.clientId ?? ""]?.[photo.position],
    path:
      photo.message &&
      `/chat-photos/${photo.message.id}/full/${photo.position}`,
  });
  const { askSave, isSaving } = useSavePhoto();
  // The chat can change while the dialog is open.
  const findPlaces = (key: string) => {
    const photo = photos.find((one) => one.key === key);
    return photo ? placesOf(photo) : null;
  };
  const latest = useRef(findPlaces);
  useLayoutEffect(() => void (latest.current = findPlaces));
  const { file, path } = item ? placesOf(item) : {};

  const show = (photo: TimelinePhoto): ViewerPhoto => {
    const { key, clientId = "", ratio, label } = photo;
    const { file, path } = placesOf(photo);
    return {
      key,
      ratio,
      label,
      cachePolicy: "memory",
      source:
        file ??
        path ??
        // Without its file, it can be shown as soon as it arrives.
        (photo.failed ? null : undefined),
      onError: file ? () => forgetPhoto(clientId) : undefined,
    };
  };
  const loading = !!chat && !found && older.status === "LoadingFirstPage";
  const delivered = item?.message;
  return (
    <PhotoViewer
      fallback="/messages"
      photo={
        item
          ? show(item)
          : {
              key: current,
              // Deleted, by either member, or never there.
              source: loading || leaving ? undefined : null,
              label: "Photo",
              ratio: 1,
              cachePolicy: "memory",
            }
      }
      previous={before && previous ? show(previous) : undefined}
      next={after && next ? show(next) : undefined}
      onStep={setCurrent}
      onSave={
        file || path
          ? () => askSave(current, () => latest.current(current))
          : undefined
      }
      isSaving={isSaving(current)}
      onDelete={
        delivered &&
        (() =>
          askDelete(delivered, item.position, {
            onDeleted: () => setDeleted(current),
          }))
      }
    />
  );
}
