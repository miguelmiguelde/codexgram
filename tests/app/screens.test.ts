import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { suggestUsername, usernameProblem } from "@/account/names";
import { startHeartbeat } from "@/chat/heartbeat";
import { dayAbove, mergeMessages, newestSeen } from "@/chat/timeline";
import { readConfig } from "@/config";
import { pagerItems } from "@/feed/pager";
import {
  cameraOpenedAt,
  newestSince,
  parsePurpose,
} from "@/photos/picker-purpose";
import { routeId } from "@/route-id";

const message = (key: string, createdAt: number) => ({ key, createdAt });
const keys = (rows: { key: string }[]) => rows.map(({ key }) => key);

describe("chat timeline", () => {
  test("a failed message keeps its place among later deliveries", () => {
    const merged = mergeMessages(
      [message("sending", 50), message("failed", 20)],
      [message("d40", 40), message("d30", 30), message("d10", 10)],
    );
    expect(keys(merged)).toEqual(["sending", "d40", "d30", "failed", "d10"]);
  });

  test("a message appears once while its delivery arrives", () => {
    const merged = mergeMessages([message("a", 99)], [message("a", 50)]);
    expect(merged).toEqual([message("a", 50)]);
  });

  test("at the same moment, one on its way comes last", () => {
    const merged = mergeMessages([message("p", 10)], [message("d", 10)]);
    expect(keys(merged)).toEqual(["p", "d"]);
  });

  test("each day gets one date, also with an old failed message", () => {
    const at = (day: number, hour: number) =>
      new Date(2026, 11, day, hour).getTime();
    const now = at(26, 12);
    const rows = mergeMessages(
      [message("failed", at(25, 9))],
      [
        message("today", at(26, 9)),
        message("late", at(25, 20)),
        message("early", at(25, 8)),
      ],
    );
    const labels = (complete: boolean) =>
      rows.map((_, index) => dayAbove(rows, index, now, complete));
    expect(keys(rows)).toEqual(["today", "late", "failed", "early"]);
    expect(labels(true)).toEqual(["Today", undefined, undefined, "Yesterday"]);
    // Older messages of that day may still be loaded.
    expect(labels(false).at(-1)).toBe(undefined);
  });
});

describe("what counts as read", () => {
  const row = (id: string | undefined, createdAt: number, outgoing = false) => ({
    id,
    createdAt,
    outgoing,
  });

  test("only received messages that were on screen", () => {
    const seen = newestSeen([
      row("mine", 30, true),
      row(undefined, 40, true),
      row("b", 20),
      row("a", 10),
    ]);
    expect(seen?.id).toBe("b");
  });

  test("scrolling back to older messages doesn't take it back", () => {
    const seen = row("b", 20);
    expect(newestSeen([row("a", 10)], seen)).toBe(seen);
    expect(newestSeen([], seen)).toBe(seen);
    expect(newestSeen([], undefined)).toBe(undefined);
  });
});

describe("swiping through a member's posts", () => {
  const posts = ["c", "b", "a"].map((id) => ({ id }));
  const ids = (selected: string, last?: number, list = posts) =>
    pagerItems(list, selected, last).map(({ id }) => id);

  test("shows only the tapped post until the list reaches it", () => {
    expect(ids("z")).toEqual(["z"]);
    expect(ids("a")).toEqual(["c", "b", "a"]);
  });

  test("a deleted post keeps its place while it's open", () => {
    expect(ids("x", 1)).toEqual(["c", "x", "b", "a"]);
    expect(ids("x", 9)).toEqual(["c", "b", "a", "x"]);
    expect(ids("x", 0, [])).toEqual(["x"]);
  });

  test("a new post moves the open one without replacing it", () => {
    const list = [{ id: "new" }, ...posts];
    expect(ids("b", 1, list).indexOf("b")).toBe(2);
  });
});

test("links without a usable ID never reach a query", () => {
  const id = "jh7bx1p1hr2w4e0k6t9n3v5y8c7a2d4f";
  expect(routeId(id)).toBe(id);
  for (const bad of [
    undefined,
    null,
    "",
    "undefined",
    "../../secret",
    [id, id],
    `${id} `,
    "x".repeat(65),
    "%F0%9F%98%80",
  ])
    expect(routeId(bad)).toBe(null);
});

