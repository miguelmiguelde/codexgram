import { showError } from "@/show-error";
import { useMutation } from "convex/react";
import { Alert, type AlertButton } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

type Message = {
  id: Id<"messages">;
  outgoing: boolean;
  text: string;
  photos: readonly unknown[];
};

const ask = (title: string, message: string | undefined, buttons: AlertButton[]) =>
  Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, ...buttons], {
    cancelable: true,
  });

/**
 * Asks how to delete a delivered message, or one of its photos if it was opened
 * from a photo and has others.
 */
export function useDeleteMessage() {
  const remove = useMutation(api.messages.remove);
  const removePhoto = useMutation(api.messages.removePhoto);

  function askScope(
    title: string,
    { outgoing }: Message,
    run: (scope: "me" | "everyone") => Promise<unknown>,
    { what, detail }: { what: string; detail?: string },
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
                  "It disappears from both sides of this chat. This can’t be undone.",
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
    const whole = (title: string, detail?: string) =>
      askScope(
        title,
        message,
        (scope) => remove({ id, scope }),
        { what: "message", detail },
        onDeleted,
      );
    if (position === undefined || count < 2) return whole("Delete message?");
    ask("Delete photos", undefined, [
      {
        text: `All ${count} photos`,
        onPress: () =>
          whole(
            `Delete all ${count} photos?`,
            text ? "Their caption is deleted too." : undefined,
          ),
      },
      {
        text: "This photo",
        onPress: () =>
          askScope(
            "Delete this photo?",
            message,
            (scope) => removePhoto({ id, position, scope }),
            { what: "photo" },
            onDeleted,
          ),
      },
    ]);
  };
}
