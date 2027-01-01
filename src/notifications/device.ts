import { config } from "@/config";
import { randomUUID } from "expo-crypto";
import type { DevicePushToken } from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { fetchDeviceToken, notifications } from "./native";

/** The same as in convex/push.ts. */
const channelId = "messages";
const maxRetired = 20;
const recordKey = "push-device";
/** Used while the phone can't read the other, which is left as it is. */
const spareKey = "push-device-2";
const askedKey = "push-asked";
const day = 24 * 60 * 60 * 1000;
/** How long one step may take, so that it can't hold up the next ones. */
const cleanupTime = 10_000;
/** For the phone's own settings and storage, which normally answer at once. */
const settingTime = 5_000;
const registerTime = 20_000;

/** The session that this phone's notifications are for. */
export type Member = {
  userId: string;
  /** Aborted when the session ends. */
  signal: AbortSignal;
  /** Resolves to false if the secret is over. */
  register: (device: {
    token: string;
    secret: string;
    generation: number;
    retired: string[];
  }) => Promise<boolean>;
};

/** What has to survive a restart. */
type Kept = {
  /** Whose notifications the phone has or may still show, even if turned off. */
  userId?: string;
  secret?: string;
  /** How often the secret was used to register. */
  generation?: number;
  /** Secrets that the server still has to forget. */
  old: string[];
  /** The tray still has to be emptied of a previous member's. */
  tray?: boolean;
  /** Google still has to stop delivering to the phone's token. */
  google?: boolean;
  /** The package may still give Expo new tokens by itself. */
  automatic?: boolean;
  /**
   * The server may have this phone for someone whose secret is lost. Registering
   * it for the next member ends that.
   */
  unknown?: boolean;
  /** When this was saved. */
  at?: number;
};

/** What the server confirmed in this run of the app. */
let told: { userId: string; device: string; at: number } | undefined;

/**
 * Whether messages are really notified: not if the phone's settings forbid it,
 * and not until the server has the phone either. Unknown at first.
 */
export type Status = "off" | "connecting" | "on" | "failed" | undefined;
let status: Status;
const watchers = new Set<() => void>();
function setStatus(next: Status) {
  status = next;
  for (const watcher of [...watchers]) watcher();
}
export const getStatus = () => status;
export function watchStatus(watcher: () => void) {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

let current: Member | undefined;
/** Whose notifications `refresh` and the status are about. */
export function setCurrent(member: Member | undefined) {
  current = member;
  setStatus(undefined);
}

// Signing out and in again must not overtake each other.
let turns: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>) {
  const turn = turns.then(work);
  turns = turn.catch(() => {});
  return turn;
}

/**
 * For a phone that says nothing about before. It could be new, but Android also
 * returns nothing if it lost the key to what was saved.
 */
const nobody: Kept = { old: [], tray: true, google: true, unknown: true };

/**
 * Gives up after a while, and when the session ends, as its requests then never
 * finish.
 */
function within<T>(ms: number, work: Promise<T>, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Error("The session ended."));
    const timer = setTimeout(
      () => reject(Object.assign(new Error("Too slow"), { code: "timeout" })),
      ms,
    );
    if (signal?.aborted) stop();
    signal?.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    });
  });
}

const succeeds = (ms: number, work: () => Promise<unknown>) =>
  within(ms, (async () => await work())()).then(
    () => true,
    () => false,
  );

/**
 * Gives up in the same way, for steps whose effect has to be looked at if they
 * get through after all.
 */
async function unlessLate<T>(
  ms: number,
  work: Promise<T>,
  onLate: () => void,
  signal?: AbortSignal,
) {
  let isGivenUp = false;
  work.then(
    () => isGivenUp && onLate(),
    () => {},
  );
  try {
    return await within(ms, work, signal);
  } catch (error) {
    isGivenUp = true;
    throw error;
  }
}

async function read(key: string): Promise<Kept | null> {
  const text = await within(settingTime, SecureStore.getItemAsync(key));
  if (!text) return null;
  try {
    const kept = JSON.parse(text);
    return { ...kept, old: Array.isArray(kept.old) ? kept.old : [] };
  } catch {
    return nobody;
  }
}

/** Where `keep` saves. Only ever where it replaces nothing unread. */
let key = recordKey;
/**
 * The newest record, and whether the phone may have something else. Once there
 * is one this is what counts, as the phone can fail to save it, or save an older
 * one late.
 */
let latest: { kept: Kept; text: string } | undefined;
let isSaved = true;

async function save() {
  const { text } = latest!;
  const place = key;
  isSaved = false;
  await unlessLate(settingTime, SecureStore.setItemAsync(place, text), () => {
    if (place === key && text === latest!.text) isSaved = true;
    else saveAgain();
  });
  if (place === key && text === latest!.text) isSaved = true;
}

