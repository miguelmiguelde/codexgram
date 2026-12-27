/** What a photo is being chosen for, and by whom. */
export type PickerPurpose = { userId: string } & (
  | { kind: "post" | "avatar" }
  | { kind: "chat"; to: string }
);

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

/** Reads a saved purpose. Null if it's damaged or belongs to someone else. */
export function parsePurpose(
  saved: string,
  userId: string,
): PickerPurpose | null {
  try {
    const { kind, to, userId: owner } = JSON.parse(saved);
    if (owner !== userId) return null;
    if (kind === "post" || kind === "avatar") return { kind, userId };
    return kind === "chat" && typeof to === "string" && to
      ? { kind, to, userId }
      : null;
  } catch {
    return null;
  }
}
