import { keyIn } from "@/photos/active-saves";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { Outgoing } from "./outbox-queue";

type Delivered = FunctionReturnType<typeof api.messages.photos>["page"][number];

export type TimelinePhoto = {
  /** Stays the same while the message is being sent and after. */
  key: string;
  createdAt: number;
  position: number;
  ratio: number;
  label: string;
  /** What this phone's own files are listed under. */
  clientId?: string;
  /** Once it's delivered. */
  message?: Delivered;
  /** It couldn't be sent. */
  failed?: boolean;
};

/** Stays the same while the message is being sent and after. */
export const messageKey = (message: { messageId?: string; clientId?: string }) =>
  message.clientId || message.messageId || "";

export const photoKey = (
  message: { messageId?: string; clientId?: string },
  position: number,
) => keyIn(messageKey(message), position);

/** Where a photo belongs in the chat, also once it has been deleted. */
export type Place = Pick<TimelinePhoto, "createdAt" | "position">;

type Loaded = {
  /** Newest first, as they load going back. */
  older: readonly Delivered[];
  /** Oldest first. */
  newer: readonly Delivered[];
  /** Whether nothing is left to load on that side. */
  atStart: boolean;
  atEnd: boolean;
};

/**
 * Every photo of a chat that's loaded so far, oldest first, and in the order
 * they were chosen within a message.
 */
export function photoTimeline(
  { older, newer, atStart, atEnd }: Loaded,
  outgoing: readonly Outgoing[],
  /** The message that was opened, which is always included. */
  opened?: string,
): {
  photos: TimelinePhoto[];
  /**
   * Whether the opened message was sent before anything that's loaded. What
   * comes after its photos is only known once older ones have loaded.
   */
  apart: boolean;
} {
  const delivered = [...older].reverse().concat(newer);
  const arrived = new Set(delivered.map(({ clientId }) => clientId));
  const first = delivered.at(0)?.createdAt ?? Infinity;
  const last = delivered.at(-1)?.createdAt ?? -Infinity;
  const own = outgoing.find(({ clientId }) => clientId === opened);
  // There may be more in between, so until that's there, only its own photos are
  // certain to be next to it.
  const apart =
    !!own && !arrived.has(own.clientId) && !atStart && own.createdAt < first;
  const pending = outgoing.filter(
    ({ clientId, createdAt }) =>
      !arrived.has(clientId) &&
      // The same goes for any other one beyond what's loaded.
      (clientId === opened ||
        (!apart &&
          (atStart || createdAt > first) && (atEnd || createdAt < last))),
  );
  const label = (index: number, count: number, text: string) =>
    [count > 1 ? `Photo ${index + 1} of ${count}` : "Photo", text]
      .filter(Boolean)
      .join(", ");
  const groups: { createdAt: number; photos: TimelinePhoto[] }[] = [
    ...(apart ? [] : delivered).map((message) => ({
      createdAt: message.createdAt,
      photos: message.photos.map(({ position, ratio }, i) => ({
        key: photoKey(
          { messageId: message.id, clientId: message.clientId },
          position,
        ),
        createdAt: message.createdAt,
        position,
        ratio,
        label: label(i, message.photos.length, message.text),
        clientId: message.clientId,
        message,
      })),
    })),
    ...pending.map(({ clientId, createdAt, photos, text, error }) => ({
      createdAt,
      photos: photos.map(({ file }, position) => ({
        key: photoKey({ clientId }, position),
        createdAt,
        position,
        ratio: file.width / file.height || 1,
        label: label(position, photos.length, text),
        clientId,
        failed: !!error,
      })),
    })),
  ];
  const photos = groups
    .sort((a, b) => a.createdAt - b.createdAt)
    .flatMap(({ photos }) => photos);
  return { photos, apart };
}

/**
 * What's before and after a photo. One that has been deleted keeps its `place`,
 * whatever has loaded or gone around it since.
 */
export function around<T extends Place & { key: string }>(
  items: readonly T[],
  current: string,
  place?: Place,
) {
  const index = items.findIndex(({ key }) => key === current);
  if (index >= 0)
    return { item: items[index], before: index, after: items.length - index - 1 };
  if (!place) return { before: 0, after: 0 };
  const later = items.findIndex(
    ({ createdAt, position }) =>
      (createdAt - place.createdAt || position - place.position) > 0,
  );
  const before = later < 0 ? items.length : later;
  return { before, after: items.length - before };
}
