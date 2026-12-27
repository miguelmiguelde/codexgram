import { useEffect } from "react";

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
