import { useRef, useState } from "react";
import { showError } from "./show-error";

/**
 * Shows an on/off choice immediately while it saves. Once the request settles
 * the server value takes over again, which also undoes a failed change.
 */
export function usePendingFlags(
  errorTitle: string,
  send: (id: string, value: boolean) => Promise<unknown>,
) {
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const latest = useRef(new Map<string, number>());

  async function set(id: string, value: boolean) {
    const turn = (latest.current.get(id) ?? 0) + 1;
    latest.current.set(id, turn);
    setPending((current) => new Map(current).set(id, value));
    try {
      await send(id, value);
    } catch (error) {
      showError(errorTitle, error);
    }
    // A newer tap on the same item keeps its own pending value.
    if (latest.current.get(id) !== turn) return;
    setPending((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }

  return { pending, set };
}
