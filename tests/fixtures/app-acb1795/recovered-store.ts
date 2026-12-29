import { File, Paths } from "expo-file-system";
import { parseRecovered, type Interrupted } from "./picker-purpose";

/**
 * Interrupted choices that no screen has taken yet, oldest first. They're in a
 * file of their own, so that neither a newer choice nor another restart can
 * replace them. Everything here is only to be called in turn.
 */
const file = () => new File(Paths.cache, "chat-recovered.json");

/** What the file should hold, if it couldn't be written. */
let unwritten: Interrupted[] | undefined;

export async function readRecovered(): Promise<Interrupted[]> {
  if (unwritten) return unwritten;
  try {
    return file().exists ? parseRecovered(await file().text()) : [];
  } catch {
    return [];
  }
}

export async function writeRecovered(list: Interrupted[]) {
  try {
    if (list.length) await file().write(JSON.stringify(list));
    else if (file().exists) file().delete();
    unwritten = undefined;
  } catch (error) {
    unwritten = list;
    throw error;
  }
}
