import { useMutation } from "convex/react";
import { useState, useSyncExternalStore } from "react";
import { api } from "../../convex/_generated/api";
import { PublishQueue } from "./publish-queue";
import { usePhotoUpload } from "./use-photo-upload";

/** Posts on their way out. They reach feeds only after publishing succeeds. */
export function usePublishing() {
  const { send, verify } = usePhotoUpload();
  const create = useMutation(api.posts.create);
  const [queue] = useState(
    () =>
      new PublishQueue({
        upload: (photo, onProgress) =>
          send(photo, { purpose: "post" }, onProgress),
        verify,
        create,
      }),
  );
  const uploads = useSyncExternalStore(queue.subscribe, queue.getItems);
  const { publish, retry, discard } = queue;
  return { uploads, publish, retry, discard };
}
