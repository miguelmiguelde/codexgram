import { Alert } from "@/alert";
import { useNotice } from "@/Notice";
import { useSessionState } from "@/session/ConvexSession";
import { readServerTime } from "@/stories/server-time";
import { useEffect, useRef } from "react";
import { useOutbox } from "./Outbox";
import type { Outgoing } from "./outbox-queue";
import { useFindRecipient, type Recipient } from "./recipient";

type Options = {
  /** The username it was shown with, when the member chose to send it. */
  confirmed?: string;
  /** Tries it again as a reply, for as long as its story is there. */
  asReply?: boolean;
  /** Its story went while the viewer was open. Then it can be discarded too. */
  isLost?: boolean;
};

type Answer = "send" | "discard" | "keep" | "again";

/** Follows each other, or has been told already that it may be refused. */
const canGo = (recipient: Recipient, { alone }: Outgoing) =>
  recipient.status === "known" && (recipient.canSend || !!alone);

/** Who it was for, by the name the member last saw it go to. */
const writtenTo = ({ alone, reply }: Outgoing) =>
  (alone ?? reply!.person).username;

/** The same rule as for showing its photo and offering to try it again. */
const isStoryOn = ({ reply }: Outgoing) =>
  !!reply?.preview && reply.preview.expiresAt > readServerTime().latest;

/** What is to be sent, and how. */
type Plan = {
  isLost: boolean;
  /** With its story, and not as a message by itself. */
  asReply: boolean;
  /** It was to go as a reply, but its story went in the meantime. */
  isLate: boolean;
};

/** Shows who would get it, by the name they have now, and all of its text. */
function ask(
  recipient: Recipient,
  item: Outgoing,
  { isLost, asReply, isLate }: Plan,
) {
  const { text } = item;
  const before = writtenTo(item);
  const now =
    recipient.status === "known" ? recipient.person.username : undefined;
  return new Promise<Answer>((resolve) => {
    const option = (text: string, answer: Answer, style?: "cancel") => ({
      text,
      style,
      onPress: () => resolve(answer),
    });
    const show = (
      title: string,
      parts: (string | false)[],
      buttons: ReturnType<typeof option>[],
    ) =>
      Alert.alert(
        isLost ? "This story is no longer available" : title,
        // All of it, as two can begin the same. Both phones let it scroll.
        parts.filter(Boolean).join("\n\n"),
        buttons,
      );
    const quote = `“${text}”`;

    if (now !== undefined && canGo(recipient, item)) {
      const renamed =
        now !== before &&
        `You wrote this to ${before}, whose username is now ${now}.`;
      show(
        asReply ? `Send to ${now} as a reply?` : `Send to ${now} as a message?`,
        isLost
          ? [
              `Your reply to ${now} wasn’t sent:`,
              quote,
              renamed,
              `You can still send it to ${now} as a message.`,
            ]
          : [isLate && "This story is no longer available.", quote, renamed],
        isLost
          ? [
              option("Discard", "discard", "cancel"),
              option("Send as message", "send"),
            ]
          : [option("Cancel", "keep", "cancel"), option("Send", "send")],
      );
      return;
    }
    const isUnknown = recipient.status === "unknown";
    const reason = isUnknown
      ? `You wrote this to ${before}, but we couldn’t check who that is now.`
      : now !== undefined
        ? `You can message ${now} once you both follow each other.`
        : "The account you wrote this to is no longer available.";
    show(
      "Message not sent",
      [
        isLost && "Your reply wasn’t sent:",
        quote,
        `${reason} It’s kept in Messages.`,
      ],
      [
        ...(isLost ? [option("Discard", "discard")] : []),
        option(isLost ? "Keep" : isUnknown ? "Cancel" : "OK", "keep", "cancel"),
        ...(isUnknown ? [option("Try again", "again")] : []),
      ],
    );
  });
}

/**
 * Sends the text of a reply by itself, or tries that or the reply again. Every
 * way to send one that waits goes through here. A message goes to an account, but the member only knows it by its username. So it only goes once
 * they agreed to the name that account has now, and the server is asked again
 * right after, as a dialog can stay open for long. Until then it stays unsent.
 */
export function useConfirmedSend() {
  const { find, sendAlone, resendReply, discard } = useOutbox();
  const findRecipient = useFindRecipient();
  const { signal } = useSessionState();
  const notify = useNotice();
  const isBusy = useRef(false);
  const isMounted = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => void (isMounted.current = false);
  }, []);

  async function settle(clientId: string, options: Options) {
    const { isLost = false } = options;
    let { confirmed, asReply = false } = options;
    let isLate = false;
    const before = find(clientId);
    if (!before) return;
    // A choice to send it was made, so it can't end without a word.
    let isChosen = confirmed !== undefined;
    // The name on screen can be newer than the one it was written to. Then the
    // member is told first.
    if (confirmed !== writtenTo(before)) confirmed = undefined;
    for (;;) {
      const recipient = await findRecipient(before.to);
      // It may have been discarded or sent from elsewhere meanwhile.
      const item = find(clientId);
      if (signal.aborted || !item?.error) return;
      // They agreed to a reply, which isn't the same as a message by itself.
      if (asReply && !isStoryOn(item)) {
        asReply = false;
        isLate = true;
        confirmed = undefined;
      }
      const now = recipient.status === "known" ? recipient.person : undefined;
      if (now && now.username === confirmed && canGo(recipient, item))
        return void (asReply ? resendReply : sendAlone)(clientId, now);
      // Not over another screen. It's in Messages.
      if (!isMounted.current) {
        if (isChosen) notify("Message not sent. See Messages.");
        return;
      }
      const answer = await ask(recipient, item, { isLost, asReply, isLate });
      if (answer === "discard") return discard(clientId);
      if (answer === "keep") return;
      if (answer === "send") {
        confirmed = now?.username;
        isChosen = true;
      }
    }
  }

  /** Settled once the member has decided, or it's on its way. */
  return async function confirmSend(clientId: string, options: Options = {}) {
    // A second tap, before the dialog is there.
    if (isBusy.current) return;
    isBusy.current = true;
    await settle(clientId, options).finally(() => (isBusy.current = false));
  };
}
