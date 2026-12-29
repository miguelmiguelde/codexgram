import { File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import * as SecureStore from "expo-secure-store";
import { forgetDownloads } from "@/photos/downloads";
import { forgetOthers, forgetPicker, pickedFiles } from "@/photos/picker";
import { inTurn } from "@/photos/picker-lock";
import { cleanUp } from "./cleanup";

/** Different for each session that ended. */
const pendingKey = "cleanup-pending";

const imageCaches = {
  "image memory cache": () => Image.clearMemoryCache(),
  "image disk cache": () => Image.clearDiskCache(),
};
const report = (failed: string[]) =>
  console.warn(`Couldn’t clear ${failed.join(", ")}. Trying again later.`);

/**
 * Which files the member left, by name. Their dates don't tell, because the
 * phone's clock can be changed. Names are random and never used again.
 */
const listFile = () => new File(Paths.cache, "cleanup-files.json");
const nameOf = ({ uri }: { uri: string }) => uri.split("/").at(-1)!;

async function readList() {
  try {
    const names: unknown = JSON.parse(await listFile().text());
    return Array.isArray(names) ? new Set<unknown>(names) : null;
  } catch {
    return null;
  }
}

/** Every one of them that can be, before complaining about the others. */
function deleteAll(files: File[]) {
  let failure: unknown;
  for (const file of files)
    try {
      file.delete();
    } catch (error) {
      failure ??= error;
    }
  if (failure) throw failure;
}

/** Not if another session has ended since, which has its own to finish. */
async function removeMark(mark: string) {
  if ((await SecureStore.getItemAsync(pendingKey)) !== mark) return;
  await SecureStore.deleteItemAsync(pendingKey);
  if (listFile().exists) listFile().delete();
}

/** Does it now, and says how it went when asked. */
function tryTo<T>(work: () => T): () => T {
  try {
    const result = work();
    return () => result;
  } catch (error) {
    return () => {
      throw error;
    };
  }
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
  const mark = `${Date.now()} ${Math.random()}`;
  const choice = step(forgetPicker());
  const downloads = tryTo(forgetDownloads);
  // Listed before anyone else can add to them.
  const listed = tryTo(pickedFiles);
  const files = step(
    inTurn(async () => {
      const theirs = listed();
      // First, so a cleanup that's cut short knows what's left to delete.
      await listFile()
        .write(JSON.stringify(theirs.map(nameOf)))
        .catch(() => {});
      deleteAll(theirs.filter((file) => file.exists));
    }),
  );
  return cleanUp({
    steps: {
      ...imageCaches,
      "picked photos": files,
      "unfinished photo choice": choice,
      "downloaded photos": downloads,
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
  // From before this launch, whoever it was. Nothing is being saved yet.
  const downloads = tryTo(forgetDownloads);
  let mark: string | null = null;
  // Reserved at once too, so no choice can start or be recovered before it.
  const picked = step(
    inTurn(async () => {
      mark = await SecureStore.getItemAsync(pendingKey);
      if (!mark) return;
      const isKept = await forgetOthers(userId);
      const theirs = await readList();
      // Marked by a version that didn't list them, so they can't be told from
      // this member's. Tried again next time.
      if (!theirs && isKept) return false;
      deleteAll(
        pickedFiles().filter((file) => !theirs || theirs.has(nameOf(file))),
      );
    }),
  );
  await picked().catch(() => {});
  if (!mark) return;
  const found = mark;
  await cleanUp({
    steps: {
      ...imageCaches,
      "picked photos": picked,
      "downloaded photos": downloads,
    },
    setPending: async (pending) => {
      if (!pending) await removeMark(found);
    },
    report,
  });
}
