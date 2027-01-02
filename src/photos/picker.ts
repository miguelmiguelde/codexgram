import { Alert } from "@/alert";
import { Directory, File, FileMode, Paths } from "expo-file-system";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import * as SecureStore from "expo-secure-store";
import { Linking, Platform } from "react-native";
import { maxPhotos } from "../../convex/model/photos";
import { maxVideoSeconds } from "../../convex/model/videoLimits";
import { videoProblem } from "@/video/asset";
import { dropCopy } from "@/video/local";
import { claimPlayback, levels } from "@/video/playback";
import {
  currentChoice,
  endChoice,
  inTurn,
  recordOwner,
  setRecordOwner,
  setRecoveryPutOff,
  startChoice,
  type Choice,
} from "./picker-lock";
import {
  cameraOpenedAt,
  choiceId,
  chosenPhotos,
  failedTries,
  isEmpty,
  isLostChoice,
  newestSince,
  parseDraft,
  parseHandedOver,
  parsePurpose,
  type ChatDraft,
  type Interrupted,
  type PickerPurpose,
  type Unsent,
} from "./picker-purpose";
import {
  clearTaken,
  readRecovered,
  readTaken,
  saveTaken,
  sweepRecovered,
  updateRecovered,
  without,
} from "./recovered-store";
import { writeWhole } from "./write-whole";

export type Photo = ImagePicker.ImagePickerAsset;
export type { ChatDraft, PickerPurpose } from "./picker-purpose";

const key = "photo-picker-purpose";
const options: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 0.9,
};
/** For what takes videos as well, which are posts and stories. */
const videoOptions = (
  mediaTypes: ImagePicker.MediaType[],
): ImagePicker.ImagePickerOptions => ({
  ...options,
  mediaTypes,
  // The camera stops by itself then.
  videoMaxDuration: maxVideoSeconds,
  // Smaller to upload, and it doesn't need access to all photos. Only iOS.
  videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
});
const square: ImagePicker.ImagePickerOptions = {
  ...options,
  allowsEditing: true,
  aspect: [1, 1],
};

/**
 * The same record as in the secure store, which can say it has one that never
 * reached the disk. Written once, before anything opens, and not added to after
 * that: writing empties a file first, and this may be the only copy.
 */
const recordFile = () => new File(Paths.cache, "chat-choice.json");

/** What `file` has, if it's a record. Null if it was cut short. */
async function recordInFile() {
  const file = recordFile();
  const text = file.exists ? await file.text() : "";
  return parsePurpose(text) ? text : null;
}

/**
 * What the choice that's kept is for. The store's says more, but only counts if
 * it's for the same choice as the file's, which was read back when written.
 * Throws if either can't be read right now.
 */
async function readRecord() {
  const inStore = await SecureStore.getItemAsync(key);
  const inFile = await recordInFile();
  if (!inFile) return inStore;
  return inStore && choiceId(inStore) === choiceId(inFile) ? inStore : inFile;
}

/** Throws if it's not in both. */
async function writeRecord(record: string) {
  const file = recordFile();
  const [inFile, inStore] = await Promise.allSettled([
    (async () => {
      if (Platform.OS === "android") await writeWhole(file, record);
    })(),
    SecureStore.setItemAsync(key, record),
  ]);
  if (inFile.status === "rejected" && file.exists) file.delete();
  for (const one of [inFile, inStore])
    if (one.status === "rejected") throw one.reason;
}

// Too big for the secure store. It's next to the photos it names, in this app's
// private cache, and only there while the gallery or camera is open.
const draftFile = () => new File(Paths.cache, "chat-draft.json");

/**
 * What was in the picker's folder when the camera opened, and for which choice.
 * Only a file that's not in this list can be the new photo. Dates don't tell:
 * the clock can be changed, and another member may have left files here.
 */
const beforeCameraFile = () => new File(Paths.cache, "camera-before.json");

/**
 * A second copy of the photos Android handed over. The secure store can say it
 * has them when they never reached the disk, and even reads them back until the
 * app closes. So this is always written too, not only when that fails.
 */
const handedOverFile = () => new File(Paths.cache, "chat-handed-over.json");

/**
 * Choices that are finished with: a screen has them, or they were dropped. Each
 * stays here until nothing of it is stored any more. See `dropTaken`.
 */