describe("a photo recovered after Android closed the app", () => {
  const save = (value: object) => JSON.stringify(value);

  test("returns to where it was being chosen", () => {
    const chat = { kind: "chat", to: "bob", userId: "u1" };
    expect(parsePurpose(save(chat), "u1")).toEqual(chat);
    const avatar = { kind: "avatar", userId: "u1" };
    expect(parsePurpose(save(avatar), "u1")).toEqual(avatar);
  });

  test("comes from this camera session, and only if one was taken", () => {
    const file = (uri: string, size: number, modifiedAt: number) => ({
      uri,
      size,
      modifiedAt,
    });
    const old = file("old", 10, 100);
    const empty = file("empty", 0, 300);
    const taken = file("taken", 10, 250);
    expect(newestSince([old, empty, taken], 200)).toBe(taken);
    expect(newestSince([old, empty], 200)).toBe(undefined);
    expect(cameraOpenedAt(save({ kind: "chat", cameraAt: 200 }))).toBe(200);
    expect(cameraOpenedAt(save({ kind: "chat" }))).toBe(null);
    expect(cameraOpenedAt("{")).toBe(null);
  });

  test("isn't given to another member, or used if damaged", () => {
    expect(parsePurpose(save({ kind: "post", userId: "u1" }), "u2")).toBe(null);
    expect(parsePurpose(save({ kind: "chat", userId: "u1" }), "u1")).toBe(null);
    expect(parsePurpose(save({ kind: "other", userId: "u1" }), "u1")).toBe(null);
    expect(parsePurpose("{", "u1")).toBe(null);
    expect(parsePurpose("null", "u1")).toBe(null);
  });
});

describe("build settings", () => {
  const good = {
    clerkKey: "pk_test",
    convexUrl: "https://a-b-1.convex.cloud",
    convexSiteUrl: "https://a-b-1.convex.site/",
  };

  test("accepts matching addresses and trims the slash", () => {
    expect(readConfig(good, false).convexSiteUrl).toBe(
      "https://a-b-1.convex.site",
    );
  });

  test("names every missing setting", () => {
    expect(() => readConfig({ clerkKey: "pk" }, false)).toThrow(
      "Set EXPO_PUBLIC_CONVEX_URL and EXPO_PUBLIC_CONVEX_SITE_URL",
    );
  });

  test("rejects swapped, mismatched and malformed addresses", () => {
    const check = (values: object) => () =>
      readConfig({ ...good, ...values }, false);
    expect(check({ convexSiteUrl: good.convexUrl })).toThrow(".convex.site");
    expect(check({ convexSiteUrl: "https://other.convex.site" })).toThrow(
      "different deployments",
    );
    expect(check({ convexSiteUrl: "a-b-1.convex.site" })).toThrow("https://");
  });

  test("allows plain HTTP only in development", () => {
    const local = {
      clerkKey: "pk",
      convexUrl: "http://127.0.0.1:3210",
      convexSiteUrl: "http://127.0.0.1:3211",
    };
    expect(readConfig(local, true).convexUrl).toBe(local.convexUrl);
    expect(() => readConfig(local, false)).toThrow("https://");
  });
});

test("usernames are suggested in a form the server accepts", () => {
  expect(suggestUsername("José María")).toBe("josemaria");
  expect(suggestUsername(null)).toBe("");
  expect(usernameProblem(suggestUsername("Ann-Lee O’Hara"))).toBe("");
  expect(usernameProblem("a b")).toContain("letters");
  expect(usernameProblem("ann", false)).toContain("taken");
});

describe("online status", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function start(beat: (visit: string) => Promise<string>) {
    let visits = 0;
    const leave = vi.fn();
    const heartbeat = startHeartbeat({
      beat,
      leave,
      newVisit: () => `v${++visits}`,
      interval: 1000,
    });
    return { heartbeat, leave };
  }

  test("keeps going after a rejected heartbeat", async () => {
    const beat = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("rejected"))
      .mockResolvedValue("token");
    const { heartbeat } = start(beat);
    await vi.advanceTimersByTimeAsync(5000);
    expect(beat.mock.calls.length).toBeGreaterThanOrEqual(3);
    heartbeat.pause();
  });

  test("leaves in the background and returns as a new visit", async () => {
    const beat = vi.fn(async (visit: string) => `token-${visit}`);
    const { heartbeat, leave } = start(beat);
    await vi.advanceTimersByTimeAsync(1500);
    expect(beat.mock.calls).toEqual([["v1"], ["v1"]]);
    heartbeat.pause();
    expect(leave).toHaveBeenCalledWith("token-v1");
    await vi.advanceTimersByTimeAsync(5000);
    expect(beat).toHaveBeenCalledTimes(2);
    // Whenever that goodbye arrives, it can't end this visit.
    heartbeat.resume();
    heartbeat.resume();
    await vi.advanceTimersByTimeAsync(10);
    expect(beat.mock.calls.slice(2)).toEqual([["v2"]]);
    expect(leave).toHaveBeenCalledTimes(1);
    heartbeat.pause();
  });

  test("a heartbeat answered after leaving ends only its own visit", async () => {
    let answer!: (token: string) => void;
    const beat = vi
      .fn(async (visit: string) => `token-${visit}`)
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { heartbeat, leave } = start(beat);
    heartbeat.pause();
    heartbeat.resume();
    await vi.advanceTimersByTimeAsync(10);
    answer("token-v1");
    await vi.advanceTimersByTimeAsync(2000);
    expect(leave.mock.calls).toEqual([["token-v1"]]);
    expect(beat.mock.calls.slice(1).every(([visit]) => visit === "v2")).toBe(
      true,
    );
    heartbeat.pause();
  });
});
