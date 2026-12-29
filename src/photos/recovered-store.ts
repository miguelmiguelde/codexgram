import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import {
  checkRecovered,
  parseRecovered,
  type Interrupted,
} from "./picker-purpose";

/**
 * Interrupted choices that no screen has taken yet, oldest first. They're in a
 * file of their own, so that neither a newer choice nor another restart can
 * replace them. Everything here is only to be called in turn.
 *
 * Writing a file empties it first. So a new list never goes over the current
 * one but in the other file, and the readable one with the highest number
 * counts. Whenever the app is closed, that's either the old list or the new.
 */
const files = () =>
  ["chat-recovered.json", "chat-recovered-2.json"].map(
    (name) => new File(Paths.cache, name),
  );

/** What should be stored, if that has failed. */
let unwritten: Interrupted[] | undefined;

type Stored = { file: File; number: number; list: Interrupted[] };

/** Null if there's nothing. Throws if that can't be told. */
async function current(): Promise<Stored | null> {
  const found: Stored[] = [];
  for (const file of files()) {
    if (!file.exists) continue;
    const text = await file.text();
    try {
      const saved = JSON.parse(text);
      // The version before this one stored only the list.
      const [number, list] = Array.isArray(saved)
        ? [0, saved]
        : [saved.number, saved.list];
      if (typeof number === "number" && Array.isArray(list))
        found.push({
          file,
          number,
          list: saved.isChecked
            ? parseRecovered(list)
            : parseRecovered(list).map(checkRecovered),
        });
    } catch {
      // Cut short while it was being written, so the other one counts.
    }
  }
  return found.sort((a, b) => b.number - a.number).at(0) ?? null;
}

export const readRecovered = async () =>
  unwritten ?? (await current())?.list ?? [];

/**
 * Stores what `change` makes of the list, or tries again if that failed before.
 * Throws unless it's stored. Until the app closes, it's remembered regardless.
 */
export async function updateRecovered(
  change: (list: Interrupted[]) => Interrupted[],
) {
  const before = await readRecovered();
  const list = change(before);
  if (list === before && !unwritten) return;
  unwritten = list;
  const last = await current();
  const next = files().find(({ uri }) => uri !== last?.file.uri)!;
  try {
    if (last || list.length) {
      const text = JSON.stringify({
        number: (last?.number ?? 0) + 1,
        isChecked: true,
        list,
      });
      await next.write(text);
      // The other copies are deleted after this, so it has to be all there.
      if ((await next.text()) !== text)
        throw new Error("The list wasn't stored completely");
    }
  } catch (error) {
    if (list.length) throw error;
    // Without room for an empty list, no list will do.
    for (const file of files()) if (file.exists) file.delete();
  }
  unwritten = undefined;
  // One that stays doesn't count any more.
  await sweepRecovered().catch(() => {});
}

/** Deletes what doesn't count any more. Throws if some of it is still there. */
export async function sweepRecovered() {
  const last = await current();
  const kept = last?.list.length ? last.file.uri : undefined;
  // The empty list goes last. Until then, it stands for the other one's end.
  const old = files()
    .filter((file) => file.exists && file.uri !== kept)
    .sort(
      (a, b) =>
        Number(a.uri === last?.file.uri) - Number(b.uri === last?.file.uri),
    );
  for (const file of old) file.delete();
}

/** A list without some of its entries. The same one if they aren't in it. */
export function without<T>(list: T[], isGone: (one: T) => boolean) {
  const left = list.filter((one) => !isGone(one));
  return left.length < list.length ? left : list;
}

/**
 * The IDs of choices that are finished with, but couldn't be deleted. They're
 * noted in two places, as the one that failed to delete may not be writable.
 */
const takenKey = "photo-picker-taken";
const takenFile = () => new File(Paths.cache, "chat-taken.json");

/** Adds to those noted. A place that can't be read is left as it is. */
export async function saveTaken(ids: string[]) {
  const add = (saved: string | null) =>
    JSON.stringify([...new Set([...parseIds(saved), ...ids])]);
  const results = await Promise.allSettled([
    (async () =>
      SecureStore.setItemAsync(
        takenKey,
        add(await SecureStore.getItemAsync(takenKey)),
      ))(),
    (async () => {
      const file = takenFile();
      await file.write(add(file.exists ? await file.text() : null));
    })(),
  ]);
  if (results.every(({ status }) => status === "rejected"))
    throw new Error("Couldn't note what was recovered");
}

/** `isAll` is false if one of the places can't be read right now. */
export async function readTaken() {
  const results = await Promise.allSettled([
    SecureStore.getItemAsync(takenKey),
    (async () => (takenFile().exists ? await takenFile().text() : null))(),
  ]);
  return {
    ids: results.flatMap((one) =>
      one.status === "fulfilled" ? parseIds(one.value) : [],
    ),
    isAll: results.every(({ status }) => status === "fulfilled"),
  };
}

function parseIds(saved: string | null): string[] {
  try {
    const ids: unknown = JSON.parse(saved ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export async function clearTaken() {
  if (takenFile().exists) takenFile().delete();
  if (await SecureStore.getItemAsync(takenKey))
    await SecureStore.deleteItemAsync(takenKey);
}
