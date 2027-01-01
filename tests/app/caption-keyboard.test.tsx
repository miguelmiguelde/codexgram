// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as React from "react";
import { act, useLayoutEffect, useRef, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FeedSheet } from "@/feed/FeedSheet";
import type { Photo } from "@/photos/picker";

type Style = Record<string, unknown>;
type Listener = (event: object) => void;

/** The phone: its window, and what React Native says about the keyboard. */
const phone = vi.hoisted(() => ({
  platform: { OS: "android" },
  window: 0,
  /** What the first layout of a modal gives, if that's not the window. */
  first: undefined as number | undefined,
  relayout: new Set<() => void>(),
  listeners: new Map<string, Listener>(),
  /** Every height and bottom space the sheet's area has had. */
  layouts: [] as { height: number; space: number }[],
}));

const flat = (style: unknown): Style =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flat))
    : ((style || {}) as Style);

/** Lays out the area the sheet is in, which fills the window, like Yoga. */
function Area({
  style,
  onLayout,
  children,
}: {
  style?: unknown;
  onLayout?: (event: object) => void;
  children?: ReactNode;
}) {
  const last = useRef<number>(undefined);
  const { height: fixed, paddingBottom = 0 } = flat(style);
  useLayoutEffect(() => {
    if (!onLayout) return;
    const measure = () => {
      const height =
        (fixed as number | undefined) ??
        (last.current === undefined ? phone.first : undefined) ??
        phone.window;
      const space = paddingBottom as number;
      const before = phone.layouts.at(-1);
      if (before?.height !== height || before.space !== space)
        phone.layouts.push({ height, space });
      if (height === last.current) return;
      last.current = height;
      const layout = { x: 0, y: 0, width: 400, height };
      onLayout({ persist: () => {}, nativeEvent: { layout } });
    };
    // Layouts reach JavaScript later, one after the other.
    const timer = setTimeout(measure, 1);
    phone.relayout.add(measure);
    return () => {
      clearTimeout(timer);
      phone.relayout.delete(measure);
    };
  });
  return <div>{children}</div>;
}

/** React Native's own one, because how it measures is what went wrong. */
vi.mock("react-native", async () => {
  const load = createRequire(import.meta.url);
  const file = load.resolve(
    "react-native/Libraries/Components/Keyboard/KeyboardAvoidingView.js",
  );
  const { code } = load("@babel/core").transformSync(
    readFileSync(file, "utf8"),
    {
      filename: file,
      babelrc: false,
      configFile: false,
      presets: [load.resolve("@react-native/babel-preset")],
    },
  );
  const { reactNative } = await import("./react-native");
  const stubs = reactNative({ alert: () => {}, platform: phone.platform });
  const parts: Record<string, unknown> = {
    react: React,
    Platform: phone.platform,
    StyleSheet: { compose: (a: unknown, b: unknown) => [a, b] },
    View: Area,
    LayoutAnimation: { configureNext: () => {}, Types: {} },
    AccessibilityInfo: { prefersCrossFadeTransitions: async () => false },
    Keyboard: {
      isVisible: () => false,
      addListener: (name: string, listener: Listener) => {
        phone.listeners.set(name, listener);
        return { remove: () => phone.listeners.delete(name) };
      },
    },
  };
  const module = { exports: {} as { default?: unknown } };
  new Function("require", "module", "exports", code)(
    (name: string) => {
      if (name === "react/jsx-runtime" || name === "react/jsx-dev-runtime" || name.startsWith("@babel/"))
        return load(name);
      const part = parts[name.split("/").at(-1)!];
      if (!part) throw new Error(`No stand-in for ${name}`);
      return name === "react" ? part : { __esModule: true, default: part };
    },
    module,
    module.exports,
  );
  return {
    ...stubs,
    StyleSheet: { ...stubs.StyleSheet, absoluteFill: {} },
    Modal: ({ children }: { children?: ReactNode }) => <>{children}</>,
    KeyboardAvoidingView: module.exports.default,
    TextInput: ({
      value,
      onChangeText,
    }: {
      value: string;
      onChangeText: (text: string) => void;
    }) => (
      <input value={value} onChange={(event) => onChangeText(event.target.value)} />
    ),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, left: 0, right: 0, bottom: 24 }),
}));
vi.mock("@/video/LocalMedia", () => ({
  LocalVideo: () => null,
  useCover: () => {},
}));
vi.mock("expo-image", () => ({ Image: () => null }));

