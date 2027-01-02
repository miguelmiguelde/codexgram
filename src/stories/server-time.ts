import { config } from "@/config";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** What's known of the server's time, which is what stories go by. */
export type ServerTime = {
  /** It's at least this late there. Never goes back. */
  earliest: number;
  /**
   * The best guess, never past `latest`. The same as `earliest` once it's sure.
   */
  best: number;
  /**
   * All the time that passed, with every sleep that was noticed. Setting this
   * phone's clock doesn't change it while the app is in front, and setting it
   * back never does. Only an answer from the server can take it back. For
   * what mustn't come back once it was over. It can be ahead of `earliest` even
   * if it's sure: the clock may agree again only because it was set back by as
   * much as the phone had slept. What ends in between is then in doubt.
   */
  latest: number;
  /** False until the server was asked, whenever this phone can't tell. */
  isSure: boolean;
  /** Not sure, or something is in doubt, and the server can't be asked soon. */
  isLost: boolean;
  /** How long it stands still first, as it was ahead before. */
  held: number;
};

/**
 * The last moment the server's time was known. From there on `performance.now()`
 * counts, as nobody can set that. But it stands still while the phone sleeps,
 * so after being away it's only right if the phone's clock agrees. If that
 * doesn't, the phone slept or its clock was set, and there's no telling which.
 */
let anchor:
  | {
      server: number;
      /** It was certainly this late, however slow the answer was. */
      low: number;
      steady: number;
      wall: number;
    }
  | undefined;
/**
 * What the time already was before `anchor`. A better answer can show that it
 * was ahead. Then it waits here, as a story that ended mustn't come back.
 */
let peak = -Infinity;
/** How far `latest` is ahead of what `performance.now()` says by itself. */
let leap = -Infinity;
/**
 * How far the phone's clock was ahead of `performance.now()` when last looked at
 * while away. Whenever that grows the phone slept, and `leap` grows along. What
 * was set back before or after that doesn't shorten it, so nothing's subtracted.
 */
let awayLead: number | undefined;
/** The app wasn't in front all the time since `anchor`. */
let wasAway = false;
let isLost = false;
/** Whether `followServerTime` is on, so that every sleep is noticed. */
let isFollowed = false;

/** By how much the two may differ and still agree. */
const tolerance = 1000;
/** Less than this is no sleep, but how exactly the two can be read. */
const noise = 20;
/** After this the server's answer is no longer about to come. */
const patience = 4000;
/** An answer that took longer says too little. */
const longest = 10_000;
/** With more doubt than this, the phone's clock can't settle it. */
const doubt = 1500;
/** How much faster than the server's this phone's count can be. */
const drift = 0.0002;
const firstRetry = 2000;
const lastRetry = 30_000;

const listeners = new Set<() => void>();
function tell() {
  for (const listener of listeners) listener();
}

/** Adds how long the phone slept since this was last called, if it's away. */
function countSleep() {
  if (awayLead === undefined) return;
  const now = Date.now() - performance.now();
  const slept = now - awayLead;
  // Small ones are left to add up, rather than lost.
  if (Math.abs(slept) < noise) return;
  awayLead = now;
  if (slept > 0) leap = Math.max(0, leap) + slept;
}

export function readServerTime(): ServerTime {
  countSleep();
  const wall = Date.now();
  if (!anchor) {
    const steady = performance.now();
    // There's only this phone's clock to start from.
    if (leap === -Infinity || !isFollowed) leap = Math.max(leap, wall - steady);
    const latest = steady + leap;
    return {
      earliest: -Infinity,
      best: Math.min(wall, latest),
      latest,
      isSure: false,
      isLost,
      held: 0,
    };
  }
  const steady = anchor.server + performance.now() - anchor.steady;
  const byWall = anchor.server + wall - anchor.wall;
  const earliest = Math.max(peak, steady);
  const held = earliest - steady;
  const isSure = !wasAway || Math.abs(byWall - steady) <= tolerance;
  const latest = Math.max(earliest, steady + leap);
  if (isSure)
    return {
      earliest,
      best: earliest,
      latest,
      isSure,
      isLost: isLost && latest > earliest,
      held,
    };
  const best = Math.min(latest, Math.max(earliest, byWall));
  return { earliest, best, latest, isSure, isLost, held };
}

