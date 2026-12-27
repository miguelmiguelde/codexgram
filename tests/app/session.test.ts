import { makeFunctionReference } from "convex/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { errorMessage, isSessionEnded } from "@/errors";
import { cleanUp, sessionEnded } from "@/session/cleanup";
import { SessionClient, SessionEnded } from "@/session/client";
import {
  createTokenFetcher,
  expiry,
  isPermanentAuthError,
} from "@/session/tokens";

const send = makeFunctionReference<"mutation">("messages:send");
const upload = makeFunctionReference<"action">("media:verify");

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const token = (name: string) =>
  `${encode({ alg: "none" })}.${encode({ sub: name, iat: 1, exp: 4e9 })}.x`;

/** Records everything a client would have put on the wire. */
function network() {
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1;
    readyState = 0;
    sent: string[] = [];
    onopen?: () => void;
    onclose?: (event: object) => void;
    constructor() {
      sockets.push(this);
    }
    connect() {
      this.readyState = 1;
      this.onopen?.();
    }
    send(message: string) {
      this.sent.push(message);
    }
    close() {
      this.readyState = 3;
      this.onclose?.({ code: 1000, reason: "" });
    }
  }
  const connect = (name: string) => {
    const client = new SessionClient("https://test.convex.cloud", {
      webSocketConstructor: Socket as unknown as typeof WebSocket,
      unsavedChangesWarning: false,
    });
    client.setAuth(async () => token(name));
    // Subscribing opens the connection.
    client.watchQuery(makeFunctionReference<"query">("a:b")).onUpdate(() => {});
    return client;
  };
  const wire = () => sockets.flatMap((socket) => socket.sent).join("\n");
  return { sockets, connect, wire };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("switching accounts", () => {
  test("a queued message is never sent by the next member", async () => {
    const { sockets, connect, wire } = network();
    const alice = connect("alice");
    await settle();
    // Offline: the socket never opened.
    alice.mutation(send, { text: "from alice" }).catch(() => {});
    await settle();
    alice.end();

    connect("bob");
    await settle();
    for (const socket of sockets) if (socket.readyState === 0) socket.connect();
    await settle();
    expect(wire()).toContain(token("bob"));
    expect(wire()).not.toContain("from alice");
  });

  test("the same setup does send while the session lasts", async () => {
    const { sockets, connect, wire } = network();
    const alice = connect("alice");
    await settle();
    alice.mutation(send, { text: "from alice" }).catch(() => {});
    sockets[0].connect();
    await settle();
    expect(wire()).toContain("from alice");
  });

  test("work still running when the session ends is refused", async () => {
    const { sockets, connect, wire } = network();
    const alice = connect("alice");
    await settle();
    sockets[0].connect();
    alice.end();
    const late = alice.mutation(send, { text: "late" });
    await expect(late).rejects.toBeInstanceOf(SessionEnded);
    await expect(alice.action(upload, {})).rejects.toBeInstanceOf(SessionEnded);
    expect(wire()).not.toContain("late");
    expect(alice.signal.aborted).toBe(true);
    expect(isSessionEnded(await late.catch((error) => error))).toBe(true);
  });

  test("ending twice, and React's own cleanup afterwards, are harmless", () => {
    const { connect } = network();
    const alice = connect("alice");
    alice.end();
    alice.end();
    expect(() => alice.clearAuth()).not.toThrow();
  });
});

