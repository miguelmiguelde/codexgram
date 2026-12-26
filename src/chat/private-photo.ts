import { useAuth } from "@clerk/expo";
import type { ImageSource } from "expo-image";
import { useEffect, useState } from "react";

const site = process.env.EXPO_PUBLIC_CONVEX_SITE_URL;

/**
 * A chat photo, requested with the member's own sign-in token. The address
 * alone opens nothing, so there is no link worth copying.
 */
export function usePrivatePhoto(
  messageId: string | undefined,
  size: "full" | "thumbnail",
) {
  const { getToken, userId } = useAuth();
  const [source, setSource] = useState<ImageSource>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!messageId) return;
    let current = true;
    getToken({ template: "convex", skipCache: attempt > 0 }).then(
      (token) => {
        if (!current) return;
        const path = `chat-photos/${messageId}/${size}`;
        setSource({
          uri: `${site}/${path}`,
          headers: { Authorization: `Bearer ${token}` },
          // Separate for each member, in case two of them share a phone.
          cacheKey: `${userId}/${path}`,
        });
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
    // `getToken` changes identity on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageId, size, userId, attempt]);

  function retry() {
    setFailed(false);
    setAttempt((count) => count + 1);
  }

  return {
    source,
    failed,
    retry,
    /** Tokens last a minute, so the first failure may just be an old one. */
    onError: () => (attempt === 0 ? retry() : setFailed(true)),
  };
}
