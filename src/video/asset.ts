import type { ImagePickerAsset } from "expo-image-picker";
import {
  isShortEnough,
  maxVideoBytes,
  tooLarge,
  tooLong,
} from "../../convex/model/videoLimits";

type Asset = Pick<ImagePickerAsset, "type" | "duration" | "fileSize">;

/** Whether what was chosen is a video. */
export const isVideo = ({ type }: Pick<Asset, "type">) => type === "video";

/** In seconds. Undefined if the phone doesn't say. */
export const lengthOf = ({ duration }: Pick<Asset, "duration">) =>
  duration ? duration / 1000 : undefined;

/** Why a video can't be shared, as far as the phone can tell. */
export function videoProblem(asset: Asset) {
  if (!isVideo(asset)) return undefined;
  const length = lengthOf(asset);
  if (length && !isShortEnough(length)) return tooLong;
  return (asset.fileSize ?? 0) > maxVideoBytes ? tooLarge : undefined;
}

/** What to call these: photos, videos, or both. */
export function wordFor(assets: readonly Pick<Asset, "type">[]) {
  const videos = assets.filter(isVideo).length;
  if (!videos) return { one: "photo", many: "photos" };
  if (videos === assets.length) return { one: "video", many: "videos" };
  return { one: "item", many: "photos and videos" };
}