/** Nothing is left that only the server can tell, or too little to matter. */
const isSettled = ({ isSure, latest, earliest }: ServerTime) =>
  isSure && latest - earliest <= tolerance;

/** Starts to count anew from here, without any more or less doubt. */
function moveAnchor() {
  if (!anchor) return;
  const steady = performance.now();
  const passed = steady - anchor.steady;
  anchor = {
    server: anchor.server + passed,
    low: anchor.low + passed * (1 - drift),
    steady,
    wall: Date.now(),
  };
}

let request = 0;
let retryIn = firstRetry;
let timers: ReturnType<typeof setTimeout>[] = [];
/** The server is being asked right now. */
let inFlight: { since: number; giveUp: () => void } | undefined;

/** Whatever was asked before no longer counts. */
function cancel() {
  request++;
  inFlight = undefined;
  timers.forEach(clearTimeout);
  timers = [];
}

/** Starts the timers of what's being asked, for what's left of them. */
function startTimers({ since, giveUp }: NonNullable<typeof inFlight>) {
  const passed = performance.now() - since;
  timers.forEach(clearTimeout);
  timers = [
    setTimeout(lose, Math.max(0, patience - passed)),
    setTimeout(giveUp, Math.max(0, longest - passed)),
  ];
}

function lose() {
  if (isLost || isSettled(readServerTime())) return;
  isLost = true;
  tell();
}

/**
 * Any answer has the server's time in it, even one that says there's nothing.
 * There's only one request at a time, whoever asks: a second one could stall
 * after the first was answered. Setting the clock doesn't spoil the answer, as
 * what it took is counted by `performance.now()`, and being away cancels it.
 */
async function ask() {
  if (inFlight) return startTimers(inFlight);
  cancel();
  const mine = request;
  const steady = performance.now();
  const wall = Date.now();
  const tooLong = new Promise<null>((resolve) => {
    inFlight = { since: steady, giveUp: () => resolve(null) };
    startTimers(inFlight);
  });
  const response = await Promise.race([
    fetch(config!.convexSiteUrl, { method: "HEAD", cache: "no-store" }).catch(
      () => null,
    ),
    tooLong,
  ]);
  // The app was away since, and there's no telling for how long.
  if (mine !== request) return;
  cancel();
  const steadyNow = performance.now();
  const wallNow = Date.now();
  const took = steadyNow - steady;
  const before = readServerTime();
  const floor = anchor
    ? anchor.low + (steadyNow - anchor.steady) * (1 - drift)
    : -Infinity;
  // Written at any moment on the way, and without the milliseconds.
  let low = Date.parse(response?.headers.get("Date") ?? "");
  let high = low + 1000 + took;
  const isOld =
    // Something in between had kept it.
    Number(response?.headers.get("Age") ?? 0) > 0 || high < floor - tolerance;
  if (Number.isNaN(low) || took > longest || isOld) {
    lose();
    if (!isSettled(before)) {
      timers.push(setTimeout(ask, retryIn));
      retryIn = Math.min(lastRetry, retryIn * 2);
    }
    return;
  }
  low = Math.min(high, Math.max(low, floor));

  let server: number;
  let isVague = false;
  if (isSettled(before)) {
    // Already known. A slow answer is no reason to doubt that, unless it can't
    // be so.
    server = Math.min(high, Math.max(low, before.earliest - before.held));
  } else {
    const wasSet = Math.abs(wallNow - wall - took) > tolerance;
    // This phone's clock is more precise, if it's right.
    const isRight = !wasSet && wallNow >= low && wallNow <= high;
    // At worst a story goes a little early, rather than being shown too long.
    isVague = high - low > doubt;
    server = isVague ? high : isRight ? wallNow : (low + high) / 2;
  }
  // As long as the answer allows for all the time that was counted, it's no
  // reason to go back behind that.
  const counted = anchor
    ? before.earliest - before.held + Math.max(0, leap)
    : before.latest;
  if (counted >= low && counted <= high) server = Math.max(server, counted);
  peak = before.earliest;
  leap = -Infinity;
  anchor = { server, low, steady: steadyNow, wall: wallNow };
  wasAway = false;
  isLost = false;
  retryIn = firstRetry;
  tell();
  // A quicker answer can tell more.
  if (isVague) ask();
}

