// @vitest-environment happy-dom
import { act, useSyncExternalStore, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ChatPhoto } from "@/chat/ChatPhoto";
import { OutboxQueue } from "@/chat/outbox-queue";
import { Avatar } from "@/feed/ProfileRow";
import type { Photo } from "@/photos/picker";
import type { Id } from "../../convex/_generated/dataModel";

/** What the newest image was asked to show. */
let image: { source?: unknown; onError?: () => void } | undefined;

vi.mock("expo-image", () => ({
  Image: (props: typeof image) => {
    image = props;
    return null;
  },
}));
vi.mock("react-native", () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    FlatList: Box,
    Pressable: Box,
    Text: Box,
    View: Box,
    StyleSheet: { create: (styles: object) => styles },
  };
});
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("@/config", () => ({ config: { convexSiteUrl: "https://site" } }));
vi.mock("@/session/ConvexSession", () => {
  const session = {
    userId: "u1",
    photoToken: { peek: () => "token", get: async () => "token" },
  };
  return { useSessionState: () => session };
});

let root: { render: (node: ReactNode) => void; unmount: () => void };
const container = () => document.body.firstElementChild!;
const render = (node: ReactNode) => act(async () => root.render(node));
const failImage = () => act(async () => image!.onError!());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<div></div>";
  root = createRoot(container());
  image = undefined;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("a new picture is shown after the previous one failed", async () => {
  const avatar = (uri: string) => (
    <Avatar profile={{ username: "ana", avatar: uri }} size={40} />
  );
  await render(avatar("file:///old.jpg"));
  await failImage();
  expect(container().textContent).toBe("A");

  await render(avatar("file:///new.jpg"));
  expect(container().textContent).toBe("");
  expect(image).toMatchObject({ source: "file:///new.jpg" });

  // One that can't be shown still falls back to the initial.
  await failImage();
  expect(container().textContent).toBe("A");
});

test("a sent photo loads from the server once its file here is gone", async () => {
  const queue = new OutboxQueue({
    upload: async () => "media" as Id<"media">,
    verify: async () => null,
    deliver: async () => null,
    newId: () => "c1",
  });
  await queue.send("bob" as Id<"profiles">, "", {
    uri: "file:///gone.jpg",
  } as Photo);

  function Delivered() {
    const { sentPhotos } = useSyncExternalStore(queue.subscribe, queue.getState);
    return (
      <ChatPhoto
        photo={{
          ratio: 1,
          uri: sentPhotos.c1,
          onMissing: () => queue.forgetPhoto("c1"),
          messageId: "m1",
        }}
        width={200}
        accessibilityLabel="Photo"
        onPress={() => {}}
      />
    );
  }
  await render(<Delivered />);
  expect(image).toMatchObject({ source: "file:///gone.jpg" });
  await failImage();
  expect(image).toMatchObject({
    source: {
      uri: "https://site/chat-photos/m1/thumbnail",
      headers: { Authorization: "Bearer token" },
    },
  });
});
