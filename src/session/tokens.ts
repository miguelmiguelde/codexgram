export type AuthProblem = "retrying" | "failed";

type Options = {
  /** Asks Clerk for this session's token. */
  getToken: (skipCache: boolean) => Promise<string | null>;
  /** False once the member has signed out or switched accounts. */
  isActive: () => boolean;
  /** Whether asking again can't help, such as a missing token template. */
  isPermanent: (error: unknown) => boolean;
  onProblem: (problem: AuthProblem | undefined) => void;
  wait?: (ms: number) => Promise<void>;
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// How often Clerk may answer without a token before that counts as final.
const maxEmpty = 4;

/**
 * Gets tokens for Convex, which stops asking for good after two empty answers.
 * Lost connections are retried for as long as the session lasts. A refusal
 * that won't change is reported instead, so the member can act on it.
 *
 * Only the newest request keeps asking. An older one that's still trying stops,
 * and resolves to whatever the newest gets.
 */
export function createTokenFetcher({
  getToken,
  isActive,
  isPermanent,
  onProblem,
  wait = sleep,
}: Options) {
  let turn = 0;
  let newest: Promise<string | null>;

  return function fetchToken(skipCache: boolean) {
    newest = ask(skipCache, ++turn);
    return newest;
  };

  async function ask(skipCache: boolean, own: number): Promise<string | null> {
    let empty = 0;
    for (let delay = 1000; isActive(); delay = Math.min(delay * 2, 30000)) {
      if (own !== turn) return newest;
      try {
        const token = await getToken(skipCache || empty > 0);
        // Whatever arrives after the session ended belongs to nobody.
        if (!isActive()) return null;
        if (own !== turn) return newest;
        if (token) {
          onProblem(undefined);
          return token;
        }
        if (++empty === maxEmpty) {
          onProblem("failed");
          return null;
        }
      } catch (error) {
        if (!isActive()) return null;
        if (own !== turn) return newest;
        if (isPermanent(error)) {
          console.warn("Clerk refused a token for Convex.", error);
          onProblem("failed");
          return null;
        }
      }
      onProblem("retrying");
      await wait(delay);
    }
    return null;
  }
}

/** Clerk's 4xx answers don't change by asking again, except rate limits. */
export function isPermanentAuthError(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return (
    typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  );
}

/** When a token stops working, in milliseconds, or 0 if it can't be read. */
export function expiry(token: string) {
  try {
    const body = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return Number(JSON.parse(atob(body)).exp) * 1000 || 0;
  } catch {
    return 0;
  }
}
