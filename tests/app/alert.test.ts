import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Alert, forgetAlerts } from "@/alert";

/** Android's one dialog, which a new one would replace. */
const native = vi.fn();
const platform = vi.hoisted(() => ({ OS: "android" }));
const app = vi.hoisted(() => ({
  currentState: "active",
  listeners: new Set<(state: string) => void>(),
}));
vi.mock("react-native", () => ({
  Alert: { alert: (...args: unknown[]) => native(...args) },
  AppState: {
    get currentState() {
      return app.currentState;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => void app.listeners.delete(listener) };
    },
  },
  Platform: platform,
}));

type Button = { text: string; onPress: () => void };
const titles = () => native.mock.calls.map(([title]) => title);
const press = (text: string) =>
  (native.mock.lastCall![2] as Button[]).find((one) => one.text === text)!.onPress();
const dismiss = () => native.mock.lastCall![3].onDismiss();
const moveTo = (state: string) => {
  app.currentState = state;
  for (const listener of [...app.listeners]) listener(state);
};

beforeEach(() => {
  native.mockReset();
  app.currentState = "active";
  platform.OS = "android";
  forgetAlerts();
});

test("Android shows them one after the other", () => {
  const retry = vi.fn();
  Alert.alert("a", "Failed", [{ text: "Not now" }, { text: "Try again", onPress: retry }]);
  Alert.alert("b");
  Alert.alert("c");
  expect(titles()).toEqual(["a"]);
  press("Try again");
  expect(retry).toHaveBeenCalledTimes(1);
  expect(titles()).toEqual(["a", "b"]);
  press("OK");
  press("OK");
  expect(titles()).toEqual(["a", "b", "c"]);
  Alert.alert("d");
  expect(titles().at(-1)).toBe("d");
});

test("one that a button opens waits behind those already there", () => {
  Alert.alert("a", "", [{ text: "Next", onPress: () => Alert.alert("a2") }]);
  Alert.alert("b");
  press("Next");
  expect(titles()).toEqual(["a", "b"]);
  press("OK");
  expect(titles()).toEqual(["a", "b", "a2"]);
});

test("Back closes one that allows it, and shows the next", () => {
  const onDismiss = vi.fn();
  Alert.alert("a", "", [{ text: "Cancel" }], { cancelable: true, onDismiss });
  Alert.alert("b");
  dismiss();
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(titles()).toEqual(["a", "b"]);
});

test("one that has to be answered comes back if Android closed its screen", () => {
  Alert.alert("a");
  moveTo("background");
  dismiss();
  expect(titles()).toEqual(["a"]);
  moveTo("active");
  expect(titles()).toEqual(["a", "a"]);
});

test("in the background they wait for the app to be back", () => {
  app.currentState = "background";
  Alert.alert("a");
  Alert.alert("b");
  expect(native).not.toHaveBeenCalled();
  moveTo("active");
  expect(titles()).toEqual(["a"]);
  press("OK");
  press("OK");
  expect(titles()).toEqual(["a", "b"]);
  expect(app.listeners.size).toBe(0);
});

/** The buttons and Back of a dialog, which can still be there later. */
const answers = () => {
  const [, , buttons, options] = native.mock.lastCall!;
  return { buttons: buttons as Button[], dismiss: options.onDismiss as () => void };
};

test("the next member doesn't get those of the one before", () => {
  Alert.alert("a");
  Alert.alert("b");
  const { buttons } = answers();
  forgetAlerts();
  Alert.alert("theirs");
  buttons[0].onPress();
  Alert.alert("theirs too");
  expect(titles()).toEqual(["a", "theirs"]);
  press("OK");
  expect(titles()).toEqual(["a", "theirs", "theirs too"]);
});

test("one that's still open once its session ends does nothing any more", () => {
  const onDismiss = vi.fn();
  const remove = vi.fn(() => Alert.alert("Delete for everyone?"));
  Alert.alert("Delete?", "", [{ text: "Cancel" }, { text: "Delete", onPress: remove }], {
    cancelable: true,
    onDismiss,
  });
  const { buttons, dismiss } = answers();
  forgetAlerts();
  buttons[1].onPress();
  dismiss();
  expect(remove).not.toHaveBeenCalled();
  expect(onDismiss).not.toHaveBeenCalled();
  expect(titles()).toEqual(["Delete?"]);
  expect(app.listeners.size).toBe(0);
});

describe("one that's open as the app leaves the screen", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // A phone that's busy can take long to tell that the app has left.
  test.each([0, 1500, 60_000])(
    "may be lost, so it's shown again, and nothing gets stuck (after %i ms)",
    (delay) => {
      Alert.alert("a");
      Alert.alert("b");
      vi.advanceTimersByTime(delay);
      moveTo("background");
      expect(titles()).toEqual(["a"]);
      moveTo("active");
      expect(titles()).toEqual(["a", "a"]);
      press("OK");
      expect(titles()).toEqual(["a", "a", "b"]);
      press("OK");
      expect(app.listeners.size).toBe(0);
    },
  );

  test("only counts once if it was there after all", () => {
    const [onPress, onDismiss] = [vi.fn(), vi.fn()];
    Alert.alert("a", "", [{ text: "OK", onPress }], { cancelable: true, onDismiss });
    const first = answers();
    vi.advanceTimersByTime(1500);
    moveTo("background");
    moveTo("active");
    // Replaced by the second.
    first.dismiss();
    first.buttons[0].onPress();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onPress).not.toHaveBeenCalled();
    press("OK");
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(titles()).toEqual(["a", "a"]);
  });

  test("isn't shown again once it's answered", () => {
    Alert.alert("a");
    press("OK");
    moveTo("background");
    moveTo("active");
    expect(titles()).toEqual(["a"]);
  });
});

test("iOS has room for all of them, unchanged", () => {
  platform.OS = "ios";
  Alert.alert("a");
  Alert.alert("b", "text");
  expect(native.mock.calls).toEqual([["a"], ["b", "text"]]);
});
