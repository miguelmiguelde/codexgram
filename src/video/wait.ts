import { ConvexError } from "convex/values";

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener("abort", end);
  });

/** How often in a row the connection may fail. */
const maxFailures = 4;

/**
 * Asks whether a video is converted until it is, which usually takes less than a
 * minute. The server says when it's not worth waiting any longer.
 */
export async function waitForVideo(
  check: () => Promise<{ isReady: boolean }>,
  signal: AbortSignal,
) {
  let failures = 0;
  for (let pause = 2000; ; pause = Math.min(pause * 1.4, 8000)) {
    if (signal.aborted) throw new Error("Given up");
    try {
      if ((await check()).isReady) return;
      failures = 0;
    } catch (error) {
      // What the server says is final. A lost connection isn't.
      if (error instanceof ConvexError || ++failures === maxFailures)
        throw error;
    }
    await sleep(pause, signal);
  }
}