/** After something late could have replaced or removed the newest record. */
function saveAgain() {
  isSaved = false;
  void inTurn(async () => {
    if (!isSaved) await save();
  }).catch(() => {});
}

async function keep(kept: Kept) {
  latest = { kept, text: JSON.stringify({ ...kept, at: Date.now() }) };
  await save();
}

/** Both can be read again. The older one's secret is over. */
async function join(main: Kept | null, spare: Kept) {
  const isNewer = (spare.at ?? 0) >= (main?.at ?? 0);
  const [last, before] = isNewer ? [spare, main] : [main!, spare];
  const old = new Set([...last.old, ...(before?.old ?? [])]);
  if (before?.secret) old.add(before.secret);
  if (last.secret) old.delete(last.secret);
  const both: Kept = {
    ...last,
    old: [...old],
    tray: last.tray || before?.tray,
    google: last.google || before?.google,
    automatic: last.automatic || before?.automatic,
  };
  key = recordKey;
  try {
    await keep(both);
    await unlessLate(
      settingTime,
      SecureStore.deleteItemAsync(spareKey),
      // It could be in use again by then.
      saveAgain,
    );
  } catch {
    // Both are still there, for the next launch.
  }
  return both;
}

/**
 * Ends what's certain to be over while the spare record can't be read, which may
 * be the newer one. It's left as it is, and so is the secret of whoever is signed
 * in now, as that could still be the right one.
 */
async function endReadable(main: Kept, userId: string | null | undefined) {
  const { secret, generation, ...rest } = main;
  const isOver = !!secret && userId !== undefined && main.userId !== userId;
  const over = isOver ? [...main.old, secret] : main.old;
  told = newest = undefined;
  const stopping = stopAutomatic();
  const [isEmpty, isStopped, hasLeft, ...forgotten] = await Promise.all([
    emptyTray(),
    stopping,
    stopping.then(leaveGoogle),
    ...over.map(tellServer),
  ]);
  const left: Kept = {
    ...rest,
    ...(!isOver && { secret, generation }),
    old: over.filter((_, i) => !forgotten[i]),
    tray: !isEmpty,
    google: !hasLeft,
    automatic: !isStopped,
    // Still from before the spare one, which has to win once it can be read.
    at: main.at,
  };
  // If this fails, the same is done again the next time, which is harmless.
  await unlessLate(
    settingTime,
    SecureStore.setItemAsync(recordKey, JSON.stringify(left)),
    () => latest && saveAgain(),
  ).catch(() => {});
}

/**
 * What's known from before. If it can't be read, the phone could be anyone's, so
 * that's treated as another member's until it can be. `userId` is who is signed
 * in, null if nobody is, and undefined if that isn't clear.
 */
async function readKept(userId: string | null | undefined): Promise<Kept> {
  if (latest) {
    if (key === recordKey) return latest.kept;
    const main = await read(recordKey).catch(() => undefined);
    if (main === undefined) return latest.kept;
    return await join(main, { ...latest.kept, at: JSON.parse(latest.text).at });
  }
  const [main, spare] = await Promise.allSettled([
    read(recordKey),
    read(spareKey),
  ]);
  if (spare.status === "rejected" && main.status === "fulfilled") {
    await endReadable(main.value ?? { old: [] }, userId);
    throw new Error("Unreadable");
  }
  if (spare.status === "rejected") {
    told = newest = undefined;
    await Promise.all([emptyTray(), stopAutomatic().then(leaveGoogle)]);
    throw new Error("Unreadable");
  }
  if (main.status === "rejected") {
    key = spareKey;
    return spare.value ?? nobody;
  }
  if (spare.value) return await join(main.value, spare.value);
  return main.value ?? nobody;
}

