import { Alert } from "@/alert";
import { keyIn, useActiveSaves } from "./active-saves";
import { Gone, NoAnswer, useGallery, type PhotoPlaces } from "./gallery";

/** After this many in a row without any answer, there's no connection. */
const maxUnanswered = 3;

type Outcome = { saved: number; gone: number; failed: number[]; total: number };

function report({ saved, gone, failed, total }: Outcome, retry: () => void) {
  if (saved === total)
    return Alert.alert(
      `${total} photos saved`,
      "You’ll find them in your photo gallery.",
    );
  const title = saved
    ? `${saved} of ${total} photos saved`
    : failed.length
      ? "Couldn’t save the photos"
      : "Photos not saved";
  const missing =
    gone === total
      ? "These photos are no longer available."
      : `${gone} ${gone === 1 ? "is" : "are"} no longer available.`;
  const message = [
    gone && missing,
    failed.length &&
      `${failed.length} couldn’t be saved. Check your connection and free space, then try again.`,
  ];
  Alert.alert(
    title,
    message.filter(Boolean).join(" "),
    failed.length
      ? [
          { text: "Not now", style: "cancel" },
          { text: "Try again", onPress: retry },
        ]
      : undefined,
  );
}

/** Saves all photos of a message to the phone's gallery. */
export function useSavePhotos() {
  const { mayAdd, add, signal } = useGallery();
  const { saves, progressOf } = useActiveSaves(signal);

  /**
   * `message` is the part of its photos' keys before the position. `find` is
   * asked for each right before it's saved. Messages don't wait for each other.
   */
  async function saveAll(
    message: string,
    positions: readonly number[],
    find: (position: number) => PhotoPlaces,
    /** From the attempts before this one, which only left these. */
    before = {
      saved: 0,
      gone: 0,
      total: positions.length,
      since: saves.now(),
    },
  ) {
    if (signal.aborted) return;
    if (saves.isBatchActive(message)) {
      Alert.alert(
        "Still saving these photos",
        "You can save them again once they’re in your gallery.",
      );
      return;
    }
    let { saved, gone } = before;
    const failed: number[] = [];
    // Tried first the next time, so the same ones can't keep them waiting.
    let untried = [...positions];
    let unanswered = 0;
    const total = positions.length;
    const { since } = before;
    const photoAt = (position: number) => keyIn(message, position);
    /** By this batch. */
    const reserved = new Map<number, (isSaved: boolean) => void>();
    const reserve = (position: number) =>
      reserved.set(position, saves.reserve(photoAt(position)));
    // Now, so none is saved alone before its turn and then again. One that's
    // being saved alone already isn't repeated if that works.
    for (const position of positions)
      if (
        !saves.find(photoAt(position)) &&
        !saves.savedSince(photoAt(position), since)
      )
        reserve(position);
    /** Whether it was saved alone since the first attempt. Waits to find out. */
    async function isSavedAlone(position: number) {
      const photo = photoAt(position);
      while (!saves.savedSince(photo, since)) {
        const other = saves.find(photo);
        if (!other) return false;
        await other;
      }
      return true;
    }
    const releaseAll = () => {
      // Does nothing for those that had their turn.
      for (const release of reserved.values()) release(false);
    };
    /** What's left to try again. */
    let left: number[] = [];
    /** Saves them one by one. Returns whether there's something to tell. */
    async function saveEach() {
      if (!(await mayAdd("Photos not saved"))) return false;
      for (const [i, position] of positions.entries()) {
        if (unanswered === maxUnanswered) break;
        untried = positions.slice(i + 1);
        let isSaved = false;
        try {
          if (reserved.has(position) || !(await isSavedAlone(position))) {
            if (signal.aborted) return false;
            if (!reserved.has(position)) reserve(position);
            await add(find(position));
          }
          isSaved = true;
          saved++;
          unanswered = 0;
        } catch (error) {
          if (error instanceof Gone) gone++;
          else {
            console.warn("Couldn't save a photo", error);
            failed.push(position);
          }
          unanswered = error instanceof NoAnswer ? unanswered + 1 : 0;
        }
        reserved.get(position)?.(isSaved);
        if (signal.aborted) return false;
        saves.setBatch(message, { done: i + 1, total });
      }
      return true;
    }
    saves.setBatch(message, { done: 0, total });
    try {
      const isDone = await saveEach().catch((error) => {
        console.warn("Couldn't save the photos", error);
        return true;
      });
      if (!isDone) return;
      releaseAll();
      // Others may have saved some of these alone, or be about to. While waiting
      // for one, another can start or end, so they're all looked at again.
      const rest = [...untried, ...failed];
      const unsaved = () =>
        rest.filter((position) => !saves.savedSince(photoAt(position), since));
      const active = () =>
        unsaved()
          .map((position) => saves.find(photoAt(position)))
          .find((other) => other);
      for (let other = active(); other; other = active()) await other;
      left = unsaved();
      saved += rest.length - left.length;
    } finally {
      releaseAll();
      saves.setBatch(message);
    }
    if (signal.aborted) return;
    const all = before.total;
    report({ saved, gone, failed: left, total: all }, () =>
      void saveAll(message, left, find, { saved, gone, total: all, since }),
    );
  }

  return { saveAll, progressOf };
}