function leave() {
  cancel();
  // Also counts up to now, if it was away already.
  readServerTime();
  awayLead ??= Date.now() - performance.now();
  // From an earlier time away, which still has to be settled.
  if (wasAway) return;
  // Only what happens to the clocks from here on is in doubt.
  moveAnchor();
  wasAway = true;
}

function comeBack() {
  if (readServerTime().isSure) wasAway = false;
  // In front it doesn't sleep. If the clocks differ there, someone set one.
  awayLead = undefined;
  isLost = false;
  retryIn = firstRetry;
  tell();
  ask();
}

/** How long it takes until it's this late, for a timer. */
function untilServerTime(end: number) {
  const { best, held } = readServerTime();
  return Math.max(0, Math.ceil(end - best + held));
}

/** Keeps track of the server's time for as long as stories can be shown. */
export function followServerTime() {
  isFollowed = true;
  // Something may have asked for the time since the last session.
  leap = -Infinity;
  readServerTime();
  if (AppState.currentState === "background") leave();
  else ask();
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") comeBack();
    else leave();
  });
  return () => {
    subscription.remove();
    cancel();
    isFollowed = false;
    anchor = undefined;
    peak = -Infinity;
    leap = -Infinity;
    awayLead = undefined;
    wasAway = false;
    isLost = false;
    retryIn = firstRetry;
  };
}

/**
 * iOS runs timers by the phone's clock, so when that's set back they all come
 * late, by as much. Calling this has them started again.
 */
export function renewServerTime() {
  tell();
  watchClock();
}

/** How far the clock was ahead of what nobody can set, when last looked at. */
let lead: number | undefined;

/** Renews the server's time if the clock was set since this was last called. */
export function watchClock() {
  const now = Date.now() - performance.now();
  if (lead !== undefined && Math.abs(now - lead) <= 500) return;
  const isFirst = lead === undefined;
  lead = now;
  if (isFirst) return;
  tell();
  // The timers of a request, or of the next try, are late too.
  if (timers.length) ask();
}

/** Calls back when timers may have to be started again. */
export function onServerTimeRenewed(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * The server's time, right whenever it matters: it's renewed at each of `ends`,
 * when the app comes back, and when the server has answered. So what has ended
 * goes on time, even if the server is late to say so.
 */
export function useServerTime(
  ends: readonly number[],
  /** Renewed at least this often. A timer can't take more than 24 days. */
  every = 3_600_000,
): ServerTime {
  // A new object each time, so that the next end is always looked for again.
  const [time, setTime] = useState(readServerTime);
  const wait = Math.min(
    every,
    ...ends
      .flatMap((end) => [
        end - time.best,
        end - time.earliest,
        end - time.latest,
      ])
      .filter((left) => left > 0),
  );
  const next = time.best + wait;
  useEffect(() => {
    // `time` may be from long ago, and then it's over already.
    const timer = setTimeout(
      () => setTime(readServerTime()),
      Math.min(every, untilServerTime(next)),
    );
    return () => clearTimeout(timer);
  }, [next, every, time]);
  useEffect(() => onServerTimeRenewed(() => setTime(readServerTime())), []);
  return time;
}

const none: readonly number[] = [];

/** The server's time for labels like "5m ago". */
export const useServerNow = () => useServerTime(none, 30_000).best;
