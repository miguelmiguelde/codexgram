const day = 24 * 60 * 60 * 1000;

export function clock(at: number) {
  return new Date(at).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Whole calendar days between two moments, in the phone's time zone. */
export function daysBetween(then: number, now: number) {
  const start = (at: number) => new Date(at).setHours(0, 0, 0, 0);
  return Math.round((start(now) - start(then)) / day);
}

export function dayLabel(at: number, now: number) {
  const days = daysBetween(at, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const sameYear =
    new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString("en-US", {
    weekday: days < 7 ? "long" : undefined,
    month: days < 7 ? undefined : "short",
    day: days < 7 ? undefined : "numeric",
    year: sameYear ? undefined : "numeric",
  });
}

/** Short enough for a row: 9:14 AM, Yesterday, Mon, Dec 3. */
export function inboxTime(at: number, now: number) {
  const days = daysBetween(at, now);
  if (days <= 0) return clock(at);
  if (days === 1) return "Yesterday";
  return new Date(at).toLocaleDateString(
    "en-US",
    days < 7 ? { weekday: "short" } : { month: "short", day: "numeric" },
  );
}
