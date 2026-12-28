import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../convex/_generated/api";

type People = FunctionReturnType<typeof api.profiles.search>;

function useDebounced<T>(value: T, delay: number) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** Searches once typing pauses. A failure is returned instead of thrown. */
export function usePeopleSearch(text: string, active: boolean) {
  const term = useDebounced(text.trim(), 300);
  const [retrying, setRetrying] = useState(false);

  // Convex keeps a failed answer until nothing asks for it, so stop briefly.
  useEffect(() => {
    if (!retrying) return;
    const timer = setTimeout(() => setRetrying(false), 300);
    return () => clearTimeout(timer);
  }, [retrying]);

  const result: People | Error | undefined = useQueries(
    useMemo(
      () =>
        active && !retrying
          ? { people: { query: api.profiles.search, args: { term } } }
          : ({} as Record<string, never>),
      [active, retrying, term],
    ),
  ).people;
  const failed = result instanceof Error;

  // Keep the last matches on screen while the next ones load.
  const [people, setPeople] = useState<People>();
  if (result && !failed && result !== people) setPeople(result);

  return { people, failed, retry: () => setRetrying(true) };
}