describe("sign-in tokens", () => {
  function fetcher(
    answers: (string | null | Error | object)[],
    isActive = () => true,
  ) {
    const problems: (string | undefined)[] = [];
    const waits: number[] = [];
    const asked: boolean[] = [];
    const fetchToken = createTokenFetcher({
      getToken: async (skipCache) => {
        asked.push(skipCache);
        const answer = answers.shift();
        if (answer !== null && typeof answer === "object") throw answer;
        return answer ?? null;
      },
      isActive,
      isPermanent: isPermanentAuthError,
      onProblem: (problem) => problems.push(problem),
      wait: async (ms) => void waits.push(ms),
    });
    return { fetchToken, problems, waits, asked };
  }

  test("a missing token is asked for again, past the cache", async () => {
    const { fetchToken, problems, asked } = fetcher([null, "token"]);
    expect(await fetchToken(false)).toBe("token");
    expect(asked).toEqual([false, true]);
    expect(problems).toEqual(["retrying", undefined]);
  });

  test("a lost connection is retried with growing pauses", async () => {
    const offline = Array.from({ length: 8 }, () => new Error("offline"));
    const { fetchToken, waits } = fetcher([...offline, "token"]);
    expect(await fetchToken(false)).toBe("token");
    expect(waits).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
  });

  test("a refusal is reported at once instead of retried forever", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fetchToken, problems, waits } = fetcher([{ status: 404 }, "token"]);
    expect(await fetchToken(false)).toBe(null);
    expect(problems).toEqual(["failed"]);
    expect(waits).toEqual([]);
    // What "Try again" does.
    expect(await fetchToken(true)).toBe("token");
    expect(problems.at(-1)).toBe(undefined);
  });

  test("never getting a token ends in a failure the member can act on", async () => {
    const { fetchToken, problems } = fetcher([]);
    expect(await fetchToken(false)).toBe(null);
    expect(problems.at(-1)).toBe("failed");
  });

  test("trying again replaces the attempt that's still waiting", async () => {
    const wakes: (() => void)[] = [];
    const problems: (string | undefined)[] = [];
    let online = false;
    const getToken = vi.fn(async () => {
      if (!online) throw new Error("offline");
      return "token";
    });
    const fetchToken = createTokenFetcher({
      getToken,
      isActive: () => true,
      isPermanent: isPermanentAuthError,
      onProblem: (problem) => problems.push(problem),
      wait: () => new Promise<void>((resolve) => wakes.push(resolve)),
    });
    const attempts = [fetchToken(false), fetchToken(true), fetchToken(true)];
    await settle();
    expect(getToken).toHaveBeenCalledTimes(3);
    // Only the last one is still trying, and the others don't report anything.
    expect(wakes).toHaveLength(1);
    expect(problems).toEqual(["retrying"]);

    online = true;
    wakes[0]();
    expect(await Promise.all(attempts)).toEqual(["token", "token", "token"]);
    expect(getToken).toHaveBeenCalledTimes(4);
  });

  test("an attempt that wakes up after a retry asks nothing", async () => {
    const wakes: (() => void)[] = [];
    const getToken = vi
      .fn(async (): Promise<string | null> => "token")
      .mockRejectedValueOnce(new Error("offline"));
    const fetchToken = createTokenFetcher({
      getToken,
      isActive: () => true,
      isPermanent: isPermanentAuthError,
      onProblem: () => {},
      wait: () => new Promise<void>((resolve) => wakes.push(resolve)),
    });
    const first = fetchToken(false);
    await settle();
    expect(await fetchToken(true)).toBe("token");
    wakes[0]();
    expect(await first).toBe("token");
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  test("rate limits and server errors are temporary", () => {
    for (const status of [408, 429, 500, 503])
      expect(isPermanentAuthError({ status })).toBe(false);
    for (const status of [400, 401, 403, 404, 422])
      expect(isPermanentAuthError({ status })).toBe(true);
    expect(isPermanentAuthError(new Error("network"))).toBe(false);
    expect(isPermanentAuthError(null)).toBe(false);
  });

  test("a token that arrives after signing out is dropped", async () => {
    let active = true;
    const fetchToken = createTokenFetcher({
      getToken: async () => {
        active = false;
        return "alice";
      },
      isActive: () => active,
      isPermanent: () => false,
      onProblem: () => {},
    });
    expect(await fetchToken(false)).toBe(null);
  });

  test("expiry reads a token and survives a damaged one", () => {
    expect(expiry(token("alice"))).toBe(4e12);
    expect(expiry("nonsense")).toBe(0);
  });
});

describe("cleaning up after a session", () => {
  afterEach(() => vi.restoreAllMocks());

  test("notices signing out, expiry, switching, and an end while closed", () => {
    expect(sessionEnded("a", null)).toBe(true);
    expect(sessionEnded("a", undefined)).toBe(true);
    expect(sessionEnded("a", "b")).toBe(true);
    expect(sessionEnded(undefined, null)).toBe(true);

    expect(sessionEnded("a", "a")).toBe(false);
    expect(sessionEnded(null, "a")).toBe(false);
    expect(sessionEnded(null, null)).toBe(false);
    expect(sessionEnded(undefined, "a")).toBe(false);
  });

  test("one failing step doesn't stop the others, and is retried later", async () => {
    const ran: string[] = [];
    const pending: boolean[] = [];
    const report = vi.fn();
    const failed = await cleanUp({
      steps: {
        memory: () => {
          throw new Error("no");
        },
        disk: async () => false,
        files: () => void ran.push("files"),
      },
      setPending: async (value) => void pending.push(value),
      report,
    });
    expect(failed).toEqual(["memory", "disk"]);
    expect(ran).toEqual(["files"]);
    expect(report).toHaveBeenCalledWith(["memory", "disk"]);
    // Still marked, so the next launch finishes it.
    expect(pending).toEqual([true]);
  });

  test("a complete cleanup clears the mark", async () => {
    const pending: boolean[] = [];
    const failed = await cleanUp({
      steps: { all: async () => true },
      setPending: async (value) => void pending.push(value),
    });
    expect(failed).toEqual([]);
    expect(pending).toEqual([true, false]);
  });
});

test("unknown errors get a message fit for members", () => {
  expect(errorMessage(new Error("[CONVEX M(a:b)] Server Error"))).toBe(
    "Check your connection and try again.",
  );
});
