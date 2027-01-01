import type { FunctionReturnType } from "convex/server";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Emoji } from "../../convex/model/reactions";
import { usePendingChoices } from "@/use-pending-flags";

type Delivered = FunctionReturnType<typeof api.messages.list>["page"][number];
export type Reactions = Delivered["reactions"];

/** In the order they're offered, with what a screen reader calls them. */
const names: Record<Emoji, string> = {
  "❤️": "heart",
  "👍": "thumbs up",
  "👎": "thumbs down",
  "😂": "laughing",
  "😮": "surprised",
  "😢": "sad",
  "😡": "angry",
};
const emojis = Object.keys(names) as Emoji[];

/** One of the choices above a message's menu. */
export type ReactionChoice = {
  testID: string;
  emoji: string;
  label: string;
  isSelected: boolean;
  onPress: () => void;
};

/** Names what it removes, so that it can't take back a newer one. */
type Choice = { emoji: Emoji; isRemoved: boolean };

/** Shows the member's own reactions at once, while they're saved. */
export function useReactions() {
  const react = useMutation(api.messages.react);
  const unreact = useMutation(api.messages.unreact);
  const { pending, set } = usePendingChoices<Choice>(
    "Couldn’t update your reaction",
    (key, { emoji, isRemoved }) => {
      const id = key as Id<"messages">;
      return isRemoved ? unreact({ id, emoji }) : react({ id, emoji });
    },
  );

  /** Undefined from a backend that doesn't know them. */
  function reactionsOf({
    id,
    reactions,
  }: Pick<Delivered, "id"> & { reactions?: Reactions }) {
    const choice = pending.get(id);
    return reactions && choice
      ? { ...reactions, mine: choice.isRemoved ? null : choice.emoji }
      : reactions;
  }

  /**
   * Choosing the current one takes it back. That's all that's left once the two
   * can't message each other.
   */
  const choicesFor = (
    id: string,
    { mine }: Reactions,
    canReact: boolean,
  ): ReactionChoice[] =>
    emojis
      .filter((emoji) => canReact || emoji === mine)
      .map((emoji) => {
        const isSelected = emoji === mine;
        return {
          testID: `react-${names[emoji].replace(" ", "-")}`,
          emoji,
          label: isSelected
            ? `Remove ${names[emoji]} reaction`
            : `React with ${names[emoji]}`,
          isSelected,
          onPress: () => void set(id, { emoji, isRemoved: isSelected }),
        };
      });

  return { reactionsOf, choicesFor };
}

/** Who reacted how, in words. Empty without any. */
export const describeReactions = (
  { mine, theirs }: Reactions,
  username: string,
) =>
  [
    mine && `You reacted with ${names[mine]}`,
    theirs && `${username} reacted with ${names[theirs]}`,
  ]
    .filter(Boolean)
    .join(", ");
