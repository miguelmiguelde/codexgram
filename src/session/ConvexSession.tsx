import { useAuth, useSession } from "@clerk/expo";
import { ConvexProviderWithAuth } from "convex/react";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ActivityIndicator, AppState, View } from "react-native";
import { forgetAlerts } from "@/alert";
import { config } from "@/config";
import { endOthers } from "@/notifications/device";
import { sessionEnded } from "./cleanup";
import { SessionClient } from "./client";
import { clearMemberData, finishClearing } from "./member-data";
import {
  createTokenFetcher,
  expiry,
  isPermanentAuthError,
  type AuthProblem,
} from "./tokens";

type Session = {
  userId: string | null | undefined;
  /** Aborted when the session ends. */
  signal: AbortSignal;
  /** Why Convex has no login although the member is signed in. */
  problem?: AuthProblem;
  retry: () => void;
  /** A login token for photo requests. `peek` is for avoiding a flicker. */
  photoToken: {
    peek: () => string | undefined;
    get: (skipCache: boolean) => Promise<string | null>;
  };
};

type Auth = ReturnType<
  Parameters<typeof ConvexProviderWithAuth>[0]["useAuth"]
>;

const SessionContext = createContext<Session | null>(null);
const AuthContext = createContext<Auth | null>(null);

export function useSessionState() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("Missing ConvexSession");
  return value;
}

function useConvexLogin() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("Missing ConvexSession");
  return value;
}

/** Gives every sign-in session its own Convex connection and app state. */
export function ConvexSession({ children }: { children: ReactNode }) {
  const { isLoaded, sessionId, userId } = useAuth();
  const previous = useRef<string | null | undefined>(undefined);

  // The one place that notices every way a session can end: signing out,
  // expiring, being revoked, or switching accounts.
  useEffect(() => {
    if (!isLoaded) return;
    const was = previous.current;
    previous.current = sessionId ?? null;
    if (sessionEnded(was, sessionId)) clearMemberData();
    else if (was === undefined && userId) finishClearing(userId);
  }, [isLoaded, sessionId, userId]);

  // Here, as it also has to be finished while nobody is signed in.
  useEffect(() => {
    if (!isLoaded) return;
    const end = () => void endOthers(userId ?? null);
    end();
    const states = AppState.addEventListener("change", (state) => {
      if (state === "active") end();
    });
    return () => states.remove();
  }, [isLoaded, sessionId, userId]);

  if (!isLoaded) return <Loading />;
  return (
    <OneSession key={sessionId ?? "signed out"} sessionId={sessionId}>
      {children}
    </OneSession>
  );
}

function OneSession({
  sessionId,
  children,
}: {
  sessionId: string | null | undefined;
  children: ReactNode;
}) {
  const { userId } = useAuth();
  const { session } = useSession();
  const [client, setClient] = useState<SessionClient>();
  const [problem, setProblem] = useState<AuthProblem>();
  const [attempt, setAttempt] = useState(0);

  // Clerk replaces the object as the session changes. `useAuth().getToken`
  // would switch to the next account's session, but this one never does.
  const [latest] = useState(() => holder(session));
  useEffect(() => latest.set(session), [latest, session]);

  useEffect(() => {
    const created = new SessionClient(config!.convexUrl, {
      unsavedChangesWarning: false,
    });
    // A connection has to be made and closed in the same effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setClient(created);
    return () => {
      created.end();
      // Before the next session starts, which may have its own.
      forgetAlerts();
    };
  }, []);

  // One for the whole session, so a retry replaces the attempt before it.
  const fetchToken = useMemo(
    () =>
      client &&
      createTokenFetcher({
        getToken: (skipCache) => askClerk(latest.get(), sessionId, skipCache),
        isActive: () => !client.signal.aborted,
        isPermanent: isPermanentAuthError,
        onProblem: setProblem,
      }),
    [client, latest, sessionId],
  );

  const auth = useMemo<Auth | undefined>(
    () =>
      fetchToken && {
        isLoading: false,
        isAuthenticated: !!sessionId,
        // A new function makes Convex log in again. A manual retry also has to
        // get past Clerk's cache.
        fetchAccessToken: ({ forceRefreshToken }) =>
          fetchToken(forceRefreshToken || attempt > 0),
      },
    [fetchToken, sessionId, attempt],
  );

  const photoToken = useMemo<Session["photoToken"]>(() => {
    let token: string | undefined;
    let request: Promise<string | null> | undefined;
    const peek = () =>
      token && expiry(token) > Date.now() + 10_000 ? token : undefined;
    return {
      peek,
      get: (skipCache) =>
        // A whole feed asks at once, and one answer is enough.
        (request ??= askClerk(latest.get(), sessionId, skipCache)
          .then((fresh) => {
            token = fresh ?? undefined;
            return fresh;
          })
          .finally(() => (request = undefined))),
    };
  }, [latest, sessionId]);

  const value = useMemo<Session | undefined>(
    () =>
      client && {
        userId,
        signal: client.signal,
        problem,
        retry: () => {
          setProblem(undefined);
          setAttempt((count) => count + 1);
        },
        photoToken,
      },
    [client, userId, problem, photoToken],
  );

  if (!client || !auth || !value) return <Loading />;
  return (
    <SessionContext.Provider value={value}>
      <AuthContext.Provider value={auth}>
        <ConvexProviderWithAuth client={client} useAuth={useConvexLogin}>
          {children}
        </ConvexProviderWithAuth>
      </AuthContext.Provider>
    </SessionContext.Provider>
  );
}

/** Keeps the newest value for functions that must not change with it. */
function holder<T>(value: T) {
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
    },
  };
}

async function askClerk(
  session: ReturnType<typeof useSession>["session"],
  sessionId: string | null | undefined,
  skipCache: boolean,
) {
  if (!session || session.id !== sessionId) return null;
  return await session.getToken({ template: "convex", skipCache });
}

const Loading = () => (
  <View style={{ flex: 1, backgroundColor: "white", justifyContent: "center" }}>
    <ActivityIndicator color="#4935ff" />
  </View>
);
