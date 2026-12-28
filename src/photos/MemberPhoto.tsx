import { config } from "@/config";
import { useSessionState } from "@/session/ConvexSession";
import { Image, type ImageProps, type ImageSource } from "expo-image";
import { useEffect, useState } from "react";

/**
 * A photo from our backend, requested with the member's own sign-in token. The
 * address alone opens nothing, so there is no link worth copying.
 */
export function useMemberPhoto(path: string | undefined) {
  const { userId, photoToken } = useSessionState();
  // Reusing a recent token avoids a blank frame. It's kept even once a newer
  // one exists, because a changed source would load the photo again.
  const request = (token: string): ImageSource => ({
    uri: config!.convexSiteUrl + path,
    headers: { Authorization: `Bearer ${token}` },
    // Separate for each member, in case two of them share a phone.
    cacheKey: `${userId}${path}`,
  });
  const [loaded, setLoaded] = useState(() => {
    const token = path && photoToken.peek();
    return token ? { path, source: request(token) } : undefined;
  });
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const source = loaded?.path === path ? loaded?.source : undefined;

  useEffect(() => {
    if (!path || (source && attempt === 0)) return;
    let current = true;
    photoToken.get(attempt > 0).then(
      (token) => {
        if (!current) return;
        if (token) setLoaded({ path, source: request(token) });
        else setFailed(true);
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
    // The source is what this sets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, attempt, photoToken]);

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

/** Posts and profile pictures. Kept on disk until the member signs out. */
function Remote({ path, onError, ...props }: Props & { path: string }) {
  const photo = useMemberPhoto(path);
  const { failed } = photo;
  useEffect(() => {
    if (failed) onError?.();
    // Only when it fails, not when the caller renders again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed]);
  return <Image {...props} source={photo.source} onError={photo.onError} />;
}

type Props = Omit<ImageProps, "source" | "onError"> & { onError?: () => void };

/** Shows a photo from the backend, a file on this phone, or a public link. */
export function MemberPhoto({
  source,
  ...props
}: Props & { source: string | number }) {
  return typeof source === "string" && source.startsWith("/") ? (
    // A list can reuse this for another photo, which starts from scratch.
    <Remote key={source} path={source} {...props} />
  ) : (
    <Image source={source} {...props} />
  );
}
