import { dayLabel, daysBetween } from "./time";

type Entry = { key: string; createdAt: number };

/**
 * One newest-first list of messages on their way and messages delivered. A
 * message that appears in both is the delivered one. At the same moment, the
 * one still on its way comes after.
 */
export function mergeMessages<T extends Entry>(
  pending: readonly T[],
  delivered: readonly T[],
) {
  const arrived = new Set(delivered.map(({ key }) => key));
  // Sorting keeps the order of equal entries, so pending ones stay first.
  return [...pending.filter(({ key }) => !arrived.has(key)), ...delivered].sort(
    (a, b) => b.createdAt - a.createdAt,
  );
}

/** The date to show above a message, if it's the first one of its day. */
export function dayAbove(
  messages: readonly Entry[],
  index: number,
  now: number,
  /** Whether every older message is loaded. */
  complete: boolean,
) {
  const { createdAt } = messages[index];
  const older = messages[index + 1];
  const startsDay = older
    ? daysBetween(older.createdAt, createdAt) > 0
    : complete;
  return startsDay ? dayLabel(createdAt, now) : undefined;
}

type Seen = { id?: string; outgoing: boolean; createdAt: number };

/** The newest received message among those on screen, or the one before. */
export function newestSeen<T extends Seen>(
  visible: readonly T[],
  previous?: T,
): T | undefined {
  let newest = previous;
  for (const message of visible)
    if (
      message.id &&
      !message.outgoing &&
      message.createdAt > (newest?.createdAt ?? 0)
    )
      newest = message;
  return newest;
}
