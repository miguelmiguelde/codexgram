import { errorMessage } from "@/errors";
import { useMutation } from "convex/react";
import type { ImagePickerAsset } from "expo-image-picker";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { usePhotoUpload } from "./use-photo-upload";

export type Upload = {
  key: string;
  photo: ImagePickerAsset;
  caption: string;
  progress: number;
  /** Set once the file is stored, so a retry doesn't send it again. */
  mediaId?: Id<"media">;
  error?: string;
};

/** Posts on their way out. They reach feeds only after publishing succeeds. */
export function usePublishing() {
  const { send, verify } = usePhotoUpload();
  const create = useMutation(api.posts.create);
  const [uploads, setUploads] = useState<Upload[]>([]);

  const discard = (key: string) =>
    setUploads((current) => current.filter((item) => item.key !== key));

  async function run(upload: Upload) {
    const { key, photo, caption } = upload;
    const change = (values: Partial<Upload>) =>
      setUploads((current) =>
        current.map((item) =>
          item.key === key ? { ...item, ...values } : item,
        ),
      );
    let shown = 0;
    try {
      let { mediaId } = upload;
      if (!mediaId) {
        mediaId = await send(photo, "post", (fraction) => {
          // Coarse steps keep the feed from rerendering on every packet.
          const step = Math.floor(fraction * 20) / 20;
          if (step > shown) {
            shown = step;
            change({ progress: step });
          }
        });
        change({ mediaId, progress: 1 });
      }
      await verify(mediaId);
      await create({ mediaId, caption });
      discard(key);
    } catch (error) {
      change({ error: errorMessage(error) });
    }
  }

  function publish(photo: ImagePickerAsset, caption: string) {
    const upload = { key: String(Date.now()), photo, caption, progress: 0 };
    setUploads((current) => [upload, ...current]);
    run(upload);
  }

  function retry(upload: Upload) {
    const next = { ...upload, error: undefined };
    setUploads((current) =>
      current.map((item) => (item.key === upload.key ? next : item)),
    );
    run(next);
  }

  return { uploads, publish, retry, discard };
}
