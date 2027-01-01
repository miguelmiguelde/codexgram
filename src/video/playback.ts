/**
 * Whose turn it is to play. There's only ever one, whatever is open on top of
 * what, so two videos can't be heard at once.
 */

/** A higher one always comes before a lower one. */
export const levels = {
  /** In a feed, a post or a story. */
  screen: 0,
  /** Something covers the screens without being one, and is silent itself. */
  cover: 1,
  /** A video in what covers them, before it's shared. */
  preview: 2,
  /** The gallery and camera. iOS opens them without leaving the app. */
  picker: 3,
};

type Claim = { level: number; start?: () => void; stop?: () => void };

/** The one that plays is the last. */
let claims: readonly Claim[] = [];

function change(next: readonly Claim[]) {
  const before = claims.at(-1);
  const after = next.at(-1);
  claims = next;
  if (before === after) return;
  // In this order, so that not even a moment of both is heard.
  before?.stop?.();
  // Stopping one may have changed whose turn it is.
  if (claims.at(-1) === after) after?.start?.();
}

/**
 * Asks to play. `start` is called when it's this one's turn, which can be at
 * once, and `stop` when it no longer is. Returns how to give it up.
 */
export function claimPlayback(
  level: number,
  { start, stop }: Omit<Claim, "level"> = {},
) {
  const claim: Claim = { level, start, stop };
  const above = claims.filter((other) => other.level > level);
  const below = claims.filter((other) => other.level <= level);
  change([...below, claim, ...above]);
  return () => {
    if (claims.includes(claim))
      change(claims.filter((other) => other !== claim));
  };
}