const taken = new Set<string>();
/**
 * What a screen got of those since the app started. The files are its own. Not
 * those it only got to say that they're lost.
 */
const handedOut = new Map<string, readonly Photo[]>();
/** Those whose gallery or camera hasn't answered yet, in this run of the app. */
const unanswered = new Set<string>();

/**
 * Deletes the videos of choices that no screen will ever get. Photos are small,
 * so those are left to the phone.
 */
function dropVideos(choices: readonly Interrupted[]) {
  for (const { id, photos } of choices)
    if (!handedOut.has(id) && !taken.has(id)) photos.forEach(dropCopy);
}
/**
 * Whether `taken` has those that couldn't be deleted before a restart. Nothing
 * is recovered before that: it might be something that's finished with.
 */
let isTakenRead = false;

/** Picks up what an earlier run of the app couldn't finish. */
async function readTakenOnce() {
  if (isTakenRead) return;
  const { ids, isAll } = await readTaken();
  for (const id of ids) taken.add(id);
  isTakenRead = isAll;
  // Files that nothing refers to any more.
  await sweepRecovered().catch(() => {});
  if (isAll && !recordOwner() && !(await readRecord()))
    await clearSaved().catch(() => {});
}

/** Drops everything, for signing out. A choice made after that is kept. */
export function forgetPicker() {
  endChoice(currentChoice());
  return inTurn(async () => {
    setRecordOwner(null);
    // By ID, so that nothing comes back if it can't be deleted now.
    const left = await readRecovered().catch(() => []);
    dropVideos(left);
    for (const { id } of left) taken.add(id);
    for (const read of [() => SecureStore.getItemAsync(key), recordInFile]) {
      const saved = await read().catch(() => null);
      if (saved) taken.add(choiceId(saved));
    }
    await dropHandedOver();
    // Each even if another fails.
    let failure: unknown;
    for (const drop of [dropTaken, clearSaved, sweepRecovered])
      await drop().catch((error) => (failure ??= error));
    if (failure) throw failure;
  });
}

/**
 * Drops choices that someone else left. True if this member has any, which are
 * still to be recovered. Only to be called in turn, before any new choice.
 */
export async function forgetOthers(userId: string) {
  await dropTaken().catch(warnUnsaved);
  let isKept = false;
  let others: Interrupted[] = [];
  await updateRecovered((all) => {
    others = all.filter(({ purpose }) => purpose.userId !== userId);
    const mine = without(
      all,
      ({ id, purpose }) => purpose.userId !== userId || taken.has(id),
    );
    isKept = mine.length > 0;
    return mine;
  });
  dropVideos(others);
  await sweepRecovered();
  const saved = await readRecord();
  if (saved && !taken.has(choiceId(saved)) && parsePurpose(saved, userId))
    return true;
  await dropHandedOver();
  await clearSaved();
  return isKept;
}

/** Notes that a screen has this one, so it needn't be recovered any more. */
export function takeRecovered(id: string) {
  taken.add(id);
  return inTurn(() => dropTaken());
}

/**
 * Not while the gallery or camera is open: what's kept for that choice doesn't
 * include it, so if Android closes the app now, this is all that's left of it.
 *
 * If something can't be deleted, its ID is stored instead, so that a restart
 * doesn't bring it back. Every later turn tries again.
 */
async function dropTaken(evenNow = false) {
  await readTakenOnce();
  if (recordOwner() && !evenNow) return;
  if (!taken.size) return sweepCopies();
  const ids = new Set(taken);
  try {
    await updateRecovered((all) => without(all, ({ id }) => ids.has(id)));
    if (!recordOwner()) {
      // Still there if it couldn't be cleared at the time.
      const saved = await readRecord();
      if (saved && ids.has(choiceId(saved))) await clearSaved();
    }
  } catch (error) {
    await saveTaken([...ids]);
    throw error;
  }
  // Those that couldn't be read yet are still needed.
  if (isTakenRead) await clearTaken().catch(() => {});
  for (const id of ids) taken.delete(id);
  isSwept = false;
  await sweepCopies();
}

/** Whether there's nothing to look for. Every new copy may end up unused. */
let isSwept = false;

/**
 * Deletes the copies of recordings that no recovery will return any more: the
 * camera's own answer was used instead, it was closed or failed, or the app
 * closed while copying. If it can't be told which those are, all stay, and the
 * next turn tries again.
 */
