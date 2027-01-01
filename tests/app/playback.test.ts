import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { claimPlayback, levels } from "@/video/playback";

let log: string[];
let ends: (() => void)[];
beforeEach(() => {
  log = [];
  ends = [];
});
afterEach(() => ends.forEach((end) => end()));

function claim(name: string, level: number = levels.screen) {
  const end = claimPlayback(level, {
    start: () => void log.push(`${name} starts`),
    stop: () => void log.push(`${name} stops`),
  });
  ends.push(end);
  return end;
}

test("a new one stops the last before it starts", () => {
  claim("a");
  claim("b");
  expect(log).toEqual(["a starts", "a stops", "b starts"]);
});

test("the one before it goes on once the last is gone", () => {
  claim("a");
  const end = claim("b");
  log = [];
  end();
  end();
  expect(log).toEqual(["b stops", "a starts"]);
});

test("one that isn't playing can go without a sound", () => {
  const end = claim("a");
  claim("b");
  log = [];
  end();
  expect(log).toEqual([]);
});

test("a cover keeps the screens silent, but not what's on it", () => {
  const end = claim("preview", levels.preview);
  const uncover = claimPlayback(levels.cover);
  claim("screen");
  expect(log).toEqual(["preview starts"]);
  end();
  expect(log).toEqual(["preview starts", "preview stops"]);
  uncover();
  expect(log.at(-1)).toBe("screen starts");
});

test("the gallery silences everything", () => {
  claim("preview", levels.preview);
  const close = claimPlayback(levels.picker);
  expect(log.at(-1)).toBe("preview stops");
  close();
  expect(log.at(-1)).toBe("preview starts");
});

test("one that gives up while it's stopped leaves the turn to the right one", () => {
  const started = vi.fn();
  const end = claimPlayback(levels.screen, { stop: () => end() });
  ends.push(claimPlayback(levels.screen, { start: started }));
  expect(started).toHaveBeenCalledTimes(1);
});
