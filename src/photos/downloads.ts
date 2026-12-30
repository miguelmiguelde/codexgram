import { Directory, File, Paths } from "expo-file-system";

/** Photos on their way to the gallery, which only takes files. */
const folder = () => new Directory(Paths.cache, "SavingPhotos");
let count = 0;

/** A new file. The gallery goes by its extension, and may show its name. */
export function newDownload() {
  folder().create({ intermediates: true, idempotent: true });
  // Chat photos always come as WebP. See `sizes` in convex/model/cloudinary.ts.
  return new File(folder(), `codexgram-${Date.now()}-${++count}.webp`);
}

/**
 * Chat photos mustn't stay in the app's files. Each is deleted once it's saved,
 * so this only finds one if the app was closed, or the session ended, before.
 */
export function forgetDownloads() {
  if (folder().exists) folder().delete();
}