async function sweepCopies() {
  if (isSwept || !isTakenRead) return;
  try {
    const copies = pickedFiles().filter(({ uri }) =>
      /\/recovered-[\w-]+\.mp4$/.test(uri),
    );
    if (copies.length) {
      const used = new Set(
        [
          // A preview or an upload may have these.
          ...handedOut.values(),
          ...(await readRecovered())
            .filter(({ id }) => !taken.has(id))
            .map(({ photos }) => photos),
        ].flatMap((photos) => photos.map(({ uri }) => nameOf(uri))),
      );
      // Until the camera answers, a recovery can still need its copy.
      const pending = new Set(
        [...unanswered].map((id) => copyName(id, ".mp4")),
      );
      let isLeft = false;
      for (const file of copies) {
        const name = nameOf(file.uri);
        if (used.has(name)) continue;
        if (pending.has(name)) isLeft = true;
        else file.delete();
      }
      if (isLeft) return;
    }
    isSwept = true;
  } catch (error) {
    console.warn("Couldn't delete the copies of recordings", error);
  }
}

/**
 * What's being added to the record, one after the other. It must never land
 * after that's gone, or over a newer one. See `inSettledTurn`.
 */
let noting: Promise<void> = Promise.resolve();
const note = (work: () => Promise<void>) =>
  void (noting = noting.then(work).catch(warnUnsaved));

/**
 * A turn that only ends once everything it noted is written or has failed,
 * however it ends. So nothing of it can land during the next one.
 */
const inSettledTurn = <T>(work: () => Promise<T>) =>
  inTurn(async () => {
    try {
      return await work();
    } finally {
      await noting;
    }
  });

/** Adds to what's kept for an interrupted choice, if that's still there. */
async function addToRecord(
  id: string,
  more: { chosen: Photo[]; lost?: true } | { tries: number },
) {
  const saved = await readRecord();
  if (!saved || choiceId(saved) !== id)
    throw new Error("The choice's record is gone");
  await SecureStore.setItemAsync(
    key,
    JSON.stringify({ ...JSON.parse(saved), ...more }),
  );
}

/** Only to be called in turn, by whoever owns the record. */
async function clearSaved() {
  await noting;
  let failure: unknown;
  // Each even if another fails.
  for (const file of [
    recordFile(),
    draftFile(),
    beforeCameraFile(),
    handedOverFile(),
  ])
    try {
      if (file.exists) file.delete();
    } catch (error) {
      failure ??= error;
    }
  setRecordOwner(null);
  await SecureStore.deleteItemAsync(key);
  if (failure) throw failure;
}

/**
 * Only Android closes the app. Choosing a photo works without this too, but not
 * at the risk of losing a message.
 */
async function keepDraft(draft: string, message: ChatDraft) {
  if (Platform.OS !== "android") return;
  const { text, photos, held } = message;
  try {
    await writeWhole(
      draftFile(),
      JSON.stringify({ draft, isChecked: true, text, photos, held }),
    );
  } catch (error) {
    if (hasMessage(message)) throw error;
    console.warn("Couldn't keep the draft", error);
  }
}