let root: { render: (node: ReactNode) => void; unmount: () => void };
const submit = vi.fn();
/** In steps, because React only renders between them. */
async function wait(time: number) {
  for (let passed = 0; passed < time; passed += 5)
    await act(async () => void (await vi.advanceTimersByTimeAsync(5)));
}

/** Where the keyboard begins, or null once it's gone. */
async function keyboard(screenY: number | null) {
  const name = screenY === null ? "Hide" : "Show";
  const when = phone.platform.OS === "ios" ? "Will" : "Did";
  await act(async () =>
    phone.listeners.get(`keyboard${when}${name}`)!({
      duration: 0,
      easing: "keyboard",
      endCoordinates: { screenX: 0, screenY, width: 400, height: 0 },
    }),
  );
}
async function resize(height: number) {
  phone.window = height;
  await act(async () => phone.relayout.forEach((measure) => measure()));
}
/** Where the sheet's lower edge ends up. Fails if it doesn't come to rest. */
async function restingEdge() {
  await wait(100);
  const settled = phone.layouts.length;
  await wait(200);
  expect(phone.layouts.length).toBe(settled);
  const { height, space } = phone.layouts.at(-1)!;
  return height - space;
}
async function open(window: number, first?: number) {
  Object.assign(phone, { window, first });
  await act(async () =>
    root.render(
      <FeedSheet
        sheet={{ type: "create", photo: { uri: "file:///a.jpg" } as Photo }}
        onClose={() => {}}
        onSubmit={submit}
      />,
    ),
  );
  await wait(50);
}
async function type(text: string) {
  const input = document.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(input),
      "value",
    )!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  phone.platform.OS = "android";
  phone.layouts = [];
  submit.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Points, as measured on the emulator. Android's first layout of a modal can
// be without the system bars, so 48 less.
const displays = [
  ["a phone", 914, 578],
  ["a Fold's cover display", 960, 624],
  ["a Fold's inner display", 832, 512],
  ["a Fold's inner display on its side", 750, 421],
] as const;

test.each(displays)(
  "on %s, the sheet comes to rest above any keyboard",
  async (_, window, top) => {
    for (const first of [window, window - 48]) {
      await open(window, first);
      await keyboard(top);
      expect(await restingEdge()).toBe(top);
      // Only the bar shown above a hardware keyboard: none is on the screen.
      await keyboard(window - 24);
      expect(await restingEdge()).toBe(window - 24);
      await keyboard(null);
      expect(await restingEdge()).toBe(window);
      await act(async () => root.render(null));
    }
  },
);

test("opening the keyboard moves the sheet once, not back and forth", async () => {
  await open(914, 866);
  phone.layouts = [];
  await keyboard(578);
  await restingEdge();
  const edges = phone.layouts.map(({ height, space }) => height - space);
  expect([...new Set(edges)]).toEqual([578]);
});

test("a caption can be typed while a Fold is opened and closed", async () => {
  await open(960, 912);
  await keyboard(624);
  await type("Cover");
  await resize(832);
  await keyboard(512);
  expect(await restingEdge()).toBe(512);
  await type("Cover and inner ");
  await resize(960);
  await keyboard(624);
  expect(await restingEdge()).toBe(624);
  await act(async () =>
    document
      .querySelector<HTMLElement>('[data-testid="share-post"]')!
      .click(),
  );
  expect(submit.mock.calls).toEqual([["Cover and inner"]]);
});

test("on iOS, the sheet comes to rest above the keyboard as before", async () => {
  phone.platform.OS = "ios";
  await open(874);
  await keyboard(538);
  expect(await restingEdge()).toBe(538);
  await keyboard(null);
  expect(await restingEdge()).toBe(874);
});
