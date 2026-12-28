// @vitest-environment happy-dom
import { act, useEffect, useSyncExternalStore, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ChatPhoto } from "@/chat/ChatPhoto";
import { OutboxQueue } from "@/chat/outbox-queue";
import ChatPhotoViewer from "@/app/chat-photo";
import { Avatar } from "@/feed/ProfileRow";
import type { Photo } from "@/photos/picker";
import { useLoadOnDemand } from "@/use-load-until";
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
/** What the full-screen viewer was asked to show. */
let viewed: { source: unknown; onError?: () => void } | null | undefined;
vi.mock("@/feed/PhotoViewer", () => ({
  PhotoViewer: ({ photo }: { photo: typeof viewed }) => {
    viewed = photo;
    return null;
  },
}));
let queue: OutboxQueue;
vi.mock("@/chat/Outbox", () => ({
  useOutbox: () => ({
    // eslint-disable-next-line react-hooks/rules-of-hooks
    ...useSyncExternalStore(queue.subscribe, queue.getState),
    forgetPhoto: queue.forgetPhoto,
    hold: queue.hold,
  }),
}));
/** What the server says about the message of an open photo. */
let hasPhoto: boolean | undefined;
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: (_: unknown, args: unknown) =>
    args === "skip" ? undefined : hasPhoto,
}));
let params: Record<string, string> = {};
vi.mock("expo-router", () => ({ useLocalSearchParams: () => params }));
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
  hasPhoto = true;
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

const messageId = "m1m1m1m1m1m1m1m1m1" as Id<"messages">;
const outbox = (deliver: () => Promise<Id<"messages">>) => {
  let sent = 0;
  return new OutboxQueue({
    upload: async () => "media" as Id<"media">,
    verify: async () => null,
    deliver,
    abandon: async () => null,
    newId: () => `c${++sent}`,
  });
};

