import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { env } from "../_generated/server";

export function credentials() {
  const cloud = env.CLOUDINARY_CLOUD_NAME;
  const key = env.CLOUDINARY_API_KEY;
  const secret = env.CLOUDINARY_API_SECRET;
  if (!cloud || !key || !secret)
    throw new ConvexError("Photo uploads aren’t set up yet.");
  return { cloud, key, secret };
}

/** Where the phone uploads to. */
export const publicIdFor = (id: Id<"media">) => `codexgram/${id}`;

/**
 * Where chat photos live once verified. Cloudinary hands the uploader a
 * permanent link to the first location, and moving the file breaks it.
 */
export const chatPublicIdFor = (id: Id<"media">) => `codexgram/chat/${id}`;

/** Where older posts and profile pictures live once moved. */
export const movedPublicIdFor = (id: Id<"media">) => `codexgram/moved/${id}`;

const videoFolder = "codexgram/videos/";

/** Where videos are, from the start. Nobody is given the original. */
export const videoPublicIdFor = (id: Id<"media">) => videoFolder + id;

export const isVideoFile = (publicId: string) =>
  publicId.startsWith(videoFolder);

async function sha1(text: string) {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text)),
  );
}

/** Signs API parameters the way Cloudinary expects: sorted, joined, hashed. */
export async function sign(params: Record<string, string>, secret: string) {
  const query = Object.keys(params)
    .sort()
    .map((name) => `${name}=${params[name]}`)
    .join("&");
  return Array.from(await sha1(query + secret), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

const sizes = {
  full: "c_limit,f_auto,q_auto,w_1440",
  thumbnail: "c_fill,f_auto,h_500,q_auto,w_400",
  chat: "c_limit,f_webp,q_auto,w_1440",
  chatThumbnail: "c_limit,f_webp,q_auto,w_720",
  avatar: "c_fill,f_auto,g_auto,h_360,q_auto,w_360",
};

/**
 * What's made of each video, all of it right after the upload. The longest side
 * is as long as in what phones call 720p, and a minute takes about 12 MB. Every
 * phone plays this format.
 */
const videoSizes = {
  playback: ["br_1500k,c_limit,h_1280,vc_h264,w_1280", "mp4"],
  // The first frame, so that nothing jumps when it starts.
  full: ["c_limit,h_1280,q_auto,so_0,w_1280", "jpg"],
  thumbnail: ["c_fill,h_500,q_auto,so_0,w_400", "jpg"],
} as const;

/** For Cloudinary, to have them all made in the background. */
export const videoConversions = Object.values(videoSizes)
  .map((parts) => parts.join("/"))
  .join("|");

/** Like `deliveryUrl`, and just as secret. */
export async function videoDeliveryUrl(
  mediaId: Id<"media">,
  version: number | undefined,
  size: keyof typeof videoSizes,
) {
  const [transformation, format] = videoSizes[size];
  const file = `${videoPublicIdFor(mediaId)}.${format}`;
  return await signedUrl("video", transformation, version, file);
}

async function signedUrl(
  type: "image" | "video",
  transformation: string,
  version: number | undefined,
  file: string,
) {
  const { cloud, secret } = credentials();
  const path = `${transformation}/${file}`;
  const signature = btoa(String.fromCharCode(...(await sha1(path + secret))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .slice(0, 8);
  return `https://res.cloudinary.com/${cloud}/${type}/authenticated/s--${signature}--/${transformation}/v${version ?? 1}/${file}`;
}

/**
 * Signed URL for an authenticated asset. The original isn't publicly readable,
 * and a changed transformation fails the signature check. The link itself never
 * expires, so it must stay on the server. Phones use `/photos` and
 * `/chat-photos` instead, which check who is asking.
 */
export async function deliveryUrl(
  media: Doc<"media">,
  size: keyof typeof sizes,
  moved = false,
) {
  const publicId =
    media.purpose === "message"
      ? chatPublicIdFor(media._id)
      : moved
        ? movedPublicIdFor(media._id)
        : publicIdFor(media._id);
  return await signedUrl("image", sizes[size], media.version, publicId);
}
