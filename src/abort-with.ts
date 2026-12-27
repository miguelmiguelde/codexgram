/** A signal that's aborted as soon as any of these is. */
export function abortWith(...signals: (AbortSignal | undefined)[]) {
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
    release();
  };
  const release = () => {
    for (const signal of signals) signal?.removeEventListener("abort", stop);
  };
  for (const signal of signals)
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener("abort", stop);
  return {
    signal: controller.signal,
    /** Call when done, because a session's signal outlives many uploads. */
    release,
  };
}
