import type { File } from "expo-file-system";

/**
 * Writes a file and reads it back. Throws unless it's all there: a phone can
 * say it wrote something that was cut short, for example when it's full.
 */
export async function writeWhole(file: File, text: string) {
  await file.write(text);
  if ((await file.text()) !== text)
    throw new Error(`${file.uri} wasn't stored completely`);
}
