import { Directory, File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import * as SecureStore from "expo-secure-store";
import { forgetOthers, forgetPicker } from "@/photos/picker";
import { inTurn } from "@/photos/picker-lock";
import { cleanUp } from "./cleanup";

/** Holds when the session ended, so a later cleanup spares what came after. */
const pendingKey = "cleanup-pending";

const imageCaches = {
  "image memory cache": () => Image.clearMemoryCache(),
  "image disk cache": () => Image.clearDiskCache(),
};
const report = (failed: string[]) =>
  console.warn(`Couldn’t clear ${failed.join(", ")}. Trying again later.`);

/** Deletes the copies the photo picker and camera made, up to `until`. */
function deletePicked(until = Infinity) {
  const picked = new Directory(Paths.cache, "ImagePicker");
  if (!picked.exists) return;
  if (until === Infinity) picked.delete();
  else
    for (const file of picked.list())
      if (file instanceof File && (file.lastModified ?? Infinity) <= until)
        file.delete();
}

/** Not if another session has ended since, which has its own to finish. */
async function removeMark(mark: string) {
  if ((await SecureStore.getItemAsync(pendingKey)) === mark)
    await SecureStore.deleteItemAsync(pendingKey);
}

/** Waits for its step without counting as unhandled until then. */
function step(work: Promise<unknown>) {
  work.catch(() => {});
  return () => work;
}

/**
 * Removes what a member leaves on this phone: downloaded photos, and the copies
 * the photo picker and camera make. Signing out must not fail because of it.
 *
 * What the picker left takes its turn right now, before anything else is waited
 * for. The next member's gallery or camera can only open after that, so nothing
 * of theirs is removed however long the rest takes.
 */
export function clearMemberData() {
  const endedAt = Date.now();
  const mark = String(endedAt);
  const choice = step(forgetPicker());
  const files = step(inTurn(async () => deletePicked(endedAt)));
  return cleanUp({
    steps: {
      ...imageCaches,
      "picked photos": files,
      "unfinished photo choice": choice,
    },
    setPending: (pending) =>
      pending
        ? SecureStore.setItemAsync(pendingKey, mark)
        : removeMark(mark),
    report,
  });
}

/**
 * Finishes a cleanup that was cut short when the app last closed. This member
 * may have signed in and chosen photos since. Those stay, to be recovered.
 */
export async function finishClearing(userId: string) {
  let mark: string | null = null;
  // Reserved at once too, so no choice can start or be recovered before it.
  const picked = step(
    inTurn(async () => {
      mark = await SecureStore.getItemAsync(pendingKey);
      if (!mark) return;
      const isKept = await forgetOthers(userId);
      const until = Number(mark);
      if (until) deletePicked(until);
      // Marked by a version that didn't say when. Tried again next time.
      else if (isKept) return false;
      else deletePicked();
    }),
  );
  await picked().catch(() => {});
  if (!mark) return;
  const found = mark;
  await cleanUp({
    steps: { ...imageCaches, "picked photos": picked },
    setPending: async (pending) => {
      if (!pending) await removeMark(found);
    },
    report,
  });
}
