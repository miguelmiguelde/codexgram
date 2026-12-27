type Options = {
  /** Says the member is online. Resolves to a token for `leave`. */
  beat: () => Promise<string>;
  /** Says they've left. Has to work without the session, and never throw. */
  leave: (token: string) => void;
  interval: number;
};

/**
 * Reports the member as online until stopped. Replaces the presence package's
 * hook, where one refused request blocks every later one.
 */
export function startHeartbeat({ beat, leave, interval }: Options) {
  let token: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  let active = true;
  let failures = 0;

  async function tick() {
    clearTimeout(timer);
    if (!active) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      token = await beat();
      failures = 0;
    } catch {
      failures++;
    }
    running = false;
    if (!active) {
      depart();
      return;
    }
    const soon = again;
    again = false;
    timer = setTimeout(
      tick,
      soon ? 0 : failures ? Math.min(2000 * 2 ** (failures - 1), interval) : interval,
    );
  }

  function depart() {
    clearTimeout(timer);
    if (token) leave(token);
    token = undefined;
  }

  tick();
  return {
    pause() {
      active = false;
      depart();
    },
    resume() {
      active = true;
      tick();
    },
  };
}