async function keepBeforeCamera(choice: string) {
  if (Platform.OS !== "android") return;
  try {
    const uris = pickedFiles().map(({ uri }) => uri);
    await writeWhole(beforeCameraFile(), JSON.stringify({ choice, uris }));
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

/**
 * What the chat had before the choice. Null if nothing usable was kept. Throws
 * if there's something that can't be read right now, which isn't the same.
 */
async function savedDraft(id: string) {
  const file = draftFile();
  const found = file.exists ? parseDraft(await file.text(), id) : null;
  return found && { ...found, draft: withDraftFiles(found.draft) };
}

/**
 * The gallery or camera failed, which isn't the same as closing it. The member
 * may have chosen something, and has to be told that it wasn't added.
 */
class NotAdded extends Error {}
const cantOpen = [
  "ERR_MISSING_ACTIVITY_TO_HANDLE_INTENT",
  "ERR_USER_REJECTED_PERMISSIONS",
];

async function resultOf(launch: () => Promise<ImagePicker.ImagePickerResult>) {
  let result;
  // On iOS, what's playing would go on underneath.
  const release = claimPlayback(levels.picker);
  try {
    result = await launch();
  } catch (error) {
    // The camera never opened, so there's nothing that could be missing.
    if (cantOpen.includes((error as { code?: string } | null)?.code ?? ""))
      throw error;
    throw new NotAdded(String(error));
  } finally {
    release();
  }
  if (result?.canceled) return [];
  if (!result?.assets?.length) throw new NotAdded("There's no photo in it");
  return result.assets;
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
  const id = newId();
  let photos: Photo[] = [];
  unanswered.add(id);
  try {
    await inSettledTurn(async () => {
      // Signed out in the meantime.
      if (currentChoice() !== mine) return;
      if (!recordOwner()) {
        // Whose choice came before this one, and what Android has for it, has
        // to be settled first. Otherwise nothing opens.
        await keepHandedOver(purpose.userId);
        await dropTaken().catch(warnUnsaved);
        // What a restart interrupted is still to be recovered. If it can't be
        // stored elsewhere it stays where it is, and nothing opens.
        await setAside(purpose.userId);
        // Whatever that was still writing would go over this one's.
        await noting;
      }
      setRecordOwner(mine);
      if (purpose.kind === "chat" && purpose.draft && draft)
        await keepDraft(purpose.draft, draft);
      if (cameraAt) await keepBeforeCamera(id);
      try {
        await writeRecord(JSON.stringify({ ...purpose, cameraAt, choice: id }));
      } catch (error) {
        if (Platform.OS !== "android") return;
        if (draft && hasMessage(draft)) throw error;
        // Only a photo to lose. But it mustn't end up with an older choice.
        const left = await readRecord();
        if (left && choiceId(left) !== id) throw error;
      }
    });
    if (currentChoice() === mine) photos = await resultOf(launch);
  } catch (error) {
    if (purpose.kind !== "post") throw error;
    // Nothing is missing if a recovery found it, or is about to.
    await inTurn(async () => {});
    if (!handedOut.has(id)) throw error;
  } finally {
    await inSettledTurn(async () => {
      unanswered.delete(id);
      // It has ended, so it mustn't be recovered even if it can't be cleared.
      if (recordOwner() === mine)
        await clearSaved().catch(() => void taken.add(id));
      // A recovery didn't wait for the answer. Only one of them counts, or the
      // same capture could be posted twice.
      else if (purpose.kind === "post" && photos.length) {
        const shown = handedOut.get(id);
        if (shown) {
          for (const photo of photos)
            if (!shown.some(({ uri }) => uri === photo.uri)) dropCopy(photo);
          photos = [];
        } else taken.add(id);
      }
      await dropTaken().catch(warnUnsaved);
    });
    endChoice(mine);
  }
  return photos;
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
  } catch (error) {
    if (error instanceof NotAdded)
      Alert.alert(
        "Nothing was added",
        "Something went wrong while getting what you chose from your gallery. Please choose it again.",
      );
    else Alert.alert("Couldn’t open your photos", "Please try again.");
    return [];
  }
}

export const pickPhoto = async (purpose: PickerPurpose) =>
  (await choose(purpose, purpose.kind === "avatar" ? square : options)).at(0);

/**
 * Leaves out videos that are too long or too large, and says so. The server
 * checks this again. Android can offer them, whatever it's asked for. Ends once
 * that's been read, as a preview would open on top of it.
 */
export async function usable(chosen: readonly Photo[]) {
  const accepted: Photo[] = [];
  const rejected: Photo[] = [];
  let firstProblem: string | undefined;
  for (const one of chosen) {
    const problem = videoProblem(one);
    if (problem) {
      firstProblem ??= problem;
      rejected.push(one);
    } else accepted.push(one);
  }
  if (firstProblem) {
    const kept = new Set(accepted.map(({ uri }) => uri));
    for (const one of rejected) if (!kept.has(one.uri)) dropCopy(one);
    await new Promise<void>((resolve) =>
      Alert.alert(
        rejected.length === 1
          ? "Your video wasn’t added"
          : `${rejected.length} videos weren’t added`,
        firstProblem,
        [{ text: "OK", onPress: () => resolve() }],
        { cancelable: true, onDismiss: resolve },
      ),
    );
  }
  return accepted;
}

/** Like `pickPhotos`, but they can be videos too. */
export const pickMedia = async (purpose: PickerPurpose, limit: number) =>
  usable(
    await choose(purpose, {
      ...videoOptions(["images", "videos"]),
      ...(limit > 1 && {
        allowsMultipleSelection: true,
        orderedSelection: true,
        selectionLimit: limit,
      }),
    }),
  );

/** Up to a minute. */
export const recordVideo = async (purpose: PickerPurpose) => {
  const video = await takePhoto(purpose, undefined, "video");
  return video && (await usable([video])).at(0);
};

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

export async function takePhoto(
  purpose: PickerPurpose,
  draft?: ChatDraft,
  kind: "photo" | "video" = "photo",
) {
  const isVideo = kind === "video";
  const settings = isVideo ? videoOptions(["videos"]) : options;
  try {
    const { granted, canAskAgain } =
      await ImagePicker.requestCameraPermissionsAsync();
    if (granted)
      return (
        await open(
          purpose,
          () => ImagePicker.launchCameraAsync(settings),
          Date.now(),
          draft,
        )
      ).at(0);
    // Declining the system prompt just now needs no second alert.
    if (!canAskAgain)
      Alert.alert(
        "Camera access is off",
        `Turn it on in Settings to ${isVideo ? "record videos" : "take photos"}, or choose one from your gallery.`,
        [
          { text: "Not now", style: "cancel" },
          { text: "Open Settings", onPress: () => Linking.openSettings() },
        ],
      );
  } catch (error) {
    if (error instanceof NotAdded)
      Alert.alert(
        `Your ${kind} wasn’t added`,
        `Something went wrong with the camera. ${isVideo ? "Record the video" : "Take the photo"} again, or choose one from your gallery.`,
      );
    else
      Alert.alert(
        "Couldn’t open the camera",
        `You can still choose a ${kind} from your gallery.`,
      );
  }
}

/**
 * The photos chosen just before Android closed the app, if this same member
 * chose them. More than one is only possible for a chat or stories. A chat also
 * gets back what the message had before, even if nothing was added to it. Null on iOS,
 * and whenever there's nothing to recover. If they were chosen but couldn't be
 * read, it says so with `isLost`.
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
  return await inSettledTurn(async () => {
    setRecoveryPutOff(false);
    const putOff = (error: unknown) => {
      setRecoveryPutOff(true);
      warnUnsaved(error);
    };
    const isFree = () => !recordOwner() || recordOwner() === interrupted;
    const release = () => {
      setRecordOwner(null);
      endChoice(interrupted);
    };
    // Before anything that may have to wait. Without it, nothing else may touch
    // the record: what Android has could end up with another choice.
    if (isFree())
      try {
        await keepHandedOver(userId);
      } catch (error) {
        putOff(error);
        release();
        return null;
      }
    await dropTaken().catch(warnUnsaved);
    if (isFree()) {
      try {
        await setAside(userId);
      } catch (error) {
        putOff(error);
        await noting;
        // Shown now, it could come back later: nothing here could be written.
        if (handedOver && !handedOver.isKept) {
          release();
          return null;
        }
      }
      // If that failed, whoever is next has to try it again.
      release();
    }
    if (!isTakenRead) {
      putOff(new Error(unreadTaken));
      return null;
    }
    // Only what's still there, and still this member's.
    let left: Interrupted[] = [];
    try {
      await updateRecovered((all) => {
        left = all
          .filter(({ purpose }) => purpose.userId === userId)
          .map(withItsFiles)
          .filter(hasContent);
        return left.length < all.length ? left : all;
      });
    } catch (error) {
      putOff(error);
    }
    const found = left.findLast(
      ({ id }) => !delivered?.has(id) && !taken.has(id),
    );
    if (!found) return null;
    if (found.photos.length) handedOut.set(found.id, found.photos);
    if (delivered) delivered.add(found.id);
    else {
      taken.add(found.id);
      await dropTaken(true).catch(warnUnsaved);
    }
    return found;
  });
}

const unreadTaken = "Can't tell yet what was recovered before";

const warnUnsaved = (error: unknown) =>
  console.warn("Couldn't store the interrupted choices", error);

/** If none of the chosen photos is there any more, the member is told. */
function withItsFiles(one: Interrupted): Interrupted {
  const { photos } = withFiles({ text: "", photos: one.photos });
  const isLost = one.photos.length > 0 && !photos.length && !one.retake;
  return {
    ...one,
    photos,
    draft: one.draft && withDraftFiles(one.draft),
    ...(isLost && { isLost }),
  };
}

const hasMessage = (draft: ChatDraft) =>
  !isEmpty(draft) || !!draft.held?.some((one) => !isEmpty(one));

const hasContent = ({
  photos,
  draft,
  retake,
  isLost,
}: Omit<Interrupted, "id">) =>
  photos.length > 0 || !!retake || !!isLost || (!!draft && hasMessage(draft));

/**
 * Moves the choice a restart interrupted to those still to be recovered, which
 * nothing replaces. Throws if it can't be stored there. It's only cleared once
 * it is. Only to be called in turn.
 */
async function setAside(userId: string) {
  if (Platform.OS !== "android") return;
  const saved = await readRecord();
  if (!saved) return;
  if (!isTakenRead) {
    // What Android handed over is safe by then, but it isn't delivered.
    await noting;
    throw new Error(unreadTaken);
  }
  const id = choiceId(saved);
  const purpose = parsePurpose(saved, userId);
  // Otherwise it's someone else's, or finished with.
  if (purpose && !taken.has(id)) {
    const found = await collect(saved, id, purpose);
    // Stored already, if the app was closed right between the two steps, or
    // clearing failed. That one is complete.
    const isStored = (all: Interrupted[]) =>
      all.some((one) => one.id === id || isSameMessage(one.purpose, purpose));
    let replaced: Interrupted[] = [];
    try {
      // Also tries again to store what couldn't be before.
      await updateRecovered((all) => {
        if (!found || isStored(all)) return all;
        const isLeft = (one: Interrupted) =>
          one.purpose.userId === userId &&
          // Only chats have room for more than one. A photo that was lost
          // doesn't replace one that wasn't.
          (purpose.kind === "chat" ||
            one.purpose.kind !== purpose.kind ||
            (!!found.isLost && one.photos.length > 0));
        replaced = all.filter((one) => !isLeft(one));
        return [...all.filter(isLeft), found];
      });
      dropVideos(replaced);
    } finally {
      await noting;
    }
  }
  // If this fails, its ID tells that it's stored already.
  await clearSaved().catch(() => {});
}

const isSameMessage = (a: PickerPurpose, b: PickerPurpose) =>
  a.kind === "chat" &&
  b.kind === "chat" &&
  a.userId === b.userId &&
  !!a.draft &&
  a.draft === b.draft;

const newId = () => `${Date.now()} ${Math.random()}`;

/** `isLost` if something was chosen, but it couldn't be read. */
type Chosen = { photos: Photo[]; isLost: boolean };

/**
 * What Android handed over for a choice, which it does only once. `isKept` once
 * that would survive a restart, as far as the phone says, and `isInFile` once
 * that doesn't depend on the secure store.
 */
let handedOver:
  | (Chosen & { id: string; isKept: boolean; isInFile: boolean })
  | undefined;

/**
 * Android has nothing left after this, even if it fails. A gallery that was just
 * closed leaves nothing, or says so. Anything else without photos is a failure.
 */
async function askAndroid(): Promise<Chosen> {
  try {
    const result = await ImagePicker.getPendingResultAsync();
    if (!result || ("canceled" in result && result.canceled))
      return { photos: [], isLost: false };
    const photos = ("assets" in result && result.assets) || [];
    return { photos, isLost: !photos.length };
  } catch (error) {
    console.warn("Couldn't read the chosen photos", error);
    return { photos: [], isLost: true };
  }
}

/** So that nobody else can get it. */
async function dropHandedOver() {
  if (Platform.OS === "android") await askAndroid();
}

/**
 * Adds what Android hands over to the record of this member's choice, because
 * Android forgets it when the app closes. This only keeps it: whether it may be
 * recovered is up to `setAside`. Only to be called in turn.
 *
 * After this Android has nothing left that a later choice could be given. What
 * belongs to nobody, or to someone else, is dropped. Throws if it can't be told
 * whose it is, and then leaves it with Android.
 */
async function keepHandedOver(userId: string) {
  if (Platform.OS !== "android") return;
  const saved = await readRecord();
  if (!saved || !parsePurpose(saved, userId)) return dropHandedOver();
  const id = choiceId(saved);
  if (handedOver?.id !== id) {
    const chosen = await askAndroid();
    const isNothing = !chosen.photos.length && !chosen.isLost;
    handedOver = { ...chosen, id, isKept: isNothing, isInFile: isNothing };
  }
  // Not waited for here, but before anything else happens to the record.
  if (!handedOver.isInFile) note(() => keepPhotos(id, userId));
}

/** With the record and in a file. Either will do if the other fails. */
async function keepPhotos(id: string, userId: string) {
  const mine = handedOver;
  if (mine?.id !== id || mine.isInFile) return;
  const more = {
    chosen: mine.photos,
    ...(mine.isLost && { lost: true as const }),
  };
  const [file, record] = await Promise.allSettled([
    (async () =>
      writeWhole(
        handedOverFile(),
        JSON.stringify({ choice: id, userId, ...more }),
      ))(),
    addToRecord(id, more),
  ]);
  mine.isInFile = file.status === "fulfilled";
  if (mine.isInFile || record.status === "fulfilled") mine.isKept = true;
  for (const one of [file, record])
    if (one.status === "rejected") warnUnsaved(one.reason);
}

/** Throws if there's a file that can't be read right now. */
async function savedPhotos(
  saved: string,
  id: string,
  userId: string,
): Promise<Chosen> {
  const chosen = chosenPhotos(saved);
  if (chosen) return { photos: chosen, isLost: isLostChoice(saved) };
  if (handedOver?.id === id && (handedOver.photos.length || handedOver.isLost))
    return handedOver;
  const file = handedOverFile();
  const text = file.exists ? await file.text() : "";
  const photos = parseHandedOver(text, id, userId);
  return photos
    ? { photos, isLost: isLostChoice(text) }
    : { photos: [], isLost: false };
}

/**
 * Reads what's kept for an interrupted choice, and what was chosen. Throws if
 * some of it can't be read right now, rather than returning only the rest.
 */
async function collect(saved: string, id: string, purpose: PickerPurpose) {
  const { photos: chosen, isLost } = await savedPhotos(
    saved,
    id,
    purpose.userId,
  );
  let kept: Awaited<ReturnType<typeof savedDraft>> = null;
  let shot: Awaited<ReturnType<typeof findCameraPhoto>> | undefined;
  try {
    if (purpose.kind === "chat" && purpose.draft)
      kept = await savedDraft(purpose.draft);
    if (!chosen.length && cameraOpenedAt(saved))
      shot = await findCameraPhoto(saved, id, kept?.draft);
    // Expo deletes the camera's file once it answers, which may be while this
    // is in the preview or being uploaded.
    if (shot?.photo && purpose.kind === "post" && unanswered.has(id))
      shot = { photo: await ownCopy(id, shot.photo) };
  } catch (error) {
    await noting;
    throw error;
  }
  const isUnclear = !!(shot?.isUnclear || kept?.isUnclear);
  // Only a chat has a place to ask. For a story, the photo counts as lost.
  const retake = isUnclear && purpose.kind === "chat";
  const found: Interrupted = {
    id,
    purpose,
    photos: shot?.photo ? [shot.photo] : chosen.slice(0, maxPhotos),
    draft: kept?.draft,
    ...(retake && { retake: true as const }),
    // The camera's photo may still have been found.
    ...((isLost || isUnclear) &&
      !retake &&
      !chosen.length &&
      !shot?.photo && { isLost: true as const }),
  };
  const usable = withItsFiles(found);
  return hasContent(usable) ? usable : null;
}

/**
 * SDK 58 drops the camera's result when Android closes the app, so the call
 * above returns nothing. The photo itself is still where the camera wrote it.
 *
 * `isUnclear` if there are photos, but nothing says whose. That's so after an
 * update from a version that didn't list what was there before. Also if the
 * photo itself is broken. Throws if it only can't be loaded right now.
 */
async function findCameraPhoto(
  saved: string,
  id: string,
  draft?: ChatDraft,
): Promise<{ photo?: Photo; isUnclear?: boolean }> {
  const files = pickedFiles().map((file) => ({
    uri: file.uri,
    size: file.size,
    modifiedAt: file.lastModified ?? 0,
  }));
  const before = await earlierPhotos(id);
  if (!before) {
    const known = new Set(
      [draft, ...(draft?.held ?? [])].flatMap((one) =>
        (one?.photos ?? []).map(({ uri }) => uri),
      ),
    );
    return {
      isUnclear: files.some(({ uri, size }) => size > 0 && !known.has(uri)),
    };
  }
  const uri = newestSince(
    files.filter(
      // Its own copy may have been cut short by the app closing.
      ({ uri }) => !before.has(uri) && nameOf(uri) !== copyName(id, uri),
    ),
    0,
  )?.uri;
  if (!uri) return {};
  const photo = await loadCameraPhoto(saved, id, uri);
  // Nobody will ever see a recording that can't be opened.
  if (!photo) dropCopy({ uri, width: 0, height: 0, type: typeOf(uri) });
  return photo ? { photo } : { isUnclear: true };
}

/** The last one that was copied. It's read again if it couldn't be stored. */
let copied: { id: string; photo: Photo } | undefined;
const nameOf = (uri: string) => uri.split("/").at(-1)!;
const copyName = (id: string, uri: string) =>
  `recovered-${id.replace(/\W/g, "-")}.${uri.split(".").at(-1)}`;

/** Throws if it can't be copied right now. */
async function ownCopy(id: string, photo: Photo): Promise<Photo> {
  if (copied?.id === id && new File(copied.photo.uri).exists)
    return copied.photo;
  const copy = new File(Paths.cache, "ImagePicker", copyName(id, photo.uri));
  isSwept = false;
  try {
    await new File(photo.uri).copy(copy, { overwrite: true });
  } catch (error) {
    if (copy.exists) copy.delete();
    throw error;
  }
  copied = { id, photo: { ...photo, uri: copy.uri } };
  return copied.photo;
}

/** Of a file the camera made. */
const typeOf = (uri: string) => (/\.mp4$/i.test(uri) ? "video" : "image");

/** 0, 5, 15, 35, 75 and 135 seconds after the first, if the app stays open. */
const maxTries = 6;
let lastTry: { id: string; tries: number; next: number } | undefined;

/**
 * Null if it's broken: it isn't an image, or it still can't be loaded after
 * several tries, which are counted across restarts. Until then it throws, and
 * everything stays as it is.
 */
async function loadCameraPhoto(
  saved: string,
  id: string,
  uri: string,
): Promise<Photo | null> {
  const last = lastTry?.id === id ? lastTry : undefined;
  // Returning to the app or tapping the gallery mustn't use up the tries.
  if (last && performance.now() < last.next)
    throw new Error("It's too early to load the camera's photo again");
  try {
    if (typeOf(uri) === "video") {
      // Only then, as most never need it.
      const { measureVideo } = await import("@/video/local");
      const video = await measureVideo(uri);
      if (!video) throw new Error("The camera's video can't be opened");
      return video;
    }
    const { width, height } = await Image.loadAsync(uri);
    return { uri, width, height };
  } catch (error) {
    const tries = Math.max(last?.tries ?? 0, failedTries(saved)) + 1;
    if (tries >= maxTries || !(await isImage(uri))) return null;
    // A little less than what `useRecoveredPhoto` waits.
    const pause = 4000 * 2 ** (last ? tries - 1 : 0);
    lastTry = { id, tries, next: performance.now() + Math.min(pause, 48_000) };
    note(() => addToRecord(id, { tries }));
    throw error;
  }
}

/** Whether a file starts like an image. True if that can't be told right now. */
async function isImage(uri: string) {
  const file = new File(uri);
  if (!file.exists || !file.size) return false;
  try {
    const handle = file.open(FileMode.ReadOnly);
    try {
      const start = String.fromCharCode(...(await handle.readBytes(12)));
      return /^(\xff\xd8\xff|\x89PNG|RIFF....WEBP|....ftyp)/s.test(start);
    } finally {
      handle.close();
    }
  } catch {
    return true;
  }
}

/**
 * Null if they weren't listed for this very choice. Throws if there's a list
 * that can't be read right now.
 */
async function earlierPhotos(id: string) {
  const file = beforeCameraFile();
  if (!file.exists) return null;
  const text = await file.text();
  try {
    const { choice, uris } = JSON.parse(text);
    return choice === id && Array.isArray(uris) ? new Set<unknown>(uris) : null;
  } catch {
    return null;
  }
}