test("a sent photo loads from the server once its file here is gone", async () => {
  queue = outbox(async () => messageId);
  await queue.send("bob" as Id<"profiles">, "", [{
    uri: "file:///gone.jpg",
  } as Photo]);

  function Delivered() {
    const { sentPhotos } = useSyncExternalStore(queue.subscribe, queue.getState);
    return (
      <ChatPhoto
        photo={{
          ratio: 1,
          uri: sentPhotos.c1?.[0],
          onMissing: () => queue.forgetPhoto("c1"),
          messageId,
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
      uri: "https://site/chat-photos/m1m1m1m1m1m1m1m1m1/thumbnail",
      headers: { Authorization: "Bearer token" },
    },
  });
});

describe("a photo opened full screen while it's being sent", () => {
  const fromServer = {
    uri: `https://site/chat-photos/${messageId}/full`,
    headers: { Authorization: "Bearer token" },
  };
  let settle: { deliver: () => void; fail: () => void };
  let sent: Promise<void>;
  beforeEach(async () => {
    let deliveries = 0;
    queue = outbox(() =>
      // Only the photo that's open has to wait.
      deliveries++
        ? Promise.resolve(messageId)
        : new Promise((resolve, reject) => {
            settle = {
              deliver: () => resolve(messageId),
              fail: () => reject(new Error("offline")),
            };
          }),
    );
    params = { client: "c1" };
    sent = queue.send("bob" as Id<"profiles">, "", [{
      uri: "file:///a.jpg",
    } as Photo]);
    await vi.waitFor(() => expect(settle).toBeDefined());
    await render(<ChatPhotoViewer />);
    expect(viewed).toMatchObject({ source: "file:///a.jpg" });
  });
  const loseFile = () => act(async () => viewed!.onError!());
  const finish = (how: "deliver" | "fail") =>
    act(async () => {
      settle[how]();
      await sent;
    });

  test("keeps the same file once it's delivered", async () => {
    await finish("deliver");
    expect(viewed).toMatchObject({ source: "file:///a.jpg" });
  });

  test("loads from the server if the file goes after delivery", async () => {
    await finish("deliver");
    await loseFile();
    expect(viewed).toMatchObject({ source: fromServer });
  });

  test("waits for delivery if the file goes before it", async () => {
    await loseFile();
    // Loading, not unavailable.
    expect(viewed).toBe(undefined);
    await finish("deliver");
    expect(viewed).toMatchObject({ source: fromServer });
  });

  test("stays open while many more are sent, and is forgotten once closed", async () => {
    const sendMore = async () => {
      for (let i = 0; i < 105; i++)
        await queue.send("carol" as Id<"profiles">, "", [{
          uri: `file:///more${i}.jpg`,
        } as Photo]);
    };
    await finish("deliver");
    await act(sendMore);
    expect(viewed).toMatchObject({ source: "file:///a.jpg" });
    // Its message is still known too.
    await loseFile();
    expect(viewed).toMatchObject({ source: fromServer });
    await act(sendMore);
    expect(viewed).toMatchObject({ source: fromServer });

    await render(null);
    await act(sendMore);
    expect(queue.getState().delivered.c1).toBe(undefined);
    expect(Object.keys(queue.getState().delivered)).toHaveLength(100);
  });

  test("is unavailable once its message is deleted, whatever this phone still has", async () => {
    await finish("deliver");
    hasPhoto = false;
    await render(<ChatPhotoViewer key="again" />);
    expect(viewed).toBe(null);
    await act(async () => queue.forgetPhoto("c1"));
    expect(viewed).toBe(null);
  });

  test("is the one that was tapped, of several", async () => {
    await finish("deliver");
    const uris = ["file:///1.jpg", "file:///2.jpg", "file:///3.jpg"];
    await act(() =>
      queue.send(
        "bob" as Id<"profiles">,
        "",
        uris.map((uri) => ({ uri }) as Photo),
      ),
    );
    params = { client: "c2", position: "2" };
    await render(<ChatPhotoViewer key="third" />);
    expect(viewed).toMatchObject({ source: uris[2] });
    await loseFile();
    expect(viewed).toMatchObject({
      source: { ...fromServer, uri: `${fromServer.uri}/2` },
    });
  });

  test("is unavailable if it also couldn't be sent", async () => {
    await loseFile();
    await finish("fail");
    expect(viewed).toBe(null);
  });
});

describe("loading more of a list", () => {
  type Status = "CanLoadMore" | "LoadingMore" | "Exhausted";
  const loadMore = vi.fn();
  let renders = 0;
  let reachEnd: () => void;
  function List({
    status,
    shown,
    of,
  }: {
    status: Status;
    shown: number;
    of?: string;
  }) {
    renders++;
    const onEnd = useLoadOnDemand({ status, loadMore }, shown, {
      atLeast: 3,
      count: 10,
      of,
    });
    useEffect(() => {
      reachEnd = onEnd;
    });
    return null;
  }
  const show = (status: Status, shown: number) =>
    render(<List status={status} shown={shown} />);
  beforeEach(() => {
    loadMore.mockClear();
    renders = 0;
  });

  test("goes through empty pages, and stops at the first new post", async () => {
    await show("CanLoadMore", 5);
    expect(loadMore).not.toHaveBeenCalled();
    await act(async () => reachEnd());
    expect(loadMore).toHaveBeenCalledTimes(1);
    await show("LoadingMore", 5);
    await show("CanLoadMore", 5);
    expect(loadMore).toHaveBeenCalledTimes(2);
    await show("LoadingMore", 5);
    await show("CanLoadMore", 6);
    expect(loadMore).toHaveBeenCalledTimes(2);
  });

  test("starts over when the screen switches to another list", async () => {
    await show("CanLoadMore", 5);
    await act(async () => reachEnd());
    expect(loadMore).toHaveBeenCalledTimes(1);
    // Enough on the other one, though fewer than were wanted here.
    await render(<List status="CanLoadMore" shown={4} of="unread" />);
    expect(loadMore).toHaveBeenCalledTimes(1);
    await act(async () => reachEnd());
    expect(loadMore).toHaveBeenCalledTimes(2);
  });

  test("does nothing at the end, however often it's reached", async () => {
    await show("Exhausted", 5);
    for (let i = 0; i < 5; i++) await act(async () => reachEnd());
    expect(renders).toBe(1);
    expect(loadMore).not.toHaveBeenCalled();
  });
});
