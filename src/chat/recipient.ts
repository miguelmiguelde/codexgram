import { config } from "@/config";
import type { Profile } from "@/feed/profiles";
import { useSessionState } from "@/session/ConvexSession";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

/** Who an account is right now, as far as the server could be asked. */
export type Recipient =
  | { status: "known"; person: Profile; canSend: boolean }
  /** Deleted, or not to be seen by this member. */
  | { status: "gone" }
  /** The server didn't answer. */
  | { status: "unknown" };

/** After this it isn't waited for any longer. */
const patience = 6000;

/**
 * Asks the server who has this ID now. Someone may have changed their username
 * since, and another member may have taken it. It's a request of its own, as a
 * query on the open connection gives back what it last heard when that is down.
 */
export function useFindRecipient() {
  const { photoToken } = useSessionState();

  async function ask(profileId: Id<"profiles">): Promise<Recipient> {
    // The token may have been refused, or the connection just been lost.
    for (const isRetry of [false, true])
      try {
        const auth =
          (!isRetry && photoToken.peek()) || (await photoToken.get(isRetry));
        if (!auth) continue;
        const client = new ConvexHttpClient(config!.convexUrl, {
          auth,
          logger: false,
        });
        const thread = await client.query(api.messages.thread, { profileId });
        if (!thread) return { status: "gone" };
        const { person, canSend } = thread;
        return { status: "known", person, canSend };
      } catch {}
    return { status: "unknown" };
  }

  return async function findRecipient(id: Id<"profiles">) {
    let timer: ReturnType<typeof setTimeout>;
    const tooLong = new Promise<Recipient>((resolve) => {
      timer = setTimeout(() => resolve({ status: "unknown" }), patience);
    });
    return Promise.race([ask(id), tooLong]).finally(() => clearTimeout(timer));
  };
}
