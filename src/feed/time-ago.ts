import { useEffect, useState } from "react";

export function timeAgo(then: number, now: number) {
  const minutes = Math.floor((now - then) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h ago`;
  const days = Math.floor(minutes / (60 * 24));
  return days < 7
    ? `${days}d ago`
    : new Date(then).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      });
}

/** The current time, refreshed often enough for relative labels. */
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
