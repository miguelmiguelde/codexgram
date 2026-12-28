// @vitest-environment happy-dom
import { act } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useRecoveredPhoto } from "@/photos/use-recovered-photo";

const recoverPhoto = vi.fn();
const navigate = vi.fn();
const app = vi.hoisted(() => ({
  currentState: "active",
  listeners: new Set<(state: string) => void>(),
}));
vi.mock("@/photos/picker", () => ({
  recoverPhoto: (userId: string) => recoverPhoto(userId),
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
