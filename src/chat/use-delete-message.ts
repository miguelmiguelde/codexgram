import { showError } from "@/show-error";
import { useMutation } from "convex/react";
import { Alert, type AlertButton } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

type Message = {
  id: Id<"messages">;
  outgoing: boolean;
  text: string;
  /** The ones this member can see. */
  photos: readonly unknown[];
  /** Whether it was sent with several, which the other member may still see. */
  batch?: boolean;
};

const ask = (title: string, message: string | undefined, buttons: AlertButton[]) =>
  Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, ...buttons], {
    cancelable: true,
  });

/**
 * Asks how to delete a delivered message, or one of its photos if it was opened
 * from a photo and was sent with others, even if this is the only one left here.
 */
export function useDeleteMessage() {
  const remove = useMutation(api.messages.remove);
  const removePhoto = useMutation(api.messages.removePhoto);

  function askScope(
    title: string,
    { outgoing }: Message,
    run: (scope: "me" | "everyone") => Promise<unknown>,
    { what, detail, warning }: { what: string; detail?: string; warning: string },
    onDeleted?: () => void,
  ) {
    const removeFor = (scope: "me" | "everyone") => () =>
      void run(scope).then(onDeleted, (error) =>
        showError(`Couldn’t delete the ${what}`, error),
      );
    ask(title, detail, [
      { text: "Delete for me", style: "destructive", onPress: removeFor("me") },
      ...(outgoing
        ? [
            {
              text: "Delete for everyone",
              style: "destructive" as const,
              onPress: () =>
                ask(
                  "Delete for everyone?",
                  `${warning} from both sides of this chat. This can’t be undone.`,
                  [
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: removeFor("everyone"),
                    },
                  ],
                ),
            },
          ]
        : []),
    ]);
  }

  return (message: Message, position?: number, onDeleted?: () => void) => {
    const { id, text } = message;
    const count = message.photos.length;
    const batch = message.batch || count > 1;
    const whole = (title: string, detail?: string) =>
      askScope(
        title,
        message,
        (scope) => remove({ id, scope }),
        {
          what: "message",
          detail,
          warning: batch
            ? "The whole message, with every photo in it, disappears"
            : "It disappears",
        },
        onDeleted,
      );
    if (position === undefined || !batch) return whole("Delete message?");
    const several = count > 1;
    ask(several ? "Delete photos" : "Delete photo", undefined, [
      {
        text: several ? `All ${count} photos` : "Whole message",
        onPress: () =>
          whole(
            several ? `Delete all ${count} photos?` : "Delete the whole message?",
            several
              ? text
                ? "Their caption is deleted too."
                : undefined
              : `The photos sent with this one${text ? " and their caption" : ""} are deleted too.`,
          ),
      },
      {
        text: "This photo",
        onPress: () =>
          askScope(
            "Delete this photo?",
            message,
            (scope) => removePhoto({ id, position, scope }),
            { what: "photo", warning: "This photo disappears" },
            onDeleted,
          ),
      },
    ]);
  };
}
