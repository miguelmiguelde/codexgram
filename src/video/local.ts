import { File, Paths } from "expo-file-system";
import { createVideoPlayer, type VideoThumbnail } from "expo-video";
import { useEffect, useState } from "react";
import type { Photo } from "@/photos/picker";
import { isVideo } from "./asset";

/** It's on this phone, so it either opens soon or not at all. */
const patience = 10_000;

/** Opens a video on this phone for as long as `work` takes. Null if it can't. */
async function withVideo<T>(
  uri: string,
  work: (player: ReturnType<typeof createVideoPlayer>) => Promise<T> | T,
): Promise<T | null> {
  const player = createVideoPlayer(null);
  try {
    const isReady = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), patience);
      player.addListener("statusChange", ({ status }) => {
        if (status !== "readyToPlay" && status !== "error") return;
        clearTimeout(timer);
        resolve(status === "readyToPlay");
      });
    });
    await player.replaceAsync({ uri });
    return (await isReady) ? await work(player) : null;
  } finally {
    player.release();
  }
}

/**
 * What the camera recorded before Android closed the app. Null if it can't be
 * played. The gallery's videos come with all of this.
 */
export const measureVideo = (uri: string) =>
  withVideo(uri, (player): Photo => {
    const { width, height } = player.videoTrack?.size ?? {
      width: 9,
      height: 16,
    };
    return {
      uri,
      width,
      height,
      type: "video",
      mimeType: "video/mp4",
      duration: player.duration * 1000,
      fileSize: new File(uri).size,
    };
  });

/** One after the other, as phones can only open a few videos at a time. */
let turns: Promise<unknown> = Promise.resolve();
const pictures = new Map<string, Promise<VideoThumbnail | null>>();

function firstPicture(uri: string) {
  let picture = pictures.get(uri);
  if (!picture) {
    picture = turns.then(() =>
      withVideo(uri, async (player) => {
        const [first] = await player.generateThumbnailsAsync([0], {
          maxWidth: 300,
          maxHeight: 300,
        });
        return first ?? null;
      }).catch(() => null),
    );
    turns = picture;
    pictures.set(uri, picture);
  }
  return picture;
}

/** What to show for a chosen photo or video. Null until there is something. */
export function usePicture(photo: Photo): string | VideoThumbnail | null {
  const { uri } = photo;
  const isClip = isVideo(photo);
  const [found, setFound] = useState<{
    uri: string;
    picture: VideoThumbnail | null;
  }>();
  useEffect(() => {
    if (!isClip) return;
    let current = true;
    firstPicture(uri).then((picture) => current && setFound({ uri, picture }));
    return () => {
      current = false;
    };
  }, [uri, isClip]);
  if (!isClip) return uri;
  return found?.uri === uri ? found.picture : null;
}

/**
 * Deletes the copy of a video that the gallery or camera made, once it's shared
 * or given up. They're too large to leave to the phone.
 */
export function dropCopy(photo: Photo) {
  if (!isVideo(photo)) return;
  const cache = Paths.cache.uri.replace(/\/$/, "") + "/";
  // Expo gives each copy a generated name. Never follow a path outside the
  // private cache or remove a gallery asset handed over by reference.
  if (
    !photo.uri.startsWith(cache) ||
    !/^(ImagePicker\/)?[\w-]+\.[\w]+$/.test(photo.uri.slice(cache.length))
  )
    return;
  pictures.delete(photo.uri);
  try {
    const file = new File(photo.uri);
    if (file.exists) file.delete();
  } catch (error) {
    console.warn("Couldn't delete a video's copy", error);
  }
}
