import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { Outgoing } from "./outbox-queue";

type Delivered = FunctionReturnType<typeof api.messages.photos>["page"][number];

export type TimelinePhoto = {
  /** Stays the same while the message is being sent and after. */
  key: string;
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

export const photoKey = (
  message: { messageId?: string; clientId?: string },
  position: number,
) => `${message.clientId || message.messageId}/${position}`;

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
): TimelinePhoto[] {
  const delivered = [...older].reverse().concat(newer);
  const arrived = new Set(delivered.map(({ clientId }) => clientId));
  const first = delivered.at(0)?.createdAt ?? Infinity;
  const last = delivered.at(-1)?.createdAt ?? -Infinity;
  const pending = outgoing.filter(
    ({ clientId, createdAt }) =>
      !arrived.has(clientId) &&
      // One beyond what's loaded would hide that there's more in between.
      (clientId === opened ||
        ((atStart || createdAt > first) && (atEnd || createdAt < last))),
  );
  const label = (index: number, count: number, text: string) =>
    [count > 1 ? `Photo ${index + 1} of ${count}` : "Photo", text]
      .filter(Boolean)
      .join(", ");
  const groups: { createdAt: number; photos: TimelinePhoto[] }[] = [
    ...delivered.map((message) => ({
      createdAt: message.createdAt,
      photos: message.photos.map(({ position, ratio }, i) => ({
        key: photoKey(
          { messageId: message.id, clientId: message.clientId },
          position,
        ),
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
        position,
        ratio: file.width / file.height || 1,
        label: label(position, photos.length, text),
        clientId,
        failed: !!error,
      })),
    })),
  ];
  return groups
    .sort((a, b) => a.createdAt - b.createdAt)
    .flatMap(({ photos }) => photos);
}

/**
 * What's before and after a photo. One that has been deleted keeps the place it
 * had in `seen`, the keys from when it was last there.
 */
export function around<T extends { key: string }>(
  items: readonly T[],
  current: string,
  seen: readonly string[],
) {
  const index = items.findIndex(({ key }) => key === current);
  if (index >= 0)
    return { item: items[index], before: index, after: items.length - index - 1 };
  const place = seen.indexOf(current);
  const earlier = new Set(place < 0 ? [] : seen.slice(0, place));
  const before = items.findLastIndex(({ key }) => earlier.has(key)) + 1;
  return { before, after: place < 0 ? 0 : items.length - before };
}
