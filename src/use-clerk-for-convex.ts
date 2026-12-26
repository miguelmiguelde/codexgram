import { useAuth } from "@clerk/expo";
import { useEffect, useRef } from "react";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Clerk's `useAuth` for `ConvexProviderWithClerk`, which gives up for good
 * after one failed token request. This keeps asking while the member stays
 * signed in, so a dropped connection doesn't lock them out until a restart.
 */
export function useClerkForConvex() {
  const auth = useAuth();
  const { getToken, sessionId } = auth;
  const activeSession = useRef(sessionId);
  useEffect(() => {
    activeSession.current = sessionId;
  }, [sessionId]);

  async function getTokenWithRetry(options?: Parameters<typeof getToken>[0]) {
    for (let delay = 2000; ; delay = Math.min(delay * 2, 30000)) {
      try {
        return await getToken(options);
      } catch (error) {
        console.warn("Couldn’t get a Clerk token for Convex. Retrying.", error);
      }
      await wait(delay);
      if (activeSession.current !== sessionId) return null;
    }
  }

  return { ...auth, getToken: getTokenWithRetry };
}
