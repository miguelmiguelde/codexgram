import { useCallback, useEffect, useRef, useState } from "react";
import { keepsChoice, pickVideo, type Choice } from "./active-video";
import type { KeepPlace } from "./keep-place";
import type { Post } from "./posts";

/** So that nothing loads while the feed flies by. */
const settling = 200;

/** Which of the videos on Home is the one to play. */
export function useActiveVideo(posts: readonly Post[], place: KeepPlace) {
  const [active, setActive] = useState<string>();
  /** The same, but at once. */
  const current = useRef<string>(undefined);
  /** The one the member started. It comes before the one that shows the most. */
  const choice = useRef<Choice>(undefined);
  const activate = useCallback((id: string | undefined) => {
    current.current = id;
    setActive(id);
  }, []);
  const choose = useCallback(
    (id: string) => {
      choice.current = { id, shown: place.shown(id) };
      activate(id);
    },
    [place, activate],
  );

  useEffect(() => {
    let next: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const find = () => {
      const shownOf = (id: string) => place.shown(id);
      if (choice.current && keepsChoice(posts, shownOf, choice.current))
        return choice.current.id;
      choice.current = undefined;
      return pickVideo(posts, shownOf, current.current);
    };
    function look() {
      const found = find();
      if (found === next && timer) return;
      clearTimeout(timer);
      timer = undefined;
      if (found === current.current) return;
      // The one that's leaving stops now. The next one can wait.
      if (current.current) activate(undefined);
      next = found;
      if (!found) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (find() === found) activate(found);
        else look();
      }, settling);
    }
    const unwatch = place.watch(look);
    look();
    return () => {
      unwatch();
      clearTimeout(timer);
    };
  }, [posts, place, activate]);

  return { active, choose };
}
