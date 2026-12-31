import { useLayoutEffect, useRef, useState } from "react";
import { showError } from "./show-error";

/**
 * Shows an on/off choice immediately while it saves. Once the request settles
 * the server value takes over again, which also undoes a failed change.
 * `onSaved` hears of a change that worked, unless a newer tap has replaced it.
 */
export function usePendingFlags(
  errorTitle: string,
  send: (id: string, value: boolean) => Promise<unknown>,
  onSaved?: (value: boolean) => void,
) {
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const latest = useRef(new Map<string, number>());
  // What was last asked for. A tap can come before that is rendered, or before
  // the server's answer to it is, so it's kept until then.
  const wanted = useRef(new Map<string, { value: boolean; done: boolean }>());
  useLayoutEffect(() => {
    for (const [id, { done }] of wanted.current)
      if (done && !pending.has(id)) wanted.current.delete(id);
  }, [pending]);

  async function set(id: string, value: boolean) {
    const turn = (latest.current.get(id) ?? 0) + 1;
    latest.current.set(id, turn);
    const request = { value, done: false };
    wanted.current.set(id, request);
    setPending((current) => new Map(current).set(id, value));
    try {
      await send(id, value);
      if (latest.current.get(id) === turn) onSaved?.(value);
    } catch (error) {
      // It didn't happen, so the next tap goes by what the server has.
      if (wanted.current.get(id) === request) wanted.current.delete(id);
      // After a newer tap this no longer matters. That one reports for itself.
      if (latest.current.get(id) === turn) showError(errorTitle, error);
    }
    // A newer tap on the same item keeps its own pending value.
    if (latest.current.get(id) !== turn) return;
    request.done = true;
    setPending((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }

  /** Changes it from what was last asked for, or else from `current`. */
  function toggle(id: string, current: boolean) {
    void set(id, !(wanted.current.get(id)?.value ?? current));
  }

  return { pending, set, toggle };
}
