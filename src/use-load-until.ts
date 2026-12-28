import { useCallback, useEffect, useState } from "react";

type Paginated = {
  status: string;
  loadMore: (count: number) => void;
};

/**
 * Keeps loading while `needed`. For lists filtered on the server, where a page
 * can come back empty with more after it, so there's nothing to scroll.
 */
export function useLoadUntil(
  { status, loadMore }: Paginated,
  needed: boolean,
  count: number,
) {
  useEffect(() => {
    if (needed && status === "CanLoadMore") loadMore(count);
  }, [needed, status, loadMore, count]);
}

/**
 * For an endless list whose pages can come back empty, or be hidden. Returns
 * what to call at the end of the list, which only asks once for each end. This
 * then keeps loading until something new is shown, or nothing is left.
 */
export function useLoadOnDemand(
  list: Paginated,
  shown: number,
  { atLeast, count }: { atLeast: number; count: number },
) {
  const [wanted, setWanted] = useState(atLeast);
  useLoadUntil(list, shown < wanted, count);
  const { status } = list;
  return useCallback(() => {
    // At the real end, asking would only render everything again.
    if (status !== "Exhausted") setWanted(Math.max(atLeast, shown + 1));
  }, [status, shown, atLeast]);
}
