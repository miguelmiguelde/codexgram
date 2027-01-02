// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { StoryViewer } from "@/stories/StoryViewer";

/** What the server has answered so far. Undefined while it loads. */
let data: object | null | undefined;
vi.mock("convex/react", () => ({ useQuery: () => data }));
vi.mock("expo-router", () => ({ router: {} }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("@/photos/MemberPhoto", () => ({ MemberPhoto: () => null }));
vi.mock("@/stories/RoundButton", () => ({ RoundButton: () => null }));
vi.mock("@/stories/server-time", () => ({
  useServerTime: () => ({ earliest: Date.now(), isSure: true }),
}));
vi.mock("@/stories/use-clock-watch", () => ({ useClockWatch: () => {} }));
vi.mock("@/Notice", () => ({ useNotice: () => () => {} }));
vi.mock("@/chat/Outbox", () => ({ useOutbox: () => ({}) }));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({ me: { hasStories: true } }),
}));
vi.mock("@/stories/use-reply-drafts", () => ({
  DraftWatch: () => null,
  useReplyDrafts: () => ({ drafts: {}, isRecovering: false }),
}));
vi.mock("@/stories/StoryPage", () => ({
  StoryPage: ({ story }: { story: { id: string } }) => <p>{story.id}</p>,
}));
vi.mock("react-native", async () =>
  (await import("../app/react-native")).reactNative({
    alert: () => {},
    platform: { OS: "ios" },
  }),
);

let root: { render: (node: ReactNode) => void; unmount: () => void };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response()),
  );
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("stories open while they still load, as the phone runs it", async () => {
  // Otherwise this shows nothing that the other tests don't.
  expect(StoryViewer.toString()).toContain("$[");
  // New props each time, as the compiler skips what didn't change.
  const render = (people: string[]) =>
    act(async () => root.render(<StoryViewer first="ben" people={people} />));
  data = undefined;
  await render(["ben"]);
  expect(document.querySelector("p")).toBe(null);
  const createdAt = Date.now();
  data = {
    author: { id: "ben", username: "ben" },
    canReply: true,
    stories: [
      { id: "b1", seen: false, createdAt, expiresAt: createdAt + 60_000 },
    ],
  };
  await render(["ben"]);
  expect(document.querySelector("p")?.textContent).toBe("b1");
});
