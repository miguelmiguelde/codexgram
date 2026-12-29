import { Directory, File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import * as SecureStore from "expo-secure-store";
import { Alert, Linking, Platform } from "react-native";
import { maxPhotos } from "../../../convex/model/photos";
import {
  currentChoice,
  endChoice,
  inTurn,
  recordOwner,
  setRecordOwner,
  startChoice,
  type Choice,
} from "./picker-lock";
import {
  cameraOpenedAt,
  isEmpty,
  newestSince,
  parseDraft,
  parsePurpose,
  type ChatDraft,
  type Interrupted,
  type PickerPurpose,
  type Unsent,
} from "./picker-purpose";
import { readRecovered, writeRecovered } from "./recovered-store";

export type Photo = ImagePicker.ImagePickerAsset;
export type { ChatDraft, PickerPurpose } from "./picker-purpose";

const key = "photo-picker-purpose";
const options: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 0.9,
};
const square: ImagePicker.ImagePickerOptions = {
  ...options,
  allowsEditing: true,
  aspect: [1, 1],
};

// Too big for the secure store. It's next to the photos it names, in this app's
// private cache, and only there while the gallery or camera is open.
const draftFile = () => new File(Paths.cache, "chat-draft.json");

/**
 * What was in the picker's folder when the camera opened, so that none of it is
 * taken for the new photo. Dates alone don't tell: the clock can be changed.
 */
const beforeCameraFile = () => new File(Paths.cache, "camera-before.json");

/** Recovered choices a screen has, which are still stored. See `dropTaken`. */
const taken = new Set<string>();

/** Drops everything, for signing out. A choice made after that is kept. */
export function forgetPicker() {
  endChoice(currentChoice());
  return inTurn(async () => {
    taken.clear();
    // Each even if the other fails.
    const results = await Promise.allSettled([
      writeRecovered([]),
      clearSaved(),
    ]);
    for (const result of results)
      if (result.status === "rejected") throw result.reason;
  });
}

/**
 * Drops choices that someone else left. True if this member has any, which are
 * still to be recovered. Only to be called in turn, before any new choice.
 */
export async function forgetOthers(userId: string) {
  const all = await readRecovered();
  const mine = all.filter(({ purpose }) => purpose.userId === userId);
  if (mine.length < all.length) await writeRecovered(mine);
  const saved = await SecureStore.getItemAsync(key);
  if (saved && parsePurpose(saved, userId)) return true;
  await clearSaved();
  return mine.length > 0;
}

/** Notes that a screen has this one, so it needn't be recovered any more. */
export function takeRecovered(id: string) {
  taken.add(id);
  return inTurn(dropTaken);
}

/**
 * Not while the gallery or camera is open: what's kept for that choice doesn't
 * include it, so if Android closes the app now, this is all that's left of it.
 */
async function dropTaken() {
  if (recordOwner() || !taken.size) return;
  const all = await readRecovered();
  const left = all.filter(({ id }) => !taken.has(id));
  if (left.length < all.length) await writeRecovered(left);
  taken.clear();
}

/** Only to be called in turn, by whoever owns the record. */
async function clearSaved() {
  try {
    for (const file of [draftFile(), beforeCameraFile()])
      if (file.exists) file.delete();
  } finally {
    setRecordOwner(null);
    await SecureStore.deleteItemAsync(key);
  }
}

/** Only Android closes the app. Choosing a photo works without this too. */
async function keepDraft(draft: string, { text, photos, held }: ChatDraft) {
  if (Platform.OS !== "android") return;
  try {
    await draftFile().write(JSON.stringify({ draft, text, photos, held }));
  } catch (error) {
    console.warn("Couldn't keep the draft", error);
  }
}

async function keepBeforeCamera() {
  if (Platform.OS !== "android") return;
  try {
    const uris = pickedFiles().map(({ uri }) => uri);
    await beforeCameraFile().write(JSON.stringify(uris));
  } catch (error) {
    console.warn("Couldn't list the earlier photos", error);
  }
}

/** The copies the gallery and camera made. */
export function pickedFiles() {
  const folder = new Directory(Paths.cache, "ImagePicker");
  return folder.exists
    ? folder.list().filter((item) => item instanceof File)
    : [];
}

/** Without the photos whose files are gone. */
const withFiles = <T extends Unsent>(message: T): T => ({
  ...message,
  photos: message.photos.filter(({ uri }) => new File(uri).exists),
});

