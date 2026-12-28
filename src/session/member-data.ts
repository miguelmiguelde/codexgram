import { Directory, Paths } from "expo-file-system";
import { Image } from "expo-image";
import * as SecureStore from "expo-secure-store";
import { forgetPicker } from "@/photos/picker";
import { cleanUp } from "./cleanup";

const pendingKey = "cleanup-pending";

/**
 * Removes what a member leaves on this phone: downloaded photos, and the copies
 * the photo picker and camera make. Signing out must not fail because of it.
 */
export const clearMemberData = () =>
  cleanUp({
    steps: {
      "image memory cache": () => Image.clearMemoryCache(),
      "image disk cache": () => Image.clearDiskCache(),
      "picked photos": () => {
        const picked = new Directory(Paths.cache, "ImagePicker");
        if (picked.exists) picked.delete();
      },
      "unfinished photo choice": forgetPicker,
    },
    setPending: (pending) =>
      pending
        ? SecureStore.setItemAsync(pendingKey, "yes")
        : SecureStore.deleteItemAsync(pendingKey),
    report: (failed) =>
      console.warn(`Couldn’t clear ${failed.join(", ")}. Trying again later.`),
  });

export const cleanupPending = async () =>
  (await SecureStore.getItemAsync(pendingKey).catch(() => null)) !== null;
