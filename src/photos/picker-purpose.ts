import type { ImagePickerAsset } from "expo-image-picker";

/** What a photo is being chosen for, and by whom. */
export type PickerPurpose = { userId: string } & (
  | { kind: "post" | "avatar" | "story" }
  // `draft` identifies the message it's added to.
  | { kind: "chat"; to: string; draft?: string }
);

export type Unsent = { text: string; photos: ImagePickerAsset[] };

/**
 * What a message already had when more photos were being chosen for it, and the
 * other unsent messages the chat was holding.
 */
export type ChatDraft = Unsent & { held?: Unsent[] };

/** A choice that Android interrupted, with everything it takes to finish it. */
export type Interrupted = {
  id: string;
  purpose: PickerPurpose;
  photos: ImagePickerAsset[];
  draft?: ChatDraft;
  /**
   * There may be a photo of the member's, but it can't be told whose the ones
   * on this phone are. The member is asked for it again.
   */
  retake?: true;
  /**
   * Something was chosen, but the phone couldn't read it, and Android hands it
   * over only once. The member is asked to choose it again.
   */
  isLost?: true;
};

export const isEmpty = ({ text, photos }: Unsent) =>
  !text.trim() && !photos.length;

/**
 * Reads a saved draft. Null if it's damaged or not the one with this ID.
 * `isUnclear` if photos were left out of it: see `withoutUnclear`.
 */
export function parseDraft(saved: string, id: string) {
  try {
    const { draft, isChecked, ...message } = JSON.parse(saved);
    const found = draft === id ? parseMessage(message) : null;
    if (!found) return null;
    const checked = isChecked === true ? found : withoutUnclear(found);
    return { draft: checked, isUnclear: checked !== found };
  } catch {
    return null;
  }
}

/**
 * What the gallery and camera hand over says what type it is. Earlier versions
 * also looked for the camera's photo themselves, and could take one that another
 * member had left. Those have no type.
 */
const isHandedOver = ({ type }: ImagePickerAsset) => typeof type === "string";

/**
 * A message that an earlier version saved, without the photos that may not be
 * the member's. The same one if it has none of those. This version only saves
 * photos it's sure of, and marks its files with `isChecked`.
 */
function withoutUnclear(draft: ChatDraft): ChatDraft {
  const all = [draft, ...(draft.held ?? [])].flatMap(({ photos }) => photos);
  if (all.every(isHandedOver)) return draft;
  const check = <T extends Unsent>(one: T): T => ({
    ...one,
    photos: one.photos.filter(isHandedOver),
  });
  return {
    ...check(draft),
    ...(draft.held && { held: draft.held.map(check) }),
  };
}

/** The same for a recovered choice. The member is asked for what's left out. */
export function checkRecovered(one: Interrupted): Interrupted {
  const photos = one.photos.filter(isHandedOver);
  const draft = one.draft && withoutUnclear(one.draft);
  if (photos.length === one.photos.length && draft === one.draft) return one;
  return {
    ...one,
    photos,
    draft,
    // Only a chat has a place to ask.
    ...(one.purpose.kind === "chat" && { retake: true }),
  };
}

/** Reads the interrupted choices, without any that are damaged. */
export function parseRecovered(list: any[]): Interrupted[] {
  return list.flatMap((one) => {
    const purpose = parsePurpose(JSON.stringify(one?.purpose ?? null));
    const found = parseUnsent({ text: "", photos: one?.photos });
    if (typeof one?.id !== "string" || !purpose || !found) return [];
    const draft = (one.draft && parseMessage(one.draft)) || undefined;
    return {
      id: one.id,
      purpose,
      photos: found.photos,
      draft,
      ...(one.retake === true && { retake: true as const }),
      ...(one.isLost === true && { isLost: true as const }),
    };
  });
}

function parseMessage(saved: Partial<ChatDraft>): ChatDraft | null {
  const unsent = parseUnsent(saved);
  if (!unsent || !Array.isArray(saved.held)) return unsent;
  return {
    ...unsent,
    held: saved.held.map(parseUnsent).filter((one) => !!one),
  };
}

function parseUnsent(saved: Partial<Unsent> | null): Unsent | null {
  const { text, photos } = saved ?? {};
  if (typeof text !== "string" || !Array.isArray(photos)) return null;
  return {
    text,
    photos: photos.filter(
      (photo) =>
        typeof photo?.uri === "string" &&
        typeof photo.width === "number" &&
        typeof photo.height === "number",
    ),
  };
}

/** What an interrupted choice adds to a message, without repeating a photo. */
export function addPhotos<T extends { uri: string }>(
  ...groups: readonly (readonly T[])[]
) {
  const byUri = new Map<string, T>();
  for (const photo of groups.flat())
    if (!byUri.has(photo.uri)) byUri.set(photo.uri, photo);
  return [...byUri.values()];
}

/**
 * The photo the camera left behind, newest first. An empty file means the
 * member never took one, and an older one belongs to an earlier choice.
 */
export const newestSince = <T extends { size: number; modifiedAt: number }>(
  files: T[],
  since: number,
) =>
  files
    .filter(({ size, modifiedAt }) => size > 0 && modifiedAt >= since)
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
    .at(0);

/**
 * What tells one saved choice from another. Those from older versions have no
 * ID, but always give the same answer.
 */
export function choiceId(saved: string): string {
  try {
    const saves = JSON.parse(saved);
    if (typeof saves.choice === "string") return saves.choice;
    // Added after it was saved, so they don't say which one it is.
    const { chosen: _, tries: __, lost: ___, ...rest } = saves;
    return JSON.stringify(rest);
  } catch {
    return saved;
  }
}

/** The photos Android handed over, if they were noted with the choice. */
export function chosenPhotos(saved: string) {
  try {
    const { chosen } = JSON.parse(saved);
    return parseUnsent({ text: "", photos: chosen })?.photos ?? null;
  } catch {
    return null;
  }
}

/** Whether something was chosen that couldn't be read. */
export function isLostChoice(saved: string) {
  try {
    return JSON.parse(saved).lost === true;
  } catch {
    return false;
  }
}

/** The same photos from the file that stands in for the record. Null if it's for another. */
export function parseHandedOver(saved: string, id: string, userId: string) {
  try {
    const { choice, userId: by } = JSON.parse(saved);
    return choice === id && by === userId ? chosenPhotos(saved) : null;
  } catch {
    return null;
  }
}

/** How often its camera photo couldn't be loaded. */
export function failedTries(saved: string): number {
  try {
    const { tries } = JSON.parse(saved);
    return typeof tries === "number" ? tries : 0;
  } catch {
    return 0;
  }
}

/** When the camera was opened, or null if the gallery was. */
export function cameraOpenedAt(saved: string) {
  try {
    const { cameraAt } = JSON.parse(saved);
    return typeof cameraAt === "number" ? cameraAt : null;
  } catch {
    return null;
  }
}

/**
 * Reads a saved purpose. Null if it's damaged, or belongs to someone other than
 * `userId` when that's given.
 */
export function parsePurpose(
  saved: string,
  expected?: string,
): PickerPurpose | null {
  try {
    const { kind, to, draft, userId } = JSON.parse(saved);
    if (typeof userId !== "string" || userId !== (expected ?? userId))
      return null;
    if (kind === "post" || kind === "avatar" || kind === "story")
      return { kind, userId };
    return kind === "chat" && typeof to === "string" && to
      ? { kind, to, userId, ...(typeof draft === "string" && { draft }) }
      : null;
  } catch {
    return null;
  }
}