const withDraftFiles = (draft: ChatDraft): ChatDraft => ({
  ...withFiles(draft),
  ...(draft.held && {
    held: draft.held.map(withFiles).filter((one) => !isEmpty(one)),
  }),
});

/** What the chat had before the choice. */
async function savedDraft(id: string) {
  try {
    const draft = parseDraft(await draftFile().text(), id);
    return draft && withDraftFiles(draft);
  } catch {
    return null;
  }
}

/**
 * Android can close the app to free memory while the gallery or camera is open.
 * Noting what the photo is for lets the next launch put it in the right place.
 * Only one can be open: another tap in the meantime chooses nothing.
 */
async function open(
  purpose: PickerPurpose,
  launch: () => Promise<ImagePicker.ImagePickerResult>,
  cameraAt?: number,
  draft?: ChatDraft,
) {
  const mine = startChoice();
  if (!mine) return [];
  try {
    await inTurn(async () => {
      // Signed out in the meantime.
      if (currentChoice() !== mine) return;
      // What a restart interrupted is still to be recovered.
      if (!recordOwner()) await setAside().catch(warnUnsaved);
      setRecordOwner(mine);
      if (purpose.kind === "chat" && purpose.draft && draft)
        await keepDraft(purpose.draft, draft);
      if (cameraAt) await keepBeforeCamera();
      await SecureStore.setItemAsync(
        key,
        JSON.stringify({ ...purpose, cameraAt }),
      ).catch(() => {});
    });
    if (currentChoice() !== mine) return [];
    return (await launch()).assets ?? [];
  } finally {
    await inTurn(async () => {
      if (recordOwner() === mine) await clearSaved().catch(() => {});
      await dropTaken().catch(warnUnsaved);
    });
    endChoice(mine);
  }
}

async function choose(
  purpose: PickerPurpose,
  settings: ImagePicker.ImagePickerOptions,
  draft?: ChatDraft,
) {
  try {
    return await open(
      purpose,
      () => ImagePicker.launchImageLibraryAsync(settings),
      undefined,
      draft,
    );
  } catch {
    Alert.alert("Couldn’t open your photos", "Please try again.");
    return [];
  }
}

export const pickPhoto = async (purpose: PickerPurpose) =>
  (await choose(purpose, purpose.kind === "avatar" ? square : options)).at(0);

/** Up to `limit` photos, in the order they were chosen. */
export const pickPhotos = (
  purpose: PickerPurpose,
  limit: number,
  draft?: ChatDraft,
) =>
  choose(
    purpose,
    {
      ...options,
      allowsMultipleSelection: true,
      orderedSelection: true,
      selectionLimit: limit,
    },
    draft,
  );

export async function takePhoto(purpose: PickerPurpose, draft?: ChatDraft) {
  try {
    const { granted, canAskAgain } =
      await ImagePicker.requestCameraPermissionsAsync();
    if (granted)
      return (
        await open(
          purpose,
          () => ImagePicker.launchCameraAsync(options),
          Date.now(),
          draft,
        )
      ).at(0);
    // Declining the system prompt just now needs no second alert.
    if (!canAskAgain)
      Alert.alert(
        "Camera access is off",
        "Turn it on in Settings to take photos, or choose one from your gallery.",
        [
          { text: "Not now", style: "cancel" },
          { text: "Open Settings", onPress: () => Linking.openSettings() },
        ],
      );
  } catch {
    Alert.alert(
      "Couldn’t open the camera",
      "You can still choose a photo from your gallery.",
    );
  }
}

/**
 * The photos chosen just before Android closed the app, if this same member
 * chose them. More than one is only possible for a chat, which also gets back
 * what the message had before, even if nothing was added to it. Null on iOS,
 * and whenever there's nothing to recover.
 *
 * `interrupted` is the choice that was under way when the app came to the front.
 * A newer one isn't touched, however late this runs.
 *
 * There can be several, after more than one restart. Each call returns one, the
 * newest first. With `delivered`, which collects their IDs, it stays stored
 * until `takeRecovered`, and is found again if the app closes before that.
 * Without it, being returned counts as taken.
 */
