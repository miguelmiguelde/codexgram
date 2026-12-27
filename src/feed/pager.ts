type Item = { id: string };

/**
 * The pages to swipe through, always including the selected post.
 *
 * `last` is where that post was last seen in the list, or undefined if it
 * hasn't been found yet. Until then it's the only page. If it's deleted while
 * open it keeps its place, so the screen doesn't jump to a different post.
 */
export function pagerItems<T extends Item>(
  posts: readonly T[],
  selected: string,
  last: number | undefined,
): (T | Item)[] {
  if (posts.some(({ id }) => id === selected)) return [...posts];
  if (last === undefined) return [{ id: selected }];
  const items: (T | Item)[] = [...posts];
  items.splice(Math.min(last, items.length), 0, { id: selected });
  return items;
}