/** Has to work without the session, which may have ended long ago. */
async function tellServer(secret: string) {
  const stop = new AbortController();
  const isDone = await succeeds(cleanupTime, async () => {
    const response = await fetch(`${config!.convexUrl}/api/mutation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "push:forget", args: { secret } }),
      signal: stop.signal,
    });
    if (!response.ok || (await response.json()).status !== "success")
      throw new Error("Refused");
  });
  stop.abort();
  return isDone;
}

/**
 * Counts what may have replaced this phone's token behind the back of whoever
 * registered it.
 */
let era = 0;
let isUpdating = false;
/** Registers the phone again after that. */
function renew() {
  era++;
  const isNeeded = told || isUpdating;
  told = newest = undefined;
  if (!isNeeded || !current) return;
  // Until then it isn't on, whatever it was.
  if (status === "on") setStatus("connecting");
  void refresh();
}

/**
 * After Expo was told of a token too late, maybe for a member who has left. The
 * package then also gives it the next ones by itself.
 */
function undoLateToken() {
  renew();
  void inTurn(async () => {
    const kept = await readKept(current?.userId);
    await finish({
      ...kept,
      automatic: true,
      // Nobody is here to have the token.
      google: kept.google || !current,
    });
  }).catch(() => {});
}

/**
 * The package would otherwise give Expo a new token by itself, also at the next
 * launch, and so undo what ended here.
 */
const stopAutomatic = () =>
  succeeds(settingTime, () =>
    notifications!.setAutoServerRegistrationEnabledAsync(false),
  );

/** Google then stops delivering here, even if our server can't be told. */
const leaveGoogle = () =>
  unlessLate(
    cleanupTime,
    notifications!.unregisterForNotificationsAsync(),
    // That ended the token of whoever is here now.
    renew,
  ).then(
    () => true,
    () => false,
  );

const emptyTray = () =>
  succeeds(cleanupTime, () => notifications!.dismissAllNotificationsAsync());

/** Does what's left of ending earlier registrations. Returns what still is. */
async function finish(kept: Kept): Promise<Kept> {
  const { old, tray, google, automatic } = kept;
  if (!old.length && !tray && !google && !automatic) {
    if (!isSaved) await save();
    return kept;
  }
  // That ends whatever token the phone has.
  if (google) told = newest = undefined;
  const stopping = google || automatic ? stopAutomatic() : true;
  const [isEmpty, isStopped, hasLeft, ...forgotten] = await Promise.all([
    !tray || emptyTray(),
    stopping,
    !google || Promise.resolve(stopping).then(leaveGoogle),
    ...old.map(tellServer),
  ]);
  const left: Kept = {
    ...kept,
    old: old.filter((_, i) => !forgotten[i]),
    tray: !isEmpty,
    google: !hasLeft,
    automatic: !isStopped,
  };
  await keep(left);
  return left;
}

/**
 * Ends the current registration. That it has to be is saved before anything is
 * tried, and it's tried even if that fails. Whose it was is kept until someone
 * else's turn, as the tray is theirs until then.
 */
async function retire(
  { userId, secret, old, tray, automatic, unknown }: Kept,
  isOtherMember: boolean,
) {
  const left: Kept = {
    userId: isOtherMember ? undefined : userId,
    old: secret ? [...old, secret] : old,
    tray: isOtherMember || tray,
    google: true,
    automatic,
    unknown,
  };
  await keep(left).catch(() => {});
  return await finish(left);
}

const isOthers = (kept: Kept, userId: string | null) =>
  kept.userId !== undefined && kept.userId !== userId;

/** Android shows no question without one. What the member set for it stays. */
const createChannel = () =>
  notifications!.setNotificationChannelAsync(channelId, {
    name: "Messages",
    importance: notifications!.AndroidImportance.HIGH,
    lockscreenVisibility: notifications!.AndroidNotificationVisibility.PRIVATE,
  });

/** Whether the phone's settings let messages through. */
async function look() {
  if (!(await notifications!.getPermissionsAsync()).granted) return false;
  const channel = await notifications!.getNotificationChannelAsync(channelId);
  return channel?.importance !== notifications!.AndroidImportance.NONE;
}
const isAllowed = () => within(settingTime, look());

/**
 * Shows Android's question, if it still can, and registers the phone right away
 * if that's allowed. Resolves to the answer.
 */
export async function request() {
  if (!notifications) return false;
  await within(settingTime, createChannel());
  // The only step without a limit, as it's the member who takes their time.
  await notifications.requestPermissionsAsync();
  await succeeds(settingTime, () => SecureStore.setItemAsync(askedKey, "yes"));
  const isGranted = await isAllowed();
  if (isGranted) refresh();
  return isGranted;
}

/** Asks for permission by itself once. After that it's in Settings. */
export async function requestOnce() {
  if (!notifications || (await isAllowed())) return;
  if (await within(settingTime, SecureStore.getItemAsync(askedKey))) return;
  await request();
}

/** Tries again for whoever is signed in. */
export const refresh = async () => {
  if (current) await update(current);
};

/** The newest request to register, as an older one's answer says nothing. */
let newest: object | undefined;

/** The token that Google gave last. Android also reports it as a new one. */
let fetched: string | undefined;

/**
 * Makes what the server knows about this phone match its settings. Does little
 * if nothing changed, and is tried again the next time if it fails.
 */
export const update = (member: Member, changed?: DevicePushToken) =>
  inTurn(async () => {
    const { userId, signal } = member;
    if (!notifications || signal.aborted) return;
    if (changed && changed.data === fetched) return;
    const show = (next: Status) => {
      if (!signal.aborted && current === member) setStatus(next);
    };
    const isRecent = () => !!told && Date.now() - told.at < day;
    let isOn = true;
    /** Whether a new token could be used for someone from before. */
    let isShared = false;
    isUpdating = true;
    try {
      // Without an answer there's no registering, but still all of the rest.
      const allowed = await within(
        settingTime,
        createChannel().then(look),
      ).catch(() => undefined);
      isOn = allowed !== false;
      if (!isOn) show("off");
      let kept = await readKept(userId);
      const isOther = isOthers(kept, userId);
      if (isOther || !isOn || told?.userId !== userId) told = undefined;
      if (isOther || !isOn) newest = undefined;
      if (isOn && !told) show("connecting");
      // Before there's a new token, and whether or not there will be one.
      kept =
        isOther || (kept.secret && !isOn)
          ? await retire(kept, isOther)
          : await finish(kept);
      if (!isOn || signal.aborted) return;
      if (allowed === undefined) throw new Error("No answer");
      if (isRecent() && !changed) return show("on");
      if (!told) show("connecting");

      const started = era;
      // Never the one that was reported, which could be from before leaving.
      const device = await within(registerTime, fetchDeviceToken(), signal);
      fetched = device;
      if (told && told.device !== device) told = undefined;
      if (isRecent()) return show("on");
      if (!told) show("connecting");
      if (kept.old.length || kept.unknown) {
        // Until the server has moved the phone, it has to be left again.
        kept = { ...kept, google: true };
        await keep(kept);
      }
      isShared = !!kept.google;
      const { data: token } = await unlessLate(
        registerTime,
        notifications.getExpoPushTokenAsync({
          devicePushToken: { type: "android", data: device },
          // The usual one. Naming it keeps the package from giving Expo later
          // tokens by itself, which could be after the member has left.
          baseUrl: "https://exp.host/--/api/v2/",
        }),
        undoLateToken,
        signal,
      );
      kept = { ...kept, automatic: !(await stopAutomatic()) };

      const register = async () => {
        const secret = kept.secret ?? randomUUID();
        const generation = (kept.secret ? (kept.generation ?? 0) : 0) + 1;
        const retired = kept.old.slice(0, maxRetired);
        kept = { ...kept, userId, secret, generation };
        // Before the server has it, or a sign-out couldn't take it back.
        await keep(kept);
        if (signal.aborted) throw new Error("The session ended.");
        const mine = (newest = {});
        const sent = member
          .register({ token, secret, generation, retired })
          .then((isIn) => {
            // Also if it took longer than this waits for it.
            if (isIn && newest === mine && started === era && !signal.aborted) {
              told = { userId, device, at: Date.now() };
              show("on");
            }
            return isIn;
          });
        const isIn = await within(registerTime, sent, signal);
        kept = {
          ...kept,
          old: kept.old.filter((one) => !retired.includes(one)),
          // The server moved the phone to this member, who needs the token.
          google: isIn ? false : kept.google,
          unknown: isIn ? false : kept.unknown,
        };
        if (isIn) isShared = false;
        if (!isIn)
          kept = { ...kept, secret: undefined, old: [...kept.old, secret] };
        // The server has it, so it's no failure if this can't be saved.
        await keep(kept).catch(() => {});
        return isIn;
      };
      // The server can have ended a secret that this phone still had.
      if (!(await register()) && !(await register()))
        throw new Error("Refused");
    } catch (error) {
      // Otherwise the session's end does that.
      if (isShared && !signal.aborted) {
        told = newest = undefined;
        await stopAutomatic();
        await leaveGoogle();
      }
      if (signal.aborted) return;
      if (changed) told = undefined;
      // The server still has the one from before.
      if (isOn) show(told ? "on" : "failed");
      // Not the error itself, which can contain the token.
      const code = (error as { code?: string } | null)?.code ?? "failed";
      console.warn(`Notifications aren’t set up yet (${code}).`);
    } finally {
      isUpdating = false;
    }
  });

/**
 * Ends this phone's notifications for everyone but this member, or null if
 * nobody is signed in. Called on launch, whenever a session ends or starts, and
 * when the app comes back, to finish what couldn't be done before.
 */
export const endOthers = (userId: string | null) =>
  inTurn(async () => {
    if (!notifications) return;
    const hasOther = !userId || (!!told && told.userId !== userId);
    if (hasOther) {
      told = newest = undefined;
      notifications.clearLastNotificationResponse();
    }
    const kept = await readKept(userId);
    if (isOthers(kept, userId)) await retire(kept, true);
    else await finish(userId ? kept : { ...kept, tray: true });
  }).catch(() => {});
