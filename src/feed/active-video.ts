import type { Post } from "./posts";

type Part = { top: number; height: number };

/**
 * How much of something is in view, from 0 to 1. One that's taller than the view
 * counts as whole once it fills it.
 */
export function shownPart(
  { top, height }: Part,
  { top: viewTop, height: viewHeight }: Part,
) {
  const most = Math.min(height, viewHeight);
  if (!(most > 0)) return 0;
  const shown =
    Math.min(top + height, viewTop + viewHeight) - Math.max(top, viewTop);
  return Math.max(0, shown) / most;
}

/** Less than this isn't enough to watch it. */
export const enough = 0.6;

/**
 * Which video in a feed to play: the one that shows the most. If that's several,
 * the one that's playing already, or else the first.
 */
export function pickVideo(
  posts: readonly Pick<Post, "id" | "video">[],
  shownOf: (id: Post["id"]) => number,
  current: string | undefined,
) {
  let best: { id: string; shown: number } | undefined;
  for (const { id, video } of posts) {
    if (!video) continue;
    const shown = shownOf(id);
    if (shown < enough) continue;
    if (!best || shown > best.shown || (shown === best.shown && id === current))
      best = { id, shown };
  }
  return best?.id;
}

/** The video that the member started, and how much of it was in view. */
export type Choice = { id: string; shown: number };

/** So that a layout that's a hair different isn't a change. */
const slack = 0.01;

/**
 * Whether to stay with what the member started. New data or another video that
 * shows as much isn't a reason to leave it. It's over once the video is gone or
 * moves out of view. One that was hardly in view may stay so, but not go further.
 */
export function keepsChoice(
  posts: readonly Pick<Post, "id" | "video">[],
  shownOf: (id: string) => number,
  choice: Choice,
) {
  if (!posts.some(({ id, video }) => id === choice.id && video)) return false;
  const shown = shownOf(choice.id);
  if (!shown || shown < Math.min(enough, choice.shown) - slack) return false;
  choice.shown = Math.max(choice.shown, shown);
  return true;
}
