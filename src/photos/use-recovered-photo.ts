import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { currentChoice, type Choice } from "./picker-lock";
import {
  recoverPhoto,
  takeRecovered,
  type ChatDraft,
  type Photo,
  type PickerPurpose,
} from "./picker";

export type Recovered = {
  id: string;
  purpose: PickerPurpose;
  photos: Photo[];
  /** What the message in a chat already had. */
  draft?: ChatDraft;
};

/** Finishes choosing a photo that Android interrupted by closing the app. */
export function useRecoveredPhoto(
  userId: string | null | undefined,
  onPost: (photo: Photo) => void,
) {
  // Those no screen has taken yet. They stay stored until one does.
  const [waiting, setWaiting] = useState<Recovered[]>([]);
  const [delivered] = useState(() => new Set<string>());
  const recoverNext = useRef<() => unknown>(undefined);
  useEffect(() => {
    if (!userId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function recover(interrupted: Choice) {
      const found = await recoverPhoto(userId!, interrupted, delivered);
      if (!found) return;
      if (!current) {
        // Nobody got it, so it can be found again.
        delivered.delete(found.id);
        return;
      }
      const { purpose, photos } = found;
      if (purpose.kind === "post") {
        onPost(photos[0]);
        takeRecovered(found.id).catch(() => {});
        return;
      }
      setWaiting((now) => [...now, found]);
      if (purpose.kind === "chat")
        router.navigate({
          pathname: "/chat/[id]",
          params: { id: purpose.to },
        });
      else router.navigate("/account");
    }
    recoverNext.current = () => current && recover(null);
    // One that starts while this waits isn't the one to recover.
    function recoverLater() {
      const interrupted = currentChoice();
      timer = setTimeout(() => recover(interrupted), 2000);
    }
    // Android starts the app again underneath the gallery or camera when the
    // member returns to it. Nothing has been chosen until that closes, and
    // there's only one chance to ask.
    if (AppState.currentState === "active") {
      // One that has just started is about to cover the app, which ends the wait.
      if (currentChoice()) recoverLater();
      else recover(null);
    }
    // The screen can also be rebuilt without a restart. An ordinary choice has
    // finished by the time this runs, and leaves nothing to recover.
    const subscription = AppState.addEventListener("change", (state) => {
      clearTimeout(timer);
      if (state === "active") recoverLater();
    });
    return () => {
      current = false;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [userId, onPost, delivered]);
  const recovered = waiting.at(0);
  return {
    recovered,
    /** Called by the screen that uses the photo, so it's only used once. */
    takeRecovered() {
      if (!recovered) return;
      setWaiting((now) => now.filter((one) => one !== recovered));
      // An earlier restart may have left another.
      takeRecovered(recovered.id)
        .catch(() => {})
        .then(() => recoverNext.current?.());
    },
  };
}
