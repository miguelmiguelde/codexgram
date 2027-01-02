// @vitest-environment happy-dom
import {
  act,
  useRef,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ChatPhotoViewer from "@/app/chat-photo";
import { OutboxQueue } from "@/chat/outbox-queue";
import type { Photo } from "@/photos/picker";
import type { PhotoPlaces } from "@/photos/gallery";
import type { Id } from "../../convex/_generated/dataModel";

const bob = "b0b0b0b0b0b0b0b0b0" as Id<"profiles">;

type Row = {
  id: string;
  outgoing: boolean;
  text: string;
  createdAt: number;
  clientId?: string;
  photos: { position: number; ratio: number }[];
  batch?: boolean;
};
/** The chat's messages with photos, oldest first. */
let rows: Row[] = [];
let version = 0;
const listeners = new Set<() => void>();
const change = (next: Row[]) =>
  act(async () => {
    rows = next;
    version++;
    for (const listener of listeners) listener();
  });
const loads: string[] = [];
/** Holds up a side: its first page, or the ones after. */
const slow = new Map<"older" | "newer", "first" | "more">();

/* eslint-disable react-hooks/refs -- Rendering again is up to the listeners. */
/** A stand-in for the server's paging, which stays live like the real one. */
function usePhotos(
  args: "skip" | { from?: string; direction: "older" | "newer" },
  { initialNumItems }: { initialNumItems: number },
) {
  const size = useRef(initialNumItems);
  // Kept, like the server keeps the time of a deleted message.
  const start = useRef<number>(undefined);
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => version,
  );
  if (args === "skip")
    return { results: [], status: "LoadingFirstPage", loadMore: () => {} };
  const { from, direction } = args;
  start.current ??= from
    ? (rows.find(({ id }) => id === from)?.createdAt ?? -1)
    : Infinity;
  const time = start.current;
  const all =
    direction === "older"
      ? rows.filter(({ createdAt }) => createdAt <= time).reverse()
      : rows.filter(({ createdAt }) => createdAt > time);
  return {
    results: all.slice(0, size.current),
    status: all.length > size.current ? "CanLoadMore" : "Exhausted",
    loadMore: (count: number) => {
      loads.push(direction);
      size.current += count;
      queueMicrotask(() => {
        version++;
        for (const listener of listeners) listener();
      });
    },
  };
}

/* eslint-enable react-hooks/refs */

/** The same list while a page of that side is still loading. */
function heldUp(
  list: ReturnType<typeof usePhotos>,
  args: Parameters<typeof usePhotos>[0],
  { initialNumItems }: { initialNumItems: number },
) {
  const wait = args !== "skip" && slow.get(args.direction);
  const loadMore = () => {};
  if (wait === "first")
    return { results: [], status: "LoadingFirstPage", loadMore };
  return wait === "more" && list.status === "CanLoadMore"
    ? { results: list.results.slice(0, initialNumItems), status: "LoadingMore", loadMore }
    : list;
}

const remove = vi.fn();
const removePhoto = vi.fn();
const alert = vi.fn();
const back = vi.fn();
let params: Record<string, string> = {};
let queue: OutboxQueue;
/** The gesture on the open photo. */
let pan: {
  onUpdate: (event: object) => void;
  onDeactivate: (event: object) => void;
};
let pinch: { onActivate: (event: object) => void; onUpdate: (event: object) => void };
const errors = new Map<string, () => void>();

vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  usePaginatedQuery: (_: unknown, ...rest: Parameters<typeof usePhotos>) =>
    heldUp(usePhotos(...rest), ...rest),
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(mutation) === "messages:remove" ? remove : removePhoto,
}));
vi.mock("@/chat/Outbox", () => ({
  useOutbox: () => ({
    // eslint-disable-next-line react-hooks/rules-of-hooks
    ...useSyncExternalStore(queue.subscribe, queue.getState),
    forgetPhoto: queue.forgetPhoto,
    hold: queue.hold,
  }),
}));
vi.mock("@/session/ConvexSession", () => {
  const session = {
    userId: "u1",
    photoToken: { peek: () => "token", get: async () => "token" },
  };
  return { useSessionState: () => session };
});
vi.mock("@/config", () => ({ config: { convexSiteUrl: "https://site" } }));
/** What was to be saved, once the member agreed. */
let agree: () => PhotoPlaces | null;
const saving = { isSaving: false };
vi.mock("@/photos/save-photo", () => ({
  useSavePhoto: () => ({
    askSave: (_: string, find: typeof agree) => void (agree = find),
    isSaving: () => saving.isSaving,
  }),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => params,
  router: { canGoBack: () => true, back: () => back() },
}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}));
vi.mock("react-native-worklets", () => ({
  scheduleOnRN: (run: (...args: unknown[]) => void, ...args: unknown[]) => run(...args),
}));
vi.mock("expo-image", () => ({
  Image: ({
    source,
    accessibilityLabel,
    cachePolicy,
    onError,
  }: {
    source?: string | { uri: string };
    accessibilityLabel: string;
    cachePolicy: string;
    onError: () => void;
  }) => {
    const uri = typeof source === "string" ? source : source?.uri;
    if (uri) errors.set(uri, onError);
    return <img alt={accessibilityLabel} data-uri={uri} data-cache={cachePolicy} />;
  },
}));
vi.mock("react-native-reanimated", () => {
  type Value = { get: () => unknown; set: (value: unknown) => void };
  return {
    default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
    clamp: (value: number, low: number, high: number) =>
      Math.min(Math.max(value, low), high),
    useAnimatedStyle: () => ({}),
    withTiming: (value: unknown) => value,
    useSharedValue: (initial: unknown) => {
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const ref = useRef<Value>(undefined);
      if (!ref.current) {
        let value = initial;
        ref.current = { get: () => value, set: (next) => void (value = next) };
      }
      return ref.current;
    },
  };
});
vi.mock("react-native-gesture-handler", () => ({
  GestureHandlerRootView: ({ children }: { children?: ReactNode }) => children,
  usePanGesture: (config: unknown) => config,
  usePinchGesture: (config: unknown) => config,
  useSimultaneousGestures: (first: unknown, second: unknown) => ({ first, second }),
  GestureDetector: ({
    gesture,
    children,
  }: {
    gesture: { first: typeof pinch; second: typeof pan };
    children: ReactElement<{ testID?: string }>;
  }) => {
    if (children.props.testID === "media-viewport") {
      pinch = gesture.first;
      pan = gesture.second;
    }
    return children;
  },
}));
vi.mock("react-native", () => {
  type Props = {
    children?: ReactNode;
    testID?: string;
    onPress?: () => void;
    disabled?: boolean;
  };
  const Box = ({ children, testID, onPress, disabled }: Props) => (
    <div data-testid={testID} onClick={disabled ? undefined : onPress}>
      {children}
    </div>
  );
  return {
    ActivityIndicator: () => <i data-testid="loading" />,
    Pressable: Box,
    Text: Box,
    View: Box,
    Alert: { alert: (...args: unknown[]) => alert(...args) },
    AppState: { currentState: "active" },
    Platform: { OS: "ios" },
    StyleSheet: { create: (styles: object) => styles },
    useWindowDimensions: () => ({ width: 400, height: 800 }),
  };
});

let root: { render: (node: ReactNode) => void; unmount: () => void };
const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const tap = (testID: string) => act(async () => find(testID)!.click());
/** What's shown of the open photo: its address, or what's there instead. */
const open = () => {
  const view = find("media-viewport")!;
  if (view.textContent) return view.textContent;
  const uri = view.querySelector("img")?.dataset.uri;
  return uri?.replace("https://site/chat-photos/", "") ?? "loading";
};
const label = () => find("media-viewport")!.querySelector("img")!.alt;
const press = (option: string) =>
  act(async () => {
    const [, , buttons] = alert.mock.lastCall as [
      string,
      string,
      { text: string; onPress: () => void }[],
    ];
    buttons.find(({ text }) => text === option)!.onPress();
  });
const drag = (x: number, end: object = {}) =>
  act(async () => {
    pan.onUpdate({ numberOfPointers: 1, changeX: x, changeY: 0 });
    pan.onDeactivate({ velocityX: 0, canceled: false, ...end });
  });
