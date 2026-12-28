import { Directory, File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import * as SecureStore from "expo-secure-store";
import { Alert, Linking, Platform } from "react-native";
import { maxPhotos } from "../../convex/model/photos";
import {
  cameraOpenedAt,
  newestSince,
  parsePurpose,
  type PickerPurpose,
} from "./picker-purpose";

export type Photo = ImagePicker.ImagePickerAsset;
export type { PickerPurpose } from "./picker-purpose";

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

export const forgetPicker = () => SecureStore.deleteItemAsync(key);

/**
 * Android can close the app to free memory while the gallery or camera is open.
 * Noting what the photo is for lets the next launch put it in the right place.
 */
async function open(
  purpose: PickerPurpose,
  launch: () => Promise<ImagePicker.ImagePickerResult>,
  cameraAt?: number,
) {
  await SecureStore.setItemAsync(
    key,
    JSON.stringify({ ...purpose, cameraAt }),
  ).catch(() => {});
  try {
    return (await launch()).assets ?? [];
  } finally {
    await forgetPicker().catch(() => {});
  }
}

async function choose(
  purpose: PickerPurpose,
  settings: ImagePicker.ImagePickerOptions,
) {
  try {
    return await open(purpose, () =>
      ImagePicker.launchImageLibraryAsync(settings),
    );
  } catch {
    Alert.alert("Couldn’t open your photos", "Please try again.");
    return [];
  }
}

export const pickPhoto = async (purpose: PickerPurpose) =>
  (await choose(purpose, purpose.kind === "avatar" ? square : options)).at(0);

/** Up to `limit` photos, in the order they were chosen. */
export const pickPhotos = (purpose: PickerPurpose, limit: number) =>
  choose(purpose, {
    ...options,
    allowsMultipleSelection: true,
    orderedSelection: true,
    selectionLimit: limit,
  });

export async function takePhoto(purpose: PickerPurpose) {
  try {
    const { granted, canAskAgain } =
      await ImagePicker.requestCameraPermissionsAsync();
    if (granted)
      return (
        await open(
          purpose,
          () => ImagePicker.launchCameraAsync(options),
          Date.now(),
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
 * chose them. More than one is only possible for a chat. Null on iOS, and whenever there's nothing to recover.
 */
export async function recoverPhoto(userId: string) {
  if (Platform.OS !== "android") return null;
  const saved = await SecureStore.getItemAsync(key).catch(() => null);
  if (!saved) return null;
  await forgetPicker().catch(() => {});
  const purpose = parsePurpose(saved, userId);
  if (!purpose) return null;
  const result = await ImagePicker.getPendingResultAsync().catch(() => null);
  const chosen = (result && "assets" in result && result.assets) || [];
  const taken = chosen.length
    ? undefined
    : await findCameraPhoto(cameraOpenedAt(saved)).catch(() => undefined);
  const photos = taken ? [taken] : chosen.slice(0, maxPhotos);
  return photos.length ? { purpose, photos } : null;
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
