type SessionId = string | null | undefined;

/**
 * Whether the member who was signed in no longer is. `was` is undefined on
 * launch, when a session may have ended while the app was closed.
 */
export const sessionEnded = (was: SessionId, now: SessionId) =>
  was === undefined ? !now : was !== null && was !== now;

type Options = {
  /** Named, so a failure can be reported. `false` counts as one. */
  steps: Record<string, () => unknown>;
  /** Survives a restart, so an interrupted cleanup is finished later. */
  setPending: (pending: boolean) => Promise<unknown>;
  report?: (failed: string[]) => void;
};

/** Runs every step even if some fail. Resolves to the names of those that did. */
export async function cleanUp({ steps, setPending, report }: Options) {
  await setPending(true).catch(() => {});
  const names = Object.keys(steps);
  const results = await Promise.allSettled(
    names.map(async (name) => await steps[name]()),
  );
  const failed = names.filter((_, i) => {
    const result = results[i];
    return result.status === "rejected" || result.value === false;
  });
  if (failed.length) report?.(failed);
  else await setPending(false).catch(() => {});
  return failed;
}