const show = async (next: Record<string, string>) => {
  params = { chat: bob, ...next };
  await act(async () => root.render(<ChatPhotoViewer />));
};
/** `count` photos in message `n`, which is sent at that time. */
const message = (n: number, count = 1, extra: Partial<Row> = {}): Row => ({
  id: id(n),
  outgoing: false,
  text: "",
  createdAt: n,
  photos: Array.from({ length: count }, (_, position) => ({ position, ratio: 1 })),
  ...extra,
});
const id = (n: number) => `m${String(n).padStart(17, "0")}`;
const at = (n: number, position = 0) => `${id(n)}/full/${position}`;
const photo = (uri: string) => ({ uri, width: 1, height: 1 }) as Photo;
const outbox = (deliver: () => Promise<Id<"messages">>) => {
  let sent = 0;
  return new OutboxQueue({
    upload: async () => "media" as Id<"media">,
    verify: async () => null,
    deliver,
    abandon: async () => null,
    onReplied: () => {},
    newId: () => `c${++sent}`,
  });
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  rows = [];
  loads.length = 0;
  slow.clear();
  errors.clear();
  for (const mock of [remove, removePhoto]) mock.mockReset().mockResolvedValue(null);
  alert.mockReset();
  back.mockReset();
  queue = outbox(async () => id(1) as Id<"messages">);
  agree = () => null;
  saving.isSaving = false;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("going through the photos of a chat", () => {
  test("the arrows follow the order they were sent in, across messages", async () => {
    rows = [message(1), message(2, 3, { text: "trip" }), message(3)];
    await show({ message: id(2), position: "1" });
    expect(open()).toBe(at(2, 1));
    expect(label()).toBe("Photo 2 of 3, trip");
    expect(find("media-viewport")!.querySelector("img")!.dataset.cache).toBe("memory");
    const forward = [at(2, 2), at(3)];
    for (const next of forward) {
      await tap("next-photo");
      expect(open()).toBe(next);
    }
    expect(find("next-photo")).toBe(null);
    for (const previous of [at(2, 2), at(2, 1), at(2, 0), at(1)]) {
      await tap("previous-photo");
      expect(open()).toBe(previous);
    }
    expect(find("previous-photo")).toBe(null);
    expect(label()).toBe("Photo");
  });

  test("a swipe far or fast enough does the same, and others don't", async () => {
    rows = [message(1), message(2), message(3)];
    await show({ message: id(2) });
    await drag(-60);
    expect(open()).toBe(at(2));
    await drag(-60, { velocityX: 900 });
    expect(open()).toBe(at(2));
    await drag(-300, { canceled: true });
    expect(open()).toBe(at(2));
    await drag(-150);
    expect(open()).toBe(at(3));
    // Nothing after it.
    await drag(-300, { velocityX: -900 });
    expect(open()).toBe(at(3));
    await drag(60, { velocityX: 900 });
    expect(open()).toBe(at(2));
  });

  test("a photo that's zoomed in is moved instead of swiped", async () => {
    rows = [message(1), message(2), message(3)];
    await show({ message: id(2) });
    pinch.onActivate({ focalX: 200, focalY: 400 });
    pinch.onUpdate({ numberOfPointers: 2, scale: 3, focalX: 200, focalY: 400 });
    await drag(-300, { velocityX: -900 });
    expect(open()).toBe(at(2));
    pinch.onActivate({ focalX: 200, focalY: 400 });
    pinch.onUpdate({ numberOfPointers: 2, scale: 0.1, focalX: 200, focalY: 400 });
    await drag(-300);
    expect(open()).toBe(at(3));
  });

  test("loads older and newer ones as they're needed, both ways", async () => {
    rows = Array.from({ length: 100 }, (_, i) => message(i + 1));
    await show({ message: id(50) });
    expect(open()).toBe(at(50));
    expect(loads).toEqual([]);
    for (let n = 49; n >= 1; n--) {
      await tap("previous-photo");
      expect(open()).toBe(at(n));
      if (n === 45) expect(loads).toEqual([]);
    }
    expect(find("previous-photo")).toBe(null);
    expect(new Set(loads)).toEqual(new Set(["older"]));
    for (let n = 2; n <= 100; n++) await tap("next-photo");
    expect(open()).toBe(at(100));
    expect(loads).toContain("newer");
  });

  test("one that arrives meanwhile can be swiped to, without moving", async () => {
    rows = [message(1)];
    await show({ message: id(1) });
    expect(find("next-photo")).toBe(null);
    await change([message(1), message(2)]);
    expect(open()).toBe(at(1));
    await tap("next-photo");
    expect(open()).toBe(at(2));
  });

  test("one that was never there is unavailable, and loads nothing more", async () => {
    rows = Array.from({ length: 40 }, (_, i) => message(i + 1));
    await show({ message: id(40), position: "7" });
    expect(open()).toBe("This photo is unavailable.");
    expect(loads).toEqual([]);
    expect(find("delete-photo")).toBe(null);
  });
});

describe("deleting the open photo", () => {
  test("one of several goes on to the next, and the last one back", async () => {
    const batch = (...positions: number[]) =>
      message(1, 0, {
        outgoing: true,
        photos: positions.map((position) => ({ position, ratio: 1 })),
      });
    rows = [batch(0, 1, 2)];
    await show({ message: id(1), position: "1" });
    removePhoto.mockImplementation(async ({ position }) => {
      const left = rows[0].photos.map((photo) => photo.position);
      await change([batch(...left.filter((other) => other !== position))]);
    });
    await tap("delete-photo");
    await press("This photo");
    await press("Delete for everyone");
    expect(removePhoto).not.toHaveBeenCalled();
    await press("Delete");
    expect(removePhoto.mock.calls).toEqual([
      [{ id: id(1), position: 1, scope: "everyone" }],
    ]);
    expect(open()).toBe(at(1, 2));
    await tap("delete-photo");
    await press("This photo");
    await press("Delete for me");
    expect(open()).toBe(at(1, 0));
    expect(back).not.toHaveBeenCalled();
  });

  test("the only one I see of several goes alone, and says so", async () => {
    rows = [
      message(1),
      message(2, 0, {
        outgoing: true,
        batch: true,
        photos: [{ position: 2, ratio: 1 }],
      }),
    ];
    await show({ message: id(2), position: "2" });
    await tap("delete-photo");
    await press("This photo");
    await press("Delete for everyone");
    expect(alert.mock.lastCall![1]).toContain("This photo disappears");
    await press("Delete");
    expect(removePhoto.mock.calls).toEqual([
      [{ id: id(2), position: 2, scope: "everyone" }],
    ]);
    expect(remove).not.toHaveBeenCalled();
  });

  test("all of them leaves for another message, or closes", async () => {
    rows = [message(1, 2), message(2, 3)];
    remove.mockImplementation(({ id }) => change(rows.filter((row) => row.id !== id)));
    await show({ message: id(2), position: "1" });
    await tap("delete-photo");
    await press("All 3 photos");
    await press("Delete for me");
    expect(remove.mock.calls).toEqual([[{ id: id(2), scope: "me" }]]);
    expect(open()).toBe(at(1, 1));
    await tap("delete-photo");
    await press("All 2 photos");
    await press("Delete for me");
    expect(back).toHaveBeenCalledTimes(1);
  });

  test("a failure says so and stays", async () => {
    rows = [message(1), message(2)];
    await show({ message: id(1) });
    remove.mockRejectedValueOnce(new Error("offline"));
    await tap("delete-photo");
    expect(alert.mock.lastCall![0]).toBe("Delete message?");
    await press("Delete for me");
    expect(alert.mock.lastCall![0]).toBe("Couldn’t delete the message");
    expect(open()).toBe(at(1));
  });

  test("by the other member shows it's gone, and the way on", async () => {
    rows = [message(1), message(2), message(3)];
    await show({ message: id(2) });
    await change([message(1), message(3)]);
    expect(open()).toBe("This photo is unavailable.");
    expect(back).not.toHaveBeenCalled();
    await tap("previous-photo");
    expect(open()).toBe(at(1));
    await tap("next-photo");
    expect(open()).toBe(at(3));
  });
});

describe("deleting the open photo before its neighbors have loaded", () => {
  const without = (n: number) => rows.filter((row) => row.id !== id(n));
  const release = (side: "older" | "newer") => {
    slow.delete(side);
    return change(rows);
  };

  test("older ones that load later don't become the next ones", async () => {
    // The page back holds only the open photo so far.
    rows = [...Array.from({ length: 20 }, (_, i) => message(i + 1)), message(21)];
    await show({ message: id(21) });
    // Everything that had loaded goes too, so no neighbor is left to go by.
    slow.set("older", "first");
    await change([message(1), message(2)]);
    expect(open()).toBe("This photo is unavailable.");
    expect(find("previous-photo")).toBe(null);
    await release("older");
    expect(find("next-photo")).toBe(null);
    await tap("previous-photo");
    expect(open()).toBe(at(2));
  });

  test("it goes on to the newer one, not back, once that's there", async () => {
    rows = [message(1), message(2), message(3)];
    slow.set("newer", "first");
    await show({ message: id(2) });
    remove.mockImplementation(() => change(without(2)));
    await tap("delete-photo");
    await press("Delete for me");
    expect(open()).toBe("loading");
    await release("newer");
    expect(open()).toBe(at(3));
    expect(back).not.toHaveBeenCalled();
  });

  test("it goes back only when nothing newer was left", async () => {
    rows = [message(1), message(2)];
    slow.set("newer", "first");
    await show({ message: id(2) });
    remove.mockImplementation(() => change(without(2)));
    await tap("delete-photo");
    await press("Delete for me");
    expect(open()).toBe("loading");
    await release("newer");
    expect(open()).toBe(at(1));
  });

  test("a photo keeps its place between its neighbors while all others change", async () => {
    rows = [message(1), message(5, 3), message(9)];
    await show({ message: id(5), position: "1" });
    await change([message(2), message(8)]);
    expect(open()).toBe("This photo is unavailable.");
    await tap("next-photo");
    expect(open()).toBe(at(8));
    await tap("previous-photo");
    expect(open()).toBe(at(2));
  });
});

test("an old photo that wasn't sent waits for the ones after it to load", async () => {
  vi.spyOn(Date, "now").mockReturnValue(3);
  queue = outbox(() => Promise.reject(new Error("offline")));
  await queue.send(bob, "", [photo("file:///a.jpg")]);
  vi.mocked(Date.now).mockRestore();
  // Sent since, from another phone: more than one page of them.
  rows = [
    ...[1, 2].map((n) => message(n)),
    ...Array.from({ length: 40 }, (_, i) => message(i + 4)),
  ];
  slow.set("older", "more");
  await show({ client: "c1" });
  expect(open()).toBe("file:///a.jpg");
  // The oldest one that's loaded isn't the one that follows it.
  expect(find("next-photo")).toBe(null);
  expect(find("previous-photo")).toBe(null);
  slow.clear();
  await change(rows);
  await vi.waitFor(() => expect(find("previous-photo")).not.toBe(null));
  await tap("next-photo");
  expect(open()).toBe(at(4));
  await tap("previous-photo");
  await tap("previous-photo");
  expect(open()).toBe(at(2));
});

test.each([0, 3, 4])(
  "an old unsent batch leads on to newer photos, opened at photo %i of 5",
  async (position) => {
    vi.spyOn(Date, "now").mockReturnValue(3);
    queue = outbox(() => Promise.reject(new Error("offline")));
    const names = ["a", "b", "c", "d", "e"].map((name) => `file:///${name}.jpg`);
    await queue.send(bob, "", names.map(photo));
    vi.mocked(Date.now).mockRestore();
    rows = [
      ...[1, 2].map((n) => message(n)),
      ...Array.from({ length: 40 }, (_, i) => message(i + 4)),
    ];
    slow.set("older", "more");
    await show({ client: "c1", position: String(position) });
    expect(open()).toBe(names[position]);
    // Within the batch, nothing has to load first.
    for (const name of names.slice(position + 1)) {
      await tap("next-photo");
      expect(open()).toBe(name);
    }
    expect(find("next-photo")).toBe(null);
    slow.clear();
    await change(rows);
    await vi.waitFor(() => expect(find("next-photo")).not.toBe(null));
    for (const n of [4, 5, 6]) {
      await tap("next-photo");
      expect(open()).toBe(at(n));
    }
    for (const place of [at(5), at(4), ...names.toReversed(), at(2), at(1)]) {
      await tap("previous-photo");
      expect(open()).toBe(place);
    }
  },
);

describe("a photo opened full screen while it's being sent", () => {
  let settle: { deliver: () => void; fail: () => void };
  let sent: Promise<void>;
  beforeEach(async () => {
    let deliveries = 0;
    queue = outbox(() =>
      // Only the photo that's open has to wait.
      deliveries++
        ? Promise.resolve(id(1) as Id<"messages">)
        : new Promise((resolve, reject) => {
            settle = {
              deliver: () => resolve(id(1) as Id<"messages">),
              fail: () => reject(new Error("offline")),
            };
          }),
    );
    sent = queue.send(bob, "", [photo("file:///a.jpg"), photo("file:///b.jpg")]);
    await vi.waitFor(() => expect(settle).toBeDefined());
    await show({ client: "c1", position: "1" });
    expect(open()).toBe("file:///b.jpg");
    // There's nothing to delete yet.
    expect(find("delete-photo")).toBe(null);
  });
  const loseFile = () => act(async () => errors.get("file:///b.jpg")!());
  const finish = async (how: "deliver" | "fail") => {
    if (how === "deliver")
      await change([message(1, 2, { outgoing: true, clientId: "c1" })]);
    await act(async () => {
      settle[how]();
      await sent;
    });
  };

  test("is there once while it arrives", async () => {
    await change([message(1, 2, { outgoing: true, clientId: "c1" })]);
    expect(queue.getState().items).toHaveLength(1);
    expect(open()).toBe("file:///b.jpg");
    expect(find("next-photo")).toBe(null);
    await finish("deliver");
  });

  test("keeps the same file and place once it's delivered", async () => {
    await finish("deliver");
    expect(open()).toBe("file:///b.jpg");
    expect(find("delete-photo")).not.toBe(null);
    await tap("previous-photo");
    expect(open()).toBe("file:///a.jpg");
  });

  test("loads from the server if the file goes after delivery", async () => {
    await finish("deliver");
    await loseFile();
    expect(open()).toBe(at(1, 1));
  });

  test("waits for delivery if the file goes before it", async () => {
    await loseFile();
    // Loading, not unavailable.
    expect(open()).toBe("loading");
    await finish("deliver");
    expect(open()).toBe(at(1, 1));
  });

  test("stays open while many more are sent, and is forgotten once closed", async () => {
    const sendMore = async () => {
      for (let i = 0; i < 105; i++)
        await queue.send("carol" as Id<"profiles">, "", [photo(`file:///more${i}.jpg`)]);
    };
    await finish("deliver");
    await act(sendMore);
    expect(open()).toBe("file:///b.jpg");
    await loseFile();
    expect(open()).toBe(at(1, 1));

    await act(async () => root.render(null));
    await act(sendMore);
    expect(queue.getState().delivered.c1).toBe(undefined);
    expect(Object.keys(queue.getState().delivered)).toHaveLength(100);
  });

  test("is unavailable once its message is deleted, whatever this phone still has", async () => {
    await finish("deliver");
    await change([]);
    expect(open()).toBe("This photo is unavailable.");
    await act(async () => queue.forgetPhoto("c1"));
    expect(open()).toBe("This photo is unavailable.");
  });

  test("is unavailable if it also couldn't be sent", async () => {
    await loseFile();
    await finish("fail");
    expect(open()).toBe("This photo is unavailable.");
  });
});

describe("saving the open photo", () => {
  const saved = async () => {
    await tap("save-photo");
    return agree();
  };

  test("is for the one in view, wherever the member went", async () => {
    rows = [message(1), message(2, 3)];
    await show({ message: id(2), position: "1" });
    expect(await saved()).toEqual({ path: `/chat-photos/${at(2, 1)}` });
    await tap("next-photo");
    expect(await saved()).toEqual({ path: `/chat-photos/${at(2, 2)}` });
    await drag(150);
    await drag(150);
    await drag(150);
    expect(await saved()).toEqual({ path: `/chat-photos/${at(1)}` });
    // Neither the view nor the other buttons change.
    expect(open()).toBe(at(1));
    expect(find("delete-photo")).not.toBe(null);
    expect(find("close-media")).not.toBe(null);
  });

  test("keeps to the photo it was asked for if the member moves on", async () => {
    rows = [message(1), message(2)];
    await show({ message: id(1) });
    await tap("save-photo");
    await tap("next-photo");
    expect(agree()).toEqual({ path: `/chat-photos/${at(1)}` });
  });

  test("isn't possible once it's deleted, even while the question is open", async () => {
    rows = [message(1), message(2)];
    await show({ message: id(1) });
    await tap("save-photo");
    await change([message(2)]);
    expect(agree()).toBe(null);
    expect(open()).toBe("This photo is unavailable.");
    expect(find("save-photo")).toBe(null);
  });

  test("uses this phone's file, and the address once it's delivered", async () => {
    queue = outbox(() => Promise.reject(new Error("offline")));
    await queue.send(bob, "", [photo("file:///a.jpg")]);
    await show({ client: "c1" });
    expect(await saved()).toEqual({ file: "file:///a.jpg" });
    await change([message(1, 1, { outgoing: true, clientId: "c1" })]);
    // Agreed to only now.
    expect(agree()).toEqual({
      file: "file:///a.jpg",
      path: `/chat-photos/${at(1)}`,
    });
  });

  test("can't be started again while it's under way", async () => {
    rows = [message(1)];
    saving.isSaving = true;
    await show({ message: id(1) });
    const before = agree;
    await tap("save-photo");
    expect(agree).toBe(before);
    expect(find("save-photo")!.querySelector('[data-testid="loading"]')).not.toBe(null);
  });
});
