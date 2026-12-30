import { Alert } from "@/alert";
import { useRef } from "react";
import { useActiveSaves } from "./active-saves";
import { Gone, useGallery, type PhotoPlaces } from "./gallery";

const showGone = () =>
  Alert.alert("Photo not saved", "This photo is no longer available.");

/** Saves one photo to the phone's gallery. `photo` is its `photoKey`. */
export function useSavePhoto() {
  const { mayAdd, add, signal } = useGallery();
  const { saves, isSaving } = useActiveSaves(signal);
  /** Whether the question is open. Only one is, however often it's tapped. */
  const asking = useRef(false);

  /** Saves it right away. `find` returns null if the photo is gone. */
  async function save(photo: string, find: () => PhotoPlaces | null) {
    if (signal.aborted) return;
    if (saves.find(photo)) {
      Alert.alert(
        "Still saving this photo",
        "You can save it again once it’s in your gallery.",
      );
      return;
    }
    if (!find()) return showGone();
    const release = saves.reserve(photo);
    let isSaved = false;
    try {
      if (!(await mayAdd("Photo not saved"))) return;
      // It may have been deleted while the member was asked.
      const places = find();
      if (!places) throw new Gone();
      await add(places);
      isSaved = !signal.aborted;
      if (isSaved)
        Alert.alert("Photo saved", "You’ll find it in your photo gallery.");
    } catch (error) {
      if (signal.aborted) return;
      // It may also have been deleted while it was being saved.
      if (error instanceof Gone || !find()) return showGone();
      console.warn("Couldn't save a photo", error);
      Alert.alert(
        "Couldn’t save the photo",
        "Check your connection and free space, then try again.",
      );
    } finally {
      release(isSaved);
    }
  }

  /** Asks first. `find` is only asked once the member agrees. */
  function askSave(photo: string, find: () => PhotoPlaces | null) {
    if (asking.current || saves.find(photo)) return;
    asking.current = true;
    const close = () => void (asking.current = false);
    Alert.alert(
      "Save this photo?",
      "It will be added to your device’s photo gallery.",
      [
        { text: "Cancel", style: "cancel", onPress: close },
        {
          text: "Save",
          onPress: () => {
            close();
            void save(photo, find);
          },
        },
      ],
      // Android can also close it without a button.
      { cancelable: true, onDismiss: close },
    );
  }

  return { save, askSave, isSaving };
}
