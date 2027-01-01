import type { ComponentProps } from "react";
import { ActionMenu } from "./ActionMenu";
import type { ReactionChoice } from "./reactions";
import { useDeleteMessage } from "./use-delete-message";

type Message = Parameters<ReturnType<typeof useDeleteMessage>["menuFor"]>[0];

type Props = {
  /** As it is now. Undefined while the menu is closed. */
  message?: Message;
  /** Set if one of its photos was held. */
  position?: number;
  reactions?: ReactionChoice[];
  onSaveOne: () => void;
  onSaveAll: () => void;
  onClose: ComponentProps<typeof ActionMenu>["onClose"];
};

/**
 * What can be done with a message that's held. Made anew each time, so it never
 * offers what has changed since it opened.
 */
export function MessageMenu({
  message,
  position,
  reactions,
  onSaveOne: saveOne,
  onSaveAll: saveAll,
  onClose,
}: Props) {
  const { menuFor } = useDeleteMessage();
  const menu =
    message && menuFor(message, position, { reactions, saveOne, saveAll });
  return <ActionMenu menu={menu} onClose={onClose} />;
}
