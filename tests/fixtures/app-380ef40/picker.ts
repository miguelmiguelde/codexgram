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
  type PickerPurpose,
  type Unsent,
} from "./picker-purpose";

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

type Found = { purpose: PickerPurpose; photos: Photo[]; draft?: ChatDraft };
/** From before a restart, saved from being replaced by a newer choice. */
let found: Found | null = null;

/** Drops everything, for signing out. A choice made after that is kept. */
export function forgetPicker() {
  endChoice(currentChoice());
  return inTurn(async () => {
    found = null;
    await clearSaved();
  });
}

/**
 * Drops a choice that someone else left. True if this member has one, which is
 * still to be recovered. Only to be called in turn, before any new choice.
 */
export async function forgetOthers(userId: string) {
  const saved = await SecureStore.getItemAsync(key);
  if (saved && parsePurpose(saved, userId)) return true;
  await clearSaved();
  return false;
}

/** Only to be called in turn, by whoever owns the record. */
async function clearSaved() {
  try {
    const file = draftFile();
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

/** Without the photos whose files are gone. */
const withFiles = <T extends Unsent>(message: T): T => ({
  ...message,
  photos: message.photos.filter(({ uri }) => new File(uri).exists),
});

/** What the chat had before the choice. */
async function savedDraft(id: string) {
  try {
    const draft = parseDraft(await draftFile().text(), id);
    if (!draft?.held) return draft && withFiles(draft);
    const held = draft.held.map(withFiles).filter((one) => !isEmpty(one));
    return { ...withFiles(draft), held };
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
      if (!recordOwner()) found = (await collect().catch(() => null)) ?? found;
      setRecordOwner(mine);
      if (purpose.kind === "chat" && purpose.draft && draft)
        await keepDraft(purpose.draft, draft);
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
 */
export async function recoverPhoto(
  userId: string,
  interrupted: Choice = currentChoice(),
) {
  if (Platform.OS !== "android") return null;
  return await inTurn(async () => {
    // One saved by a newer choice first. That choice may still be open.
    if (!found && (!recordOwner() || recordOwner() === interrupted)) {
      found = await collect().catch(() => null);
      endChoice(interrupted);
    }
    const mine = found?.purpose.userId === userId ? found : null;
    found = null;
    return mine;
  });
}

/** Takes what's kept out of storage. Only to be called in turn. */
async function collect(): Promise<Found | null> {
  if (Platform.OS !== "android") return null;
  const saved = await SecureStore.getItemAsync(key).catch(() => null);
  if (!saved) return null;
  const purpose = parsePurpose(saved);
  const draft =
    (purpose?.kind === "chat" &&
      purpose.draft &&
      (await savedDraft(purpose.draft))) ||
    undefined;
  await clearSaved().catch(() => {});
  if (!purpose) return null;
  const result = await ImagePicker.getPendingResultAsync().catch(() => null);
  const chosen = (result && "assets" in result && result.assets) || [];
  const taken = chosen.length
    ? undefined
    : await findCameraPhoto(cameraOpenedAt(saved)).catch(() => undefined);
  const photos = taken ? [taken] : chosen.slice(0, maxPhotos);
  return photos.length ||
    draft?.text ||
    draft?.photos.length ||
    draft?.held?.length
    ? { purpose, photos, draft }
    : null;
}

/**
 * SDK 58 drops the camera's result when Android closes the app, so the call
 * above returns nothing. The photo itself is still where the camera wrote it.
 */
async function findCameraPhoto(
  openedAt: number | null,
): Promise<Photo | undefined> {
  if (!openedAt) return undefined;
  const folder = new Directory(Paths.cache, "ImagePicker");
  if (!folder.exists) return undefined;
  const files = folder
    .list()
    .filter((item) => item instanceof File)
    .map((file) => ({
      uri: file.uri,
      size: file.size,
      modifiedAt: file.lastModified ?? 0,
    }));
  const uri = newestSince(files, openedAt)?.uri;
  if (!uri) return undefined;
  const { width, height } = await Image.loadAsync(uri);
  return { uri, width, height };
}
