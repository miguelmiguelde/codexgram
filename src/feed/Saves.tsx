import { useNotice } from "@/Notice";
import { usePendingFlags } from "@/use-pending-flags";
import { useMutation } from "convex/react";
import { createContext, useContext, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Post } from "./posts";

const SavesContext = createContext<ReturnType<typeof usePendingFlags> | null>(
  null,
);

export function SavesProvider({ children }: { children: ReactNode }) {
  const save = useMutation(api.saves.set);
  const notify = useNotice();
  const flags = usePendingFlags(
    "Couldn’t update your saved posts",
    (id, saved) => {
      // What the last one said doesn't hold for this one.
      notify(null);
      return save({ postId: id as Id<"posts">, saved });
    },
    (saved) => notify(saved ? "Post saved" : "Post removed from saved"),
  );
  return <SavesContext.Provider value={flags}>{children}</SavesContext.Provider>;
}

/** Whether the member saved a post, while a change to that may be on its way. */
export function usePostSave({ id, saved }: Pick<Post, "id" | "saved">) {
  const flags = useContext(SavesContext);
  if (!flags) throw new Error("Missing SavesProvider");
  return {
    saved: flags.pending.get(id) ?? saved,
    toggleSave: () => flags.toggle(id, saved),
  };
}
