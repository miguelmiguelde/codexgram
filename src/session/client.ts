import { ConvexReactClient } from "convex/react";

export class SessionEnded extends Error {
  name = "SessionEnded";
  constructor() {
    super("The session that started this has ended.");
  }
}

/**
 * A Convex connection for exactly one sign-in session.
 *
 * Convex keeps unsent mutations and sends them under whichever login the client
 * has by then. Sharing one client would therefore let something written by one
 * member go out as the next one. Ending the session drops whatever hasn't been
 * sent, and refuses anything that's still running and tries to send later.
 */
export class SessionClient extends ConvexReactClient {
  private readonly controller = new AbortController();

  /** Aborted when the session ends. Uploads outside Convex listen to it. */
  readonly signal = this.controller.signal;

  end() {
    if (this.signal.aborted) return;
    this.controller.abort();
    this.close().catch(() => {});
  }

  // `any` stands in for the base class's generics. Callers still see those,
  // because `useMutation` and `useAction` take a plain ConvexReactClient.
  mutation(mutation: any, ...rest: any[]): Promise<any> {
    return this.signal.aborted
      ? Promise.reject(new SessionEnded())
      : super.mutation(mutation, ...(rest as [any]));
  }

  action(action: any, ...rest: any[]): Promise<any> {
    return this.signal.aborted
      ? Promise.reject(new SessionEnded())
      : super.action(action, ...(rest as [any]));
  }

  // React may still clean up after the session has ended.
  clearAuth() {
    if (!this.signal.aborted) super.clearAuth();
  }
}
