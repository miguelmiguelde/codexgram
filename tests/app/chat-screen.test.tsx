// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ChatScreen from "@/app/chat/[id]";
import { OutboxProvider } from "@/chat/Outbox";
import { photoGap, photoRows } from "@/chat/photo-rows";
import type { Photo } from "@/photos/picker";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";

const chosen = { uri: "file:///a.jpg", width: 3, height: 2 } as Photo;

/** The server and the phone's upload, which each test can hold up. */
const upload = vi.fn();
const verify = vi.fn();
const deliver = vi.fn();
const alert = vi.fn();
const remove = vi.fn();
const removePhoto = vi.fn();
const navigate = vi.fn();
const abandon = vi.fn();
/** What the gallery returns. */
const pick = vi.fn();
const clearMemoryCache = vi.fn(async () => true);
/** The messages the server has, which a test can change. */
let history = { results: [] as object[], status: "Exhausted", loadMore: vi.fn() };

vi.mock("@/feed/use-photo-upload", () => ({
  usePhotoUpload: () => ({ send: upload, verify }),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    ({
      "messages:remove": remove,
      "messages:removePhoto": removePhoto,
      "media:abandon": abandon,
    })[
      getFunctionName(mutation)
    ] ?? deliver,
  useQuery: () => ({
    person: { id: "b0b0b0b0b0b0b0b0b0", username: "bob" },
    canSend: true,
    unread: 0,
  }),
  usePaginatedQuery: () => history,
}));
/** What was found after Android closed the app. */
let recovered: object | undefined;
const takeRecovered = vi.fn(() => void (recovered = undefined));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({ viewer: { username: "ana" }, recovered, takeRecovered }),
}));
vi.mock("@/session/ConvexSession", () => ({
  useSessionState: () => ({ userId: "u1", photoToken: { peek: () => "t" } }),
}));
vi.mock("@/photos/picker", () => ({
  pickPhotos: (...args: unknown[]) => pick(...args),
  takePhoto: async () => chosen,
}));
vi.mock("@/photos/MemberPhoto", () => ({ useMemberPhoto: () => ({}) }));
vi.mock("@/feed/open-profile", () => ({ openProfile: () => {} }));
let ids = 0;
vi.mock("expo-crypto", () => ({ randomUUID: () => `client${++ids}` }));
vi.mock("expo-image", () => ({
  Image: Object.assign(() => null, {
    clearMemoryCache: () => clearMemoryCache(),
  }),
}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "b0b0b0b0b0b0b0b0b0" }),
  useIsFocused: () => true,
  router: { navigate: (...args: unknown[]) => navigate(...args) },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("react-native", () => {
  type Props = { children?: ReactNode; testID?: string };
  const Box = ({ children, testID }: Props) => (
    <div data-testid={testID}>{children}</div>
  );
  return {
    ActivityIndicator: Box,
    KeyboardAvoidingView: Box,
    ScrollView: Box,
    Text: Box,
    View: Box,
    // Only the innermost one handles a tap, as on a phone.
    Pressable: ({
      children,
      testID,
      onPress,
      onLongPress,
      disabled,
    }: Props & {
      onPress?: () => void;
      onLongPress?: () => void;
      disabled?: boolean;
    }) => (
      <div
        data-testid={testID}
        onContextMenu={(event) => {
          if (!onLongPress) return;
          event.stopPropagation();
          onLongPress();
        }}
        onClick={(event) => {
          if (!onPress) return;
          event.stopPropagation();
          if (!disabled) onPress();
        }}
      >
        {children}
      </div>
    ),
    TextInput: ({
      testID,
      value,
      onChangeText,
    }: {
      testID: string;
      value: string;
      onChangeText: (text: string) => void;
    }) => (
      <input
        data-testid={testID}
        value={value}
        onChange={(event) => onChangeText(event.target.value)}
      />
    ),
    FlatList: ({
      data,
      renderItem,
      keyExtractor,
    }: {
      data: object[];
      renderItem: (row: { item: object; index: number }) => ReactNode;
      keyExtractor: (item: object) => string;
    }) => (
      <div data-testid="chat-history">
        {data.map((item, index) => (
          <div key={keyExtractor(item)}>{renderItem({ item, index })}</div>
        ))}
      </div>
    ),
    Alert: { alert: (...args: unknown[]) => alert(...args) },
    AppState: {
      currentState: "active",
      addEventListener: () => ({ remove: () => {} }),
    },
    Keyboard: { dismiss: () => {} },
    Platform: { OS: "ios" },
    StyleSheet: { create: (styles: object) => styles },
    useWindowDimensions: () => ({ width: 400, height: 800 }),
  };
});

