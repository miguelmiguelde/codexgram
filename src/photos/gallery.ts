import { Alert } from "@/alert";
import { config } from "@/config";
import { useSessionState } from "@/session/ConvexSession";
import { File } from "expo-file-system";
import { Linking, Platform } from "react-native";
import { newDownload } from "./downloads";

/** Where a photo is: a file on this phone, a path on our backend, or both. */
export type PhotoPlaces = { file?: string; path?: string };

/** The photo isn't there any more, so trying again won't help. */
export class Gone extends Error {}

/** All that Expo tells of the backend's answer, on both platforms. */
const statusOf = (error: unknown) =>
  Number(/response has status:? (\d{3})\b/.exec(String(error))?.[1]) ||
  undefined;

/** What React Native's `fetch` answers, in the words of Expo's downloads. */
function check({ ok, status }: Response) {
  if (!ok) throw new Error(`response has status ${status}`);
}

/** No answer at all, so the next photo won't get one either. */
export class NoAnswer extends Error {}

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

/** Loaded when it's needed: builds from before it was added don't have it. */
async function addToGallery(uri: string) {
  const { Asset } = await import("expo-media-library");
  await Asset.create(uri);
}

/** Adds chat photos to the phone's gallery, for as long as the session lasts. */
export function useGallery() {
  const { photoToken, signal } = useSessionState();

  /** Whether photos may be added. If not, the member is told, under `title`. */
  async function mayAdd(title: string) {
    const { granted, canAskAgain } = await askPermission();
    if (signal.aborted || granted) return !signal.aborted;
    Alert.alert(
      title,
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
    return false;
  }

  /**
   * Requests a photo as the member, so the backend decides whether they may
   * still have it. Throws `Gone` or `NoAnswer` for those.
   */
  async function ask(
    path: string,
    request: (
      url: string,
      options: { headers: Record<string, string>; signal: AbortSignal },
    ) => Promise<unknown>,
  ) {
    const once = async (isRetry: boolean) => {
      const token = await photoToken.get(isRetry);
      if (!token) throw new Error("There's no sign-in token");
      await request(config!.convexSiteUrl + path, {
        headers: { Authorization: `Bearer ${token}` },
        signal,
      });
    };
    try {
      // Tokens last a minute, so the first failure may just be an old one.
      await once(false).catch((error) => {
        if (signal.aborted || statusOf(error) === 404) throw error;
        return once(true);
      });
    } catch (error) {
      const status = statusOf(error);
      if (status === 404) throw new Gone();
      throw status ? error : new NoAnswer(String(error));
    }
  }

  /** Throws `Gone` or `NoAnswer` for those. Does nothing after signing out. */
  async function add({ file, path }: PhotoPlaces) {
    if (signal.aborted) return;
    if (file && new File(file).exists) {
      // The file is still there after either member deletes the photo, and the
      // screen this started on may not be, to notice that. The thumbnail is
      // refused in the same cases as the photo itself.
      if (path)
        await ask(path.replace("/full/", "/thumbnail/"), async (url, options) =>
          check(await fetch(url, options)),
        );
      if (!signal.aborted) await addToGallery(file);
      return;
    }
    if (!path) throw new Gone();
    const copy = newDownload();
    try {
      await ask(path, (url, options) =>
        File.downloadFileAsync(url, copy, { ...options, idempotent: true }),
      );
      // Signed out in the meantime.
      if (!signal.aborted) await addToGallery(copy.uri);
    } finally {
      try {
        if (copy.exists) copy.delete();
      } catch (error) {
        console.warn("Couldn't delete a downloaded photo", error);
      }
    }
  }

  return { mayAdd, add, signal };
}
