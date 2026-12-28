import { router } from "expo-router";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { currentChoice, type Choice } from "./picker-lock";
import {
  recoverPhoto,
  type ChatDraft,
  type Photo,
  type PickerPurpose,
} from "./picker";

export type Recovered = {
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
  const [recovered, setRecovered] = useState<Recovered>();
  useEffect(() => {
    if (!userId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function recover(interrupted: Choice) {
      const found = await recoverPhoto(userId!, interrupted);
      if (!current || !found) return;
      const { purpose, photos } = found;
      if (purpose.kind === "post") {
        onPost(photos[0]);
        return;
      }
      setRecovered(found);
      if (purpose.kind === "chat")
        router.navigate({
          pathname: "/chat/[id]",
          params: { id: purpose.to },
        });
      else router.navigate("/account");
    }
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
  }, [userId, onPost]);
  return {
    recovered,
    /** Called by the screen that uses the photo, so it's only used once. */
    takeRecovered: () => setRecovered(undefined),
  };
}