let root: { render: (node: ReactNode) => void; unmount: () => void };
const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const tap = (testID: string) => act(async () => find(testID)!.click());
const shown = () => find("chat-history")!.textContent;
/** The buttons of the newest dialog. */
const buttons = () =>
  (alert.mock.lastCall as [string, string, { text: string; onPress: () => void }[]])[2];
const hold = (testID: string) =>
  act(async () => {
    find(testID)!.dispatchEvent(new Event("contextmenu", { bubbles: true }));
  });
/** Not returned, or this would wait for a retry to finish. */
const press = (option: string) =>
  act(async () => {
    buttons().find(({ text }) => text === option)!.onPress();
  });
const delivered = () => deliver.mock.calls.map(([{ text }]) => text);

async function write(text: string) {
  await act(async () => {
    const input = find("chat-input") as HTMLInputElement;
    // React only notices a change made through the original setter.
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(input),
      "value",
    )!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tap("chat-send");
}
async function sendPhoto(caption: string) {
  await tap("chat-gallery");
  await write(caption);
}
/** Presses a button of the "Message not sent" dialog. */
async function choose(option: string) {
  await tap("chat-photo-sending");
  await press(option);
}
const render = () =>
  act(async () =>
    root.render(
      <OutboxProvider>
        <ChatScreen />
      </OutboxProvider>,
    ),
  );
/** Has the server send these messages, newest first. */
async function receive(results: object[], status = "Exhausted") {
  history = { ...history, results, status };
  await render();
}
const forever = () => new Promise<never>(() => {});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  ids = 0;
  upload.mockReset().mockResolvedValue("media");
  verify.mockReset().mockResolvedValue(null);
  deliver.mockReset().mockResolvedValue("message");
  alert.mockReset();
  remove.mockReset().mockResolvedValue(null);
  removePhoto.mockReset().mockResolvedValue(null);
  navigate.mockReset();
  abandon.mockReset().mockResolvedValue(null);
  pick.mockReset().mockResolvedValue([chosen]);
  clearMemoryCache.mockClear();
  recovered = undefined;
  takeRecovered.mockClear();
  history = { results: [], status: "Exhausted", loadMore: vi.fn() };
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("cancelling a photo from the chat", () => {
  test("while it's uploading sends the message after it", async () => {
    upload.mockImplementationOnce(forever);
    await sendPhoto("stuck");
    await write("next");
    expect(shown()).toContain("Uploading photo…");
    expect(delivered()).toEqual([]);

    await tap("cancel-upload");
    expect(upload.mock.calls[0][3].aborted).toBe(true);
    expect(delivered()).toEqual(["next"]);
    expect(shown()).toBe("");
  });

  test("while its upload is being checked sends the message after it", async () => {
    verify.mockImplementationOnce(forever);
    await sendPhoto("stuck");
    await write("next");
    expect(verify).toHaveBeenCalled();
    expect(delivered()).toEqual([]);

    await tap("cancel-upload");
    expect(delivered()).toEqual(["next"]);
    expect(shown()).toBe("");
  });

  test.each([
    ["upload", upload],
    ["check", verify],
  ])("while its retry is stuck in the %s sends the message after it", async (_, step) => {
    step.mockRejectedValueOnce(new Error("offline"));
    await sendPhoto("stuck");
    expect(shown()).toContain("Not sent. Tap for options.");
    // The dialog has its own way to delete it.
    expect(find("cancel-upload")).toBe(null);

    step.mockImplementationOnce(forever);
    await choose("Try again");
    await write("next");
    expect(step).toHaveBeenCalledTimes(2);
    expect(delivered()).toEqual([]);

    await tap("cancel-upload");
    expect(delivered()).toEqual(["next"]);
    expect(shown()).toBe("");
  });

  test("is offered until it's being delivered, and again if that needs a new upload", async () => {
    let refuse!: (error: unknown) => void;
    deliver.mockImplementationOnce(
      () => new Promise((_, reject) => (refuse = reject)),
    );
    await sendPhoto("photo");
    expect(delivered()).toEqual(["photo"]);
    // The other person may have it already.
    expect(find("cancel-upload")).toBe(null);
    expect(shown()).toContain("Sending…");

    upload.mockImplementationOnce(forever);
    await act(async () =>
      refuse(new ConvexError({ code: "photo_expired", message: "Expired" })),
    );
    await write("next");
    await tap("cancel-upload");
    expect(delivered()).toEqual(["photo", "next"]);
  });

  test("leaves another photo on its way", async () => {
    let finish!: (mediaId: string) => void;
    upload
      .mockImplementationOnce(forever)
      .mockImplementationOnce(() => new Promise((yes) => (finish = yes)));
    await sendPhoto("stuck");
    await sendPhoto("other");
    const buttons = document.querySelectorAll<HTMLElement>(
      '[data-testid="cancel-upload"]',
    );
    // Newest first, so the stuck one is last.
    expect(buttons).toHaveLength(2);
    await act(async () => buttons[1].click());
    expect(upload.mock.calls[1][3].aborted).toBe(false);
    await act(async () => finish("media"));
    expect(delivered()).toEqual(["other"]);
  });

  test("isn't offered for a text", async () => {
    deliver.mockImplementationOnce(forever);
    await write("hello");
    expect(shown()).toContain("Sending…");
    expect(find("cancel-upload")).toBe(null);
  });
});

const grid = (...positions: number[]) =>
  positions.map((position) => ({ position, ratio: 1 }));

describe("sending several photos", () => {
  const photos = (count: number, from = 0) =>
    Array.from({ length: count }, (_, i) => ({ ...chosen, uri: `file:///${from + i}.jpg` }));
  const previews = () =>
    document.querySelectorAll('[data-testid^="photo-remove-"]').length;
  const sentUris = () => upload.mock.calls.map(([{ uri }]) => uri);

  test("shows them first, lets each be removed, and sends the rest together", async () => {
    pick.mockResolvedValueOnce(photos(3));
    upload.mockImplementation(async ({ uri }) => `media ${uri}`);
    await tap("chat-gallery");
    expect(previews()).toBe(3);
    expect(upload).not.toHaveBeenCalled();
    await tap("photo-remove-1");
    expect(previews()).toBe(2);
    await write("trip");
    expect(sentUris()).toEqual(["file:///0.jpg", "file:///2.jpg"]);
    expect(deliver.mock.calls).toMatchObject([
      [{ text: "trip", mediaIds: ["media file:///0.jpg", "media file:///2.jpg"] }],
    ]);
    expect(previews()).toBe(0);
  });

  test("a second tap on a removed photo doesn't remove the next one", async () => {
    pick.mockResolvedValueOnce(photos(3));
    await tap("chat-gallery");
    await act(async () => {
      const button = find("photo-remove-0")!;
      button.click();
      button.click();
    });
    expect(previews()).toBe(2);
  });

  test("more can be added up to 10, and no further", async () => {
    pick.mockResolvedValueOnce(photos(7));
    await tap("chat-gallery");
    expect(pick.mock.lastCall![1]).toBe(10);
    // A gallery that ignores the limit.
    pick.mockResolvedValueOnce(photos(8, 7));
    await tap("chat-gallery");
    expect(pick.mock.lastCall![1]).toBe(3);
    expect(previews()).toBe(10);
    await tap("chat-gallery");
    expect(pick).toHaveBeenCalledTimes(2);
    expect(alert.mock.lastCall![0]).toBe("10 photos at most");
    await tap("chat-send");
    expect(sentUris()).toEqual(photos(10).map(({ uri }) => uri));
    expect(deliver.mock.calls[0][0].mediaIds).toHaveLength(10);
  });

  test("removing them all leaves nothing to send", async () => {
    pick.mockResolvedValueOnce(photos(1));
    await tap("chat-gallery");
    await tap("photo-remove-0");
    await tap("chat-send");
    expect(deliver).not.toHaveBeenCalled();
    // Closing the gallery without choosing keeps the ones there are.
    pick.mockResolvedValueOnce(photos(2)).mockResolvedValueOnce([]);
    await tap("chat-gallery");
    await tap("chat-gallery");
    expect(previews()).toBe(2);
  });

  test("cancelling stops all of them and gives up what was uploaded", async () => {
    pick.mockResolvedValueOnce(photos(3));
    upload.mockResolvedValueOnce("done").mockImplementation(forever);
    await sendPhoto("stuck");
    expect(shown()).toContain("Uploading photos…");
    await tap("cancel-upload");
    expect(abandon.mock.calls).toEqual([[{ mediaIds: ["done"] }]]);
    expect(upload.mock.calls.every(([, , , signal]) => signal.aborted)).toBe(true);
    expect(deliver).not.toHaveBeenCalled();
    expect(shown()).toBe("");
  });

  test("a received one shows every photo, and any of them offers to delete it", async () => {
    await receive([
      {
        id: "m2",
        outgoing: false,
        text: "",
        createdAt: 2,
        photos: grid(0, 1, 2, 3),
      },
    ]);
    expect(
      ["", "-1", "-2", "-3", "-4"].map((end) => !!find(`chat-photo-m2${end}`)),
    ).toEqual([true, true, true, true, false]);
    await hold("chat-photo-m2-3");
    await press("All 4 photos");
    await press("Delete for me");
    expect(remove.mock.calls).toEqual([[{ id: "m2", scope: "me" }]]);
    expect(removePhoto).not.toHaveBeenCalled();
  });
});

describe("a message recovered after Android closed the app", () => {
  const file = (name: string) => ({ ...chosen, uri: `file:///${name}.jpg` }) as Photo;
  const previews = () =>
    Array.from({ length: 11 }, (_, i) => i).filter((i) =>
      find(`photo-remove-${i}`),
    ).length;
  const text = () => (find("chat-input") as HTMLInputElement).value;
  const type = (value: string) =>
    act(async () => {
      const input = find("chat-input") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(input),
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const recover = async (photos: Photo[], draft?: object, id = "before") => {
    recovered = {
      purpose: { kind: "chat", to: "b0b0b0b0b0b0b0b0b0", userId: "u1", draft: id },
      photos,
      draft,
    };
    await render();
  };
  const sent = () => upload.mock.calls.map(([{ uri }]) => uri);

  test("is whole again: its text, its photos and the new ones, in order", async () => {
    await recover([file("c")], { text: "trip", photos: [file("a"), file("b")] });
    expect(takeRecovered).toHaveBeenCalled();
    expect(previews()).toBe(3);
    expect(text()).toBe("trip");
    await tap("chat-send");
    expect(sent()).toEqual(["file:///a.jpg", "file:///b.jpg", "file:///c.jpg"]);
    expect(delivered()).toEqual(["trip"]);
    // Used once.
    await render();
    expect(previews()).toBe(0);
    expect(text()).toBe("");
  });

  test("joins what's been added since, without repeating or replacing it", async () => {
    pick.mockResolvedValueOnce([file("b"), file("d")]);
    await tap("chat-gallery");
    await type("new text");
    await recover([file("c")], { text: "old", photos: [file("a"), file("b")] });
    expect(text()).toBe("new text");
    await tap("chat-send");
    expect(sent()).toHaveLength(4);
    expect(new Set(sent()).size).toBe(4);
  });

  test("never holds more than 10 photos", async () => {
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => file(`p${from + i}`));
    await recover(many(8, 5), { text: "", photos: many(0, 8) });
    expect(previews()).toBe(10);
  });

  test("a second tap changes nothing about the choice under way", async () => {
    let finish!: (photos: Photo[]) => void;
    pick.mockReturnValueOnce(new Promise((yes) => (finish = yes)));
    await tap("chat-gallery");
    await tap("chat-gallery");
    expect(pick).toHaveBeenCalledTimes(1);
    const [{ draft: id }] = pick.mock.lastCall!;
    // Still recognized as this screen's own.
    await recover([file("c")], { text: "", photos: [] }, id);
    expect(previews()).toBe(0);
    await act(async () => finish([file("c")]));
    expect(previews()).toBe(1);
    await tap("chat-gallery");
    expect(pick).toHaveBeenCalledTimes(2);
  });

  test("a choice this screen is still waiting for isn't added twice", async () => {
    let finish!: (photos: Photo[]) => void;
    pick.mockReturnValueOnce(new Promise((yes) => (finish = yes)));
    await type("trip");
    await tap("chat-gallery");
    const [{ draft: id }, limit, draft] = pick.mock.lastCall!;
    expect(limit).toBe(10);
    // What it takes to bring this message back.
    expect(draft).toEqual({ text: "trip", photos: [] });
    await tap("chat-send");
    await recover([file("c")], draft, id);
    expect(takeRecovered).toHaveBeenCalled();
    expect(text()).toBe("");
    expect(previews()).toBe(0);
    await act(async () => finish([file("c")]));
    expect(previews()).toBe(1);
  });
});

test.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])(
  "%i photos fill whole rows, in order",
  (count) => {
    const rows = photoRows(count, 236);
    expect(rows.flatMap(({ start, end }) => [start, end])).toEqual(
      rows.flatMap((_, i) => [rows[i - 1]?.end ?? 0, rows[i].end]),
    );
    expect(rows.at(-1)!.end).toBe(count);
    for (const { start, end, width } of rows)
      expect((end - start) * width + (end - start - 1) * photoGap).toBeCloseTo(236);
  },
);

