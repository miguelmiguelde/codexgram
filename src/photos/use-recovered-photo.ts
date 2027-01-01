import { Alert } from "@/alert";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { currentChoice, isRecoveryPutOff, type Choice } from "./picker-lock";
import { videoProblem } from "@/video/asset";
import { recoverPhoto, takeRecovered, usable, type Photo } from "./picker";
import type { Interrupted } from "./picker-purpose";

export type Recovered = Interrupted;

/**
 * Finishes choosing a photo that Android interrupted by closing the app. One at
 * a time: the next is only looked for once a screen has used or dismissed the
 * last, and never while an editor is open.
 */
export function useRecoveredPhoto(
  userId: string | null | undefined,
  onPost: (photo: Photo) => void,
) {
  // The one that's not finished with. It stays stored until it is.
  const [recovered, setRecovered] = useState<Recovered>();
  const [delivered] = useState(() => new Set<string>());
  /** From the start of a search until what it found is finished with. */
  const busy = useRef(false);
  const unfinished = useRef<string>(undefined);
  /** Open editors. */
  const holds = useRef(0);
  /** The choice of a search that had to wait. */
  const postponed = useRef<{ interrupted: Choice }>(undefined);
  const recover = useRef<(interrupted: Choice) => unknown>(undefined);

  /** Does the search that had to wait, if there was one. */
  const resume = useCallback(() => {
    if (!postponed.current || busy.current || holds.current) return;
    const { interrupted } = postponed.current;
    postponed.current = undefined;
    recover.current?.(interrupted);
  }, []);

  useEffect(() => {
    if (!userId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let pause = 2500;
    /**
     * Leaves out videos that can't be shared, as for any other choice, and says
     * so. Null if nothing else was chosen.
     */
    async function check(found: Recovered | null) {
      if (!found || !current || holds.current) return found;
      if (!found.photos.some(videoProblem)) return found;
      // First, or it would be told once more if the app closes during this.
      if (found.photos.every(videoProblem))
        await takeRecovered(found.id).catch(() => {});
      const photos = await usable(found.photos);
      if (photos.length) return { ...found, photos };
      // An earlier restart may have left another.
      postponed.current ??= { interrupted: null };
      return null;
    }
    async function search(interrupted: Choice) {
      if (!current) return;
      if (busy.current || holds.current) {
        postponed.current = { interrupted };
        return;
      }
      busy.current = true;
      const found = await recoverPhoto(userId!, interrupted, delivered)
        .then(check)
        .catch(() => null);
      if (!found || !current || holds.current) {
        busy.current = false;
        if (found) {
          // Nobody got it, so it can be found again.
          delivered.delete(found.id);
          postponed.current ??= { interrupted: null };
        } else if (
          current &&
          isRecoveryPutOff() &&
          AppState.currentState === "active"
        ) {
          // 5 seconds, 10, 20, up to a minute, while the app is in front.
          pause = Math.min(pause * 2, 60_000);
          clearTimeout(retry);
          retry = setTimeout(() => search(null), pause);
        }
        resume();
        return;
      }
      const { id, purpose, photos } = found;
      // A chat tells it itself, and gets its message back. The others have
      // nothing to show without a photo.
      if (found.isLost && purpose.kind !== "chat") {
        Alert.alert(
          // It can't be told any more which of the two it was.
          purpose.kind === "avatar"
            ? "Your photo wasn’t added"
            : "Your photo or video wasn’t added",
          "Android closed Codexgram while you were choosing it, and it couldn’t be read after that. Please choose it again.",
        );
        await takeRecovered(id).catch(() => {});
        busy.current = false;
        postponed.current ??= { interrupted: null };
        resume();
        return;
      }
      unfinished.current = id;
      setRecovered(found);
      if (purpose.kind === "post") onPost(photos[0]);
      else if (purpose.kind === "chat")
        router.navigate({
          pathname: "/chat/[id]",
          params: { id: purpose.to },
        });
      // The preview of a story opens by itself, above Home.
      else router.navigate(purpose.kind === "story" ? "/home" : "/account");
    }
    recover.current = search;
    // One that starts while this waits isn't the one to recover.
    function recoverLater() {
      const interrupted = currentChoice();
      timer = setTimeout(() => search(interrupted), 2000);
    }
    // Android starts the app again underneath the gallery or camera when the
    // member returns to it. Nothing has been chosen until that closes, and
    // there's only one chance to ask.
    if (AppState.currentState === "active") {
      // One that has just started is about to cover the app, which ends the wait.
      if (currentChoice()) recoverLater();
      else search(null);
    }
    // The screen can also be rebuilt without a restart. An ordinary choice has
    // finished by the time this runs, and leaves nothing to recover.
    const subscription = AppState.addEventListener("change", (state) => {
      clearTimeout(timer);
      clearTimeout(retry);
      if (state === "active") recoverLater();
    });
    return () => {
      current = false;
      clearTimeout(timer);
      clearTimeout(retry);
      subscription.remove();
    };
  }, [userId, onPost, delivered, resume]);

  return {
    recovered,
    /** Called by the screen that's finished with it, so it's only used once. */
    takeRecovered() {
      if (!recovered || unfinished.current !== recovered.id) return;
      unfinished.current = undefined;
      setRecovered(undefined);
      takeRecovered(recovered.id)
        .catch(() => {})
        .then(() => {
          busy.current = false;
          // An earlier restart may have left another.
          postponed.current ??= { interrupted: null };
          resume();
        });
    },
    /** For an editor that mustn't be navigated away from. Returns its end. */
    holdRecovery: useCallback(() => {
      holds.current++;
      return () => {
        holds.current--;
        resume();
      };
    }, [resume]),
  };
}
