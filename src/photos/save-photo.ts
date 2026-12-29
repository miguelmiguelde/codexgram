import { config } from "@/config";
import { useSessionState } from "@/session/ConvexSession";
import { File } from "expo-file-system";
import { useRef, useState } from "react";
import { Alert, Linking, Platform } from "react-native";
import { newDownload } from "./downloads";

/** Where a photo is: a file on this phone, a path on our backend, or both. */
export type PhotoPlaces = { file?: string; path?: string };

/**
 * Only asks to add photos, never to see them. Android 11 and newer let any app
 * add its own, so there's nothing to ask.
 */
async function askPermission() {
  if (Platform.OS === "android" && Number(Platform.Version) >= 30)
    return { granted: true, canAskAgain: true };
  const { requestPermissionsAsync } = await import("expo-media-library");
  return await requestPermissionsAsync(true, ["photo"]);
}

const showGone = () =>
  Alert.alert("Photo not saved", "This photo is no longer available.");

/** Loaded when it's needed: builds from before it was added don't have it. */
async function addToGallery(uri: string) {
  const { Asset } = await import("expo-media-library");
  await Asset.create(uri);
}

/** The photo isn't there any more, so trying again won't help. */
class Gone extends Error {}

/** All that Expo tells of the backend's answer, on both platforms. */
const isMissing = (error: unknown) =>
  /response has status:? 404\b/.test(String(error));

/** Saves the open photo to the phone's gallery, after asking. */
export function useSavePhoto() {
  const { photoToken, signal } = useSessionState();
  const busy = useRef(false);
  /** Whether the question is open. Only one is, however often it's tapped. */
  const asking = useRef(false);
  const [isSaving, setSaving] = useState(false);

  /** As the member, so the backend decides whether they may still have it. */
  async function download(path: string, to: File, isRetry: boolean) {
    const token = await photoToken.get(isRetry);
    if (!token) throw new Error("There's no sign-in token");
    await File.downloadFileAsync(config!.convexSiteUrl + path, to, {
      headers: { Authorization: `Bearer ${token}` },
      idempotent: true,
      signal,
    });
  }

  async function save({ file, path }: PhotoPlaces) {
    const { granted, canAskAgain } = await askPermission();
    if (signal.aborted) return;
    if (!granted) {
      Alert.alert(
        "Photo not saved",
        canAskAgain
          ? "Codexgram needs your permission to add photos to your gallery."
          : "Codexgram isn’t allowed to add photos to your gallery. You can change that in Settings.",
        canAskAgain
          ? undefined
          : [
              { text: "Not now", style: "cancel" },
              { text: "Open Settings", onPress: () => Linking.openSettings() },
            ],
      );
      return;
    }
    if (file && new File(file).exists) await addToGallery(file);
    else {
      if (!path) throw new Gone();
      const copy = newDownload();
      try {
        // Tokens last a minute, so the first failure may just be an old one.
        await download(path, copy, false).catch((error) => {
          if (signal.aborted || isMissing(error)) throw error;
          return download(path, copy, true);
        });
        // Signed out in the meantime.
        if (signal.aborted) return;
        await addToGallery(copy.uri);
      } finally {
        try {
          if (copy.exists) copy.delete();
        } catch (error) {
          console.warn("Couldn't delete a downloaded photo", error);
        }
      }
    }
    if (!signal.aborted)
      Alert.alert("Photo saved", "You’ll find it in your photo gallery.");
  }

  /** `find` is asked once the member agrees. Null if the photo is gone by then. */
  function askSave(find: () => PhotoPlaces | null) {
    async function start() {
      if (busy.current || signal.aborted) return;
      const places = find();
      if (!places) return showGone();
      busy.current = true;
      setSaving(true);
      try {
        await save(places);
      } catch (error) {
        if (signal.aborted) return;
        // It may also have been deleted while it was being saved.
        if (error instanceof Gone || isMissing(error) || !find())
          return showGone();
        console.warn("Couldn't save a photo", error);
        Alert.alert(
          "Couldn’t save the photo",
          "Check your connection and free space, then try again.",
        );
      } finally {
        busy.current = false;
        setSaving(false);
      }
    }
    if (asking.current || busy.current) return;
    asking.current = true;
    const close = () => void (asking.current = false);
    Alert.alert(
      "Save this photo?",
      "It will be added to your device’s photo gallery.",
      [
        { text: "Cancel", style: "cancel", onPress: close },
        {
          text: "Save",
          onPress: () => {
            close();
            void start();
          },
        },
      ],
      // Android can also close it without a button.
      { cancelable: true, onDismiss: close },
    );
  }

  return { askSave, isSaving };
}
