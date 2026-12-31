// @vitest-environment happy-dom
import { act } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { endChoice, startChoice, type Choice } from "@/photos/picker-lock";
import { useRecoveredPhoto } from "@/photos/use-recovered-photo";

const recoverPhoto = vi.fn();
/** Which choice each recovery was for. */
let interrupted: Choice[] = [];
const navigate = vi.fn();
const app = vi.hoisted(() => ({
  currentState: "active",
  listeners: new Set<(state: string) => void>(),
}));
vi.mock("@/photos/picker", () => ({
  recoverPhoto: (userId: string, choice: Choice) => {
    interrupted.push(choice);
    return recoverPhoto(userId);
  },
}));
vi.mock("expo-router", () => ({
  router: { navigate: (...args: unknown[]) => navigate(...args) },
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return app.currentState;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => void app.listeners.delete(listener) };
    },
  },
}));

const found = {
  purpose: { kind: "chat", to: "bob", userId: "u1" },
  photos: [{ uri: "file:///c.jpg" }],
};
const onPost = () => {};
let recovered: unknown;
function Probe() {
  // eslint-disable-next-line react-hooks/globals
  recovered = useRecoveredPhoto("u1", onPost).recovered;
  return null;
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const turn = (state: string) =>
  act(async () => {
    app.currentState = state;
    for (const listener of app.listeners) listener(state);
  });

let root: { render: (node: unknown) => void; unmount: () => void };
const start = () => act(async () => root.render(<Probe />));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  recovered = undefined;
  interrupted = [];
  recoverPhoto.mockReset().mockResolvedValue(null);
  navigate.mockReset();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("an app restarted beneath the open gallery waits until it closes", async () => {
  app.currentState = "background";
  await start();
  await pass(60_000);
  // Asking now would use up the only chance, before anything was chosen.
  expect(recoverPhoto).not.toHaveBeenCalled();
  recoverPhoto.mockResolvedValue(found);
  await turn("active");
  await pass(2000);
  expect(recoverPhoto.mock.calls).toEqual([["u1"]]);
  expect(recovered).toBe(found);
  expect(navigate).toHaveBeenCalledWith({
    pathname: "/chat/[id]",
    params: { id: "bob" },
  });
});

test("an app that starts in front recovers at once", async () => {
  app.currentState = "active";
  recoverPhoto.mockResolvedValue(found);
  await start();
  expect(recovered).toBe(found);
});

test("a choice that starts during the wait isn't the one it recovers", async () => {
  app.currentState = "background";
  await start();
  await turn("active");
  const newer = startChoice();
  await pass(2000);
  expect(interrupted).toEqual([null]);
  // Nor is one that replaces the choice that was under way.
  await turn("background");
  await turn("active");
  endChoice(newer);
  const newest = startChoice();
  await pass(2000);
  expect(interrupted).toEqual([null, newer]);
  endChoice(newest);
});

test("a screen rebuilt while a photo is being chosen doesn't recover at once", async () => {
  app.currentState = "active";
  const choice = startChoice();
  await start();
  expect(recoverPhoto).not.toHaveBeenCalled();
  // The gallery covers the app, and that ends the wait.
  await turn("background");
  await pass(60_000);
  expect(recoverPhoto).not.toHaveBeenCalled();
  endChoice(choice);
});

test("one for a story leads Home, where its preview opens", async () => {
  app.currentState = "active";
  const story = { ...found, purpose: { kind: "story", userId: "u1" } };
  recoverPhoto.mockResolvedValue(story);
  await start();
  expect(recovered).toBe(story);
  expect(navigate).toHaveBeenCalledWith("/home");
});