export async function recoverPhoto(
  userId: string,
  interrupted: Choice = currentChoice(),
  delivered?: Set<string>,
): Promise<Interrupted | null> {
  if (Platform.OS !== "android") return null;
  return await inTurn(async () => {
    if (!recordOwner() || recordOwner() === interrupted) {
      await setAside().catch(warnUnsaved);
      endChoice(interrupted);
    }
    const all = await readRecovered();
    // Only what's still there, and still this member's.
    const left = all
      .filter(({ purpose }) => purpose.userId === userId)
      .map((one) => ({
        ...withFiles({ ...one, text: "" }),
        draft: one.draft && withDraftFiles(one.draft),
      }))
      .filter(hasContent);
    const found = left.findLast(
      ({ id }) => !delivered?.has(id) && !taken.has(id),
    );
    const kept = left.filter((one) => delivered || one !== found);
    if (kept.length < all.length)
      await writeRecovered(kept.map(({ text: _, ...one }) => one)).catch(
        warnUnsaved,
      );
    if (!found) return null;
    delivered?.add(found.id);
    const { id, purpose, photos, draft } = found;
    return { id, purpose, photos, draft };
  });
}

const warnUnsaved = (error: unknown) =>
  console.warn("Couldn't store the interrupted choices", error);

const hasContent = ({ photos, draft }: Omit<Interrupted, "id">) =>
  photos.length > 0 ||
  (!!draft && (!isEmpty(draft) || !!draft.held?.some((one) => !isEmpty(one))));

/**
 * Moves the choice a restart interrupted to those still to be recovered, which
 * nothing replaces. Only to be called in turn.
 */
async function setAside() {
  if (Platform.OS !== "android") return;
  const saved = await SecureStore.getItemAsync(key).catch(() => null);
  if (!saved) return;
  const found = await collect(saved);
  try {
    if (!found) return;
    const { purpose } = found;
    const all = await readRecovered();
    // Stored already, if the app was closed right between the two steps. That
    // one is complete: Android hands over what was chosen only once.
    if (all.some((one) => isSameMessage(one.purpose, purpose))) return;
    const others = all.filter(
      (one) =>
        one.purpose.userId === purpose.userId &&
        // Only chats have room for more than one.
        (purpose.kind === "chat" || one.purpose.kind !== purpose.kind),
    );
    await writeRecovered([...others, { id: newId(), ...found }]);
  } finally {
    // Not before it's stored.
    await clearSaved().catch(() => {});
  }
}

const isSameMessage = (a: PickerPurpose, b: PickerPurpose) =>
  a.kind === "chat" &&
  b.kind === "chat" &&
  a.userId === b.userId &&
  !!a.draft &&
  a.draft === b.draft;

const newId = () => `${Date.now()} ${Math.random()}`;

/** Reads what's kept for an interrupted choice, and what was chosen. */
async function collect(saved: string): Promise<Omit<Interrupted, "id"> | null> {
  const purpose = parsePurpose(saved);
  const draft =
    (purpose?.kind === "chat" &&
      purpose.draft &&
      (await savedDraft(purpose.draft))) ||
    undefined;
  if (!purpose) return null;
  const result = await ImagePicker.getPendingResultAsync().catch(() => null);
  const chosen = (result && "assets" in result && result.assets) || [];
  const shot = chosen.length
    ? undefined
    : await findCameraPhoto(cameraOpenedAt(saved)).catch(() => undefined);
  const photos = shot ? [shot] : chosen.slice(0, maxPhotos);
  const found = { purpose, photos, draft };
  return hasContent(found) ? found : null;
}

/**
 * SDK 58 drops the camera's result when Android closes the app, so the call
 * above returns nothing. The photo itself is still where the camera wrote it.
 */
async function findCameraPhoto(
  openedAt: number | null,
): Promise<Photo | undefined> {
  if (!openedAt) return undefined;
  const before = await earlierPhotos();
  const files = pickedFiles()
    .filter(({ uri }) => !before?.has(uri))
    .map((file) => ({
      uri: file.uri,
      size: file.size,
      modifiedAt: file.lastModified ?? 0,
    }));
  // Without the list, from an older version, there's only the time to go by.
  const uri = newestSince(files, before ? 0 : openedAt)?.uri;
  if (!uri) return undefined;
  const { width, height } = await Image.loadAsync(uri);
  return { uri, width, height };
}

async function earlierPhotos() {
  try {
    const uris: unknown = JSON.parse(await beforeCameraFile().text());
    return Array.isArray(uris) ? new Set<unknown>(uris) : null;
  } catch {
    return null;
  }
}
