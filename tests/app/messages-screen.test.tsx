// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Messages from "@/app/(tabs)/messages";

const loadMore = vi.fn();
let inbox: { results: object[]; status: string };
let reachEnd: () => void;
let renderItem: (row: { item: object }) => ReactNode;

vi.mock("convex/react", () => ({
  usePaginatedQuery: () => ({ ...inbox, loadMore }),
}));
vi.mock("@/feed/time-ago", () => ({ useNow: () => 0 }));
vi.mock("@/feed/ProfileRow", () => ({ Avatar: () => null }));
vi.mock("@/share/UnsentShares", () => ({ UnsentShares: () => null }));
vi.mock("expo-router", () => ({ router: {} }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("react-native", () => {
  type Props = { children?: ReactNode; accessibilityLabel?: string };
  const Box = ({ children, accessibilityLabel }: Props) => (
    <div aria-label={accessibilityLabel}>{children}</div>
  );
  return {
    ActivityIndicator: Box,
    Pressable: Box,
    Text: Box,
    View: Box,
    // Like the real one, it reports the end once for each length.
    FlatList: (props: {
      onEndReached: () => void;
      renderItem: typeof renderItem;
    }) => {
      reachEnd = props.onEndReached;
      renderItem = props.renderItem;
      return null;
    },
    Platform: { OS: "ios" },
    StyleSheet: { create: (styles: object) => styles },
    useWindowDimensions: () => ({ width: 400, height: 800 }),
  };
});

let root: { render: (node: ReactNode) => void; unmount: () => void };
const show = (count: number, status: string) => {
  inbox = { results: Array.from({ length: count }, () => ({})), status };
  return act(async () => root.render(<Messages />));
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  loadMore.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("scrolling goes on past a page of the inbox that came back empty", async () => {
  await show(20, "CanLoadMore");
  expect(loadMore).not.toHaveBeenCalled();
  await act(async () => reachEnd());
  expect(loadMore).toHaveBeenCalledTimes(1);
  await show(20, "LoadingMore");
  // Nothing new, so the list won't report its end again.
  await show(20, "CanLoadMore");
  expect(loadMore).toHaveBeenCalledTimes(2);
  await show(20, "LoadingMore");
  await show(21, "CanLoadMore");
  expect(loadMore).toHaveBeenCalledTimes(2);
});

test("a chat whose preview is still being looked for has none, not a photo", async () => {
  await show(1, "Exhausted");
  const row = {
    person: { id: "b", username: "ben" },
    text: "",
    photo: false,
    photoCount: 0,
    outgoing: false,
    createdAt: 0,
    unread: 1,
    online: false,
  };
  const label = async (item: object) => {
    await act(async () => root.render(renderItem({ item })));
    return document.querySelector("[aria-label]")!.getAttribute("aria-label");
  };
  expect(await label(row)).toMatch(/^ben, 1 unread, [^,]*$/);
  expect(await label({ ...row, photo: true, photoCount: 1 })).toContain("📷 Photo");
  const several = { ...row, photo: true, photoCount: 3 };
  expect(await label(several)).toContain("📷 3 photos");
  expect(await label({ ...several, text: "trip" })).toContain("📷 trip");
});
