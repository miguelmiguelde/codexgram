import type { ImagePickerAsset } from "expo-image-picker";

/** What a photo is being chosen for, and by whom. */
export type PickerPurpose = { userId: string } & (
  | { kind: "post" | "avatar" }
  // `draft` identifies the message it's added to.
  | { kind: "chat"; to: string; draft?: string }
);

export type Unsent = { text: string; photos: ImagePickerAsset[] };

/**
 * What a message already had when more photos were being chosen for it, and the
 * other unsent messages the chat was holding.
 */
export type ChatDraft = Unsent & { held?: Unsent[] };

export const isEmpty = ({ text, photos }: Unsent) =>
  !text.trim() && !photos.length;

/** Reads a saved draft. Null if it's damaged or not the one with this ID. */
export function parseDraft(saved: string, id: string): ChatDraft | null {
  try {
    const { draft, held, ...message } = JSON.parse(saved);
    const unsent = draft === id ? parseUnsent(message) : null;
    if (!unsent || !Array.isArray(held)) return unsent;
    return { ...unsent, held: held.map(parseUnsent).filter((one) => !!one) };
  } catch {
    return null;
  }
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
    if (kind === "post" || kind === "avatar") return { kind, userId };
    return kind === "chat" && typeof to === "string" && to
      ? { kind, to, userId, ...(typeof draft === "string" && { draft }) }
      : null;
  } catch {
    return null;
  }
}
