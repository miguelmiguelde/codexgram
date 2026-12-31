// @vitest-environment happy-dom
import { act } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import {
  afterEach,
  beforeEach,
  expect,
  test,
  vi,
  type MockInstance,
} from "vitest";
import { StoryProgress } from "@/stories/StoryProgress";
import { useClockWatch } from "@/stories/use-clock-watch";

/** An animation that ran to its end. */
let finish: ((isFinished: boolean) => void) | undefined;
const value = vi.hoisted(() => ({ get: () => 0, set: () => {} }));
vi.mock("react-native", async () =>
  (await import("./react-native")).reactNative({ alert: () => {}, os: "ios" }),
);
vi.mock("expo-router", () => ({ useIsFocused: () => true }));
vi.mock("react-native-worklets", () => ({
  scheduleOnRN: (run: () => void) => run(),
}));
vi.mock("react-native-reanimated", async () => ({
  default: { View: (await import("react-native")).View },
  Easing: {},
  ReduceMotion: {},
  cancelAnimation: () => finish?.(false),
  useAnimatedStyle: () => ({}),
  useSharedValue: () => value,
  withTiming: (_: number, __: object, done?: typeof finish) => {
    if (done) finish = done;
  },
}));
vi.mock("@/config", () => ({ config: { convexSiteUrl: "https://test" } }));

const onEnd = vi.fn();
function Viewer() {
  useClockWatch();
  return <StoryProgress index={0} count={1} isRunning onEnd={onEnd} />;
}
let start: MockInstance<typeof setTimeout>;
let root: { render: (node: object) => void; unmount: () => void };
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  start = vi.spyOn(globalThis, "setTimeout");
  onEnd.mockClear();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  await act(async () => root.render(<Viewer />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

test("an iPhone's clock set back doesn't hold up the story", async () => {
  await pass(2000);
  // iOS leaves the timers from before waiting for an hour more.
  for (const { value } of start.mock.results) clearTimeout(value);
  vi.setSystemTime(Date.now() - 3_600_000);
  await act(async () => finish!(true));
  await pass(2999);
  expect(onEnd).not.toHaveBeenCalled();
  await pass(1);
  expect(onEnd).toHaveBeenCalledTimes(1);
});

test("a clock that isn't set leaves the timer alone", async () => {
  await pass(2000);
  start.mockClear();
  await act(async () => finish!(true));
  expect(start).not.toHaveBeenCalled();
  await pass(3000);
  expect(onEnd).toHaveBeenCalledTimes(1);
});