describe("deleting a message from the chat", () => {
  const mine = { id: "m1", outgoing: true, text: "mine", createdAt: 1, clientId: "k1", photos: [] };
  const theirs = { id: "m2", outgoing: false, text: "theirs", createdAt: 2, photos: [] };
  const options = () => buttons().map(({ text }) => text);

  test("offers both ways for a message I sent, and one for a received one", async () => {
    await receive([theirs, mine]);
    await hold("bubble-m2");
    expect(options()).toEqual(["Cancel", "Delete for me"]);
    await hold("bubble-k1");
    expect(options()).toEqual(["Cancel", "Delete for me", "Delete for everyone"]);
    expect(remove).not.toHaveBeenCalled();
    await press("Delete for me");
    expect(remove.mock.calls).toEqual([[{ id: "m1", scope: "me" }]]);
  });

  test("asks again before deleting for everyone", async () => {
    await receive([mine]);
    await hold("bubble-k1");
    await press("Delete for everyone");
    expect(alert.mock.lastCall![0]).toBe("Delete for everyone?");
    expect(options()).toEqual(["Cancel", "Delete"]);
    expect(remove).not.toHaveBeenCalled();
    await press("Delete");
    expect(remove.mock.calls).toEqual([[{ id: "m1", scope: "everyone" }]]);
  });

  test("works on the photo itself, and says when it fails", async () => {
    await receive([{ ...theirs, text: "", photos: grid(0) }]);
    await hold("chat-photo-m2");
    remove.mockRejectedValueOnce(new ConvexError("Nope."));
    await press("Delete for me");
    expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
      "Couldn’t delete the message",
      "Nope.",
    ]);
  });

  test("offers one photo of several, or all of them", async () => {
    // Photo 1 has been deleted before.
    await receive([{ ...mine, photos: grid(0, 2, 3) }]);
    await hold("chat-photo-m1-2");
    expect(options()).toEqual(["Cancel", "All 3 photos", "This photo"]);
    await press("This photo");
    expect(alert.mock.lastCall![0]).toBe("Delete this photo?");
    expect(options()).toEqual(["Cancel", "Delete for me", "Delete for everyone"]);
    await press("Delete for me");
    await press("Delete for everyone");
    expect(alert.mock.lastCall![0]).toBe("Delete for everyone?");
    await press("Delete");
    expect(removePhoto.mock.calls).toEqual([
      [{ id: "m1", position: 2, scope: "me" }],
      [{ id: "m1", position: 2, scope: "everyone" }],
    ]);
    expect(remove).not.toHaveBeenCalled();

    await hold("chat-photo-m1-2");
    await press("All 3 photos");
    // The caption goes with them.
    expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
      "Delete all 3 photos?",
      "Their caption is deleted too.",
    ]);
    // Holding the caption means the whole message.
    await hold("bubble-k1");
    expect(alert.mock.lastCall![0]).toBe("Delete message?");
  });

  test("the only one I see of several is still one photo, not the message", async () => {
    await receive([{ ...mine, batch: true, photos: grid(2) }]);
    await hold("chat-photo-m1-2");
    expect(options()).toEqual(["Cancel", "Whole message", "This photo"]);
    await press("This photo");
    await press("Delete for everyone");
    expect(alert.mock.lastCall![1]).toContain("This photo disappears");
    await press("Delete");
    expect(removePhoto.mock.calls).toEqual([
      [{ id: "m1", position: 2, scope: "everyone" }],
    ]);
    expect(remove).not.toHaveBeenCalled();

    await hold("chat-photo-m1-2");
    await press("Whole message");
    expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
      "Delete the whole message?",
      "The photos sent with this one and their caption are deleted too.",
    ]);
    await press("Delete for everyone");
    // The other person may see more of them than I do.
    expect(alert.mock.lastCall![1]).toContain("with every photo in it");
    await press("Delete");
    expect(remove.mock.calls).toEqual([[{ id: "m1", scope: "everyone" }]]);
  });

  test("one of someone else's photos can only be deleted for me", async () => {
    await receive([{ ...theirs, photos: grid(0, 1) }]);
    await hold("chat-photo-m2-1");
    await press("This photo");
    expect(options()).toEqual(["Cancel", "Delete for me"]);
    removePhoto.mockRejectedValueOnce(new ConvexError("Nope."));
    await press("Delete for me");
    expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
      "Couldn’t delete the photo",
      "Nope.",
    ]);
  });

  test("a photo opens as the one it is, whatever was deleted before it", async () => {
    await receive([{ ...mine, photos: grid(0, 2, 3) }]);
    await tap("chat-photo-m1-2");
    expect(navigate).toHaveBeenLastCalledWith({
      pathname: "/chat-photo",
      params: {
        chat: "b0b0b0b0b0b0b0b0b0",
        message: "m1",
        client: "k1",
        position: "2",
      },
    });
  });

  test("a single deleted photo leaves this phone's memory too", async () => {
    await receive([{ ...theirs, photos: grid(0, 1) }]);
    await receive([{ ...theirs, photos: grid(1) }]);
    expect(clearMemoryCache).toHaveBeenCalledTimes(1);
    expect(find("chat-photo-m2")).toBe(null);
    expect(find("chat-photo-m2-1")).not.toBe(null);
  });

  test("isn't offered for a message that's still being sent", async () => {
    deliver.mockImplementationOnce(forever);
    await write("hello");
    await hold("bubble-client1");
    expect(alert).not.toHaveBeenCalled();
  });

  test("a photo deleted by either member leaves this phone's memory", async () => {
    const photo = { ...theirs, photos: grid(0) };
    await receive([photo, mine]);
    // Starting over, for example after reconnecting, isn't a deletion.
    await receive([], "LoadingFirstPage");
    await receive([photo, mine]);
    // Neither is losing a text.
    await receive([photo]);
    expect(clearMemoryCache).not.toHaveBeenCalled();
    await receive([]);
    expect(clearMemoryCache).toHaveBeenCalledTimes(1);
    expect(find("chat-photo-m2")).toBe(null);
  });

  test("older messages keep loading past a page that was all deleted", async () => {
    await receive([], "CanLoadMore");
    expect(history.loadMore).toHaveBeenCalled();
  });
});
