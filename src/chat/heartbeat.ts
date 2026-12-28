type Options = {
  /** Says the member is online for this visit. Resolves to a token for `leave`. */
  beat: (visit: string) => Promise<string>;
  /** Says a visit is over. Has to work without the session, and never throw. */
  leave: (token: string) => void;
  /** An ID nobody has used before. */
  newVisit: () => string;
  interval: number;
};

/**
 * Reports the member as online until stopped. Replaces the presence package's
 * hook, where one refused request blocks every later one.
 *
 * Leaving travels separately from the heartbeats, so it can arrive after the
 * member is back. Each return is therefore a new visit, which a late goodbye
 * from the one before can't end.
 */
export function startHeartbeat({ interval, ...options }: Options) {
  let end: (() => void) | undefined;
  const heartbeat = {
    pause() {
      end?.();
      end = undefined;
    },
    resume() {
      end ??= startVisit({ interval, ...options });
    },
  };
  heartbeat.resume();
  return heartbeat;
}

/** Returns a function that ends the visit. */
function startVisit({ beat, leave, newVisit, interval }: Options) {
  const visit = newVisit();
  let token: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  let failures = 0;

  async function tick() {
    try {
      token = await beat(visit);
      failures = 0;
    } catch {
      failures++;
    }
    if (over) {
      // This one may have arrived after the goodbye, and started it again.
      if (token) leave(token);
      return;
    }
    timer = setTimeout(
      tick,
      failures ? Math.min(2000 * 2 ** (failures - 1), interval) : interval,
    );
  }

  tick();
  return () => {
    over = true;
    clearTimeout(timer);
    if (token) leave(token);
  };
}
