// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forgetAlerts } from "@/alert";
import { followServerTime, renewServerTime } from "@/stories/server-time";
import ChatScreen from "@/app/chat/[id]";
import { OutboxProvider, useOutbox } from "@/chat/Outbox";
import type { Post } from "@/feed/posts";
import type { Profile } from "@/feed/profiles";
import { photoGap, photoRows } from "@/chat/photo-rows";
import type { Photo } from "@/photos/picker";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";

const chosen = { uri: "file:///a.jpg", width: 3, height: 2 } as Photo;

const phoneOs = vi.hoisted(() => ({ OS: "ios" }));
/** The server and the phone's upload, which each test can hold up. */
const upload = vi.fn();
const verify = vi.fn();
const deliver = vi.fn();
const alert = vi.fn();
const remove = vi.fn();
const removePhoto = vi.fn();
const react = vi.fn();
const unreact = vi.fn();
const navigate = vi.fn();
const abandon = vi.fn();
/** What the gallery returns. */
const pick = vi.fn();
const clearMemoryCache = vi.fn(async () => true);
/** The messages the server has, which a test can change. */
let history = { results: [] as object[], status: "Exhausted", loadMore: vi.fn() };

vi.mock("@/Notice", () => ({ useNotice: () => () => {} }));
vi.mock("@/config", () => ({ config: { convexSiteUrl: "https://test" } }));
vi.mock("@/feed/use-photo-upload", () => ({
  usePhotoUpload: () => ({ send: upload, verify }),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    ({
      "messages:remove": remove,
      "messages:removePhoto": removePhoto,
      "messages:react": react,
      "messages:unreact": unreact,
      "media:abandon": abandon,
    })[
      getFunctionName(mutation)
    ] ?? deliver,
  useQuery: () => ({
    person: { id: "b0b0b0b0b0b0b0b0b0", username: "bob" },
    canSend,
    unread: 0,
  }),
  usePaginatedQuery: () => history,
}));
/** Whether they follow each other. */
let canSend = true;
/** What was found after Android closed the app. */
let recovered: object | undefined;
const takeRecovered = vi.fn(() => void (recovered = undefined));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({ viewer: { username: "ana" }, recovered, takeRecovered }),
}));
vi.mock("@/session/ConvexSession", () => {
  const { signal } = new AbortController();
  const photoToken = { peek: () => "t" };
  return { useSessionState: () => ({ userId: "u1", signal, photoToken }) };
});
/** Who the server says has an ID right now. */
const findRecipient = vi.fn();
vi.mock("@/chat/recipient", () => ({ useFindRecipient: () => findRecipient }));
/** What's being saved belongs to it, so each test has its own. */
let session = new AbortController();
/** Adds one to the gallery, and is told where it is. */
const add = vi.fn();
vi.mock("@/photos/gallery", async () => {
  class Gone extends Error {}
  class NoAnswer extends Error {}
  return {
    Gone,
    NoAnswer,
    useGallery: () => ({
      add: (places: object) => add(places),
      mayAdd: async () => true,
      signal: session.signal,
    }),
  };
});
vi.mock("@/photos/picker", () => ({
  pickPhotos: (...args: unknown[]) => pick(...args),
  takePhoto: async () => chosen,
}));
vi.mock("@/photos/MemberPhoto", () => ({
  useMemberPhoto: () => ({}),
  MemberPhoto: ({ source }: { source: string }) => <img alt={source} />,
}));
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
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
vi.mock("react-native", async () =>
  (await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
    platform: phoneOs,
  }),
);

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
type MenuAction = "save-one" | "save-all" | "delete-one" | "delete-all" | "cancel";
/** Chooses from the menu of a photo, and waits until it's gone. */
async function pickFromMenu(action: MenuAction) {
  await tap(`menu-${action}`);
  if (find("modal-gone")) await tap("modal-gone");
}
/** What the menu of a photo offers, from top to bottom. */
const menuOptions = () =>
  [...document.querySelectorAll('[data-testid="modal"] [data-testid^="menu-"]')]
    .map((option) => option.textContent)
    .filter(Boolean);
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
  forgetAlerts();
  session = new AbortController();
  add.mockReset().mockResolvedValue(undefined);
  phoneOs.OS = "ios";
  remove.mockReset().mockResolvedValue(null);
  removePhoto.mockReset().mockResolvedValue(null);
  react.mockReset().mockResolvedValue(null);
  unreact.mockReset().mockResolvedValue(null);
  navigate.mockReset();
  abandon.mockReset().mockResolvedValue(null);
  pick.mockReset().mockResolvedValue([chosen]);
  clearMemoryCache.mockClear();
  recovered = undefined;
  canSend = true;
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
    await pickFromMenu("delete-all");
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

  test("doesn't join what's been added since, or repeat or replace it", async () => {
    pick.mockResolvedValueOnce([file("b"), file("d")]);
    await tap("chat-gallery");
    await type("new text");
    await recover([file("c")], { text: "old", photos: [file("a"), file("b")] });
    expect(text()).toBe("new text");
    await tap("chat-send");
    expect(sent()).toEqual(["file:///b.jpg", "file:///d.jpg"]);
    upload.mockClear();
    await tap("held-restore");
    expect(text()).toBe("old");
    await tap("chat-send");
    expect(sent()).toEqual(["file:///a.jpg", "file:///b.jpg", "file:///c.jpg"]);
  });

  test("asks once for a photo that can't be told apart, and keeps the rest", async () => {
    recovered = {
      purpose: { kind: "chat", to: "b0b0b0b0b0b0b0b0b0", userId: "u1", draft: "d" },
      photos: [],
      draft: { text: "trip", photos: [file("a")] },
      retake: true,
    };
    await render();
    await render();
    expect(alert.mock.calls).toEqual([
      ["Your photo wasn’t added", expect.stringContaining("take it again or choose one")],
    ]);
    expect(text()).toBe("trip");
    expect(previews()).toBe(1);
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
    await pickFromMenu("delete-one");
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
    await pickFromMenu("delete-all");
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
    await pickFromMenu("delete-one");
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

describe("saving all photos of a message", () => {
  const theirs = {
    id: "m2",
    outgoing: false,
    text: "",
    createdAt: 2,
    // Photo 1 was deleted before.
    photos: grid(0, 2, 3),
  };
  const options = () => buttons().map(({ text }) => text);
  const path = (position: number) => `/chat-photos/m2/full/${position}`;

  test("saves the ones I can see, and shows how far it is", async () => {
    let next = () => {};
    add.mockImplementation(() => new Promise<void>((done) => (next = done)));
    await receive([theirs]);
    const before = shown();
    await hold("chat-photo-m2-2");
    await pickFromMenu("save-all");
    for (const n of [1, 2, 3]) {
      expect(shown()).toContain(`Saving photo ${n} of 3…`);
      await act(async () => next());
    }
    expect(add.mock.calls).toEqual(
      [0, 2, 3].map((position) => [{ file: undefined, path: path(position) }]),
    );
    expect(alert.mock.lastCall![0]).toBe("3 photos saved");
    // As it was.
    expect(shown()).toBe(before);
    expect(remove).not.toHaveBeenCalled();
  });

  test("goes on, and is still shown, after leaving the chat and coming back", async () => {
    let next = () => {};
    add.mockImplementation(() => new Promise<void>((done) => (next = done)));
    await receive([theirs]);
    await hold("chat-photo-m2");
    await pickFromMenu("save-all");
    await act(async () => root.render(null));
    await act(async () => next());
    await render();
    expect(shown()).toContain("Saving photo 2 of 3…");
    await hold("chat-photo-m2");
    await pickFromMenu("save-all");
    expect(alert.mock.lastCall![0]).toBe("Still saving these photos");
    await act(async () => next());
    await act(async () => next());
    expect(add).toHaveBeenCalledTimes(3);
  });

  test("uses my own files, but not of one that's deleted meanwhile", async () => {
    pick.mockResolvedValue([1, 2, 3].map((n) => ({ ...chosen, uri: `file:///${n}.jpg` })));
    await tap("chat-gallery");
    await tap("chat-send");
    const sent = {
      ...theirs,
      outgoing: true,
      clientId: "client2",
      photos: grid(0, 1, 2),
    };
    await receive([sent]);
    let next = () => {};
    add.mockReturnValueOnce(new Promise<void>((done) => (next = done)));
    await hold("chat-photo-m2");
    await pickFromMenu("save-all");
    await receive([{ ...sent, photos: grid(0, 1) }]);
    await act(async () => next());
    expect(add.mock.calls.map(([places]) => places)).toEqual([
      { file: "file:///1.jpg", path: path(0) },
      { file: "file:///2.jpg", path: path(1) },
      { file: undefined, path: path(2) },
    ]);
  });

  test("isn't offered for one photo, or by the caption", async () => {
    await receive([{ ...theirs, batch: true, text: "hi", photos: grid(2) }]);
    await hold("chat-photo-m2-2");
    expect(options()).toEqual(["Cancel", "Whole message", "This photo"]);
    await hold("bubble-m2");
    expect(options()).toEqual(["Cancel", "Delete for me"]);
  });
});

describe.each(["ios", "android"])("the menu of a photo of several on %s", (os) => {
  const message = {
    id: "m1",
    outgoing: true,
    text: "trip",
    createdAt: 1,
    // Photo 1 was deleted before.
    photos: grid(0, 2, 3),
  };
  const places = (position: number) => ({
    file: undefined,
    path: `/chat-photos/m1/full/${position}`,
  });
  const nothingHappened = () => {
    for (const call of [alert, add, remove, removePhoto, navigate])
      expect(call).not.toHaveBeenCalled();
  };
  beforeEach(async () => {
    phoneOs.OS = os;
    await receive([message]);
    await hold("chat-photo-m1-2");
  });

  test("offers all five, and does nothing by itself", () => {
    expect(menuOptions()).toEqual([
      "Save this photo",
      "Save all 3 photos",
      "Delete this photo",
      "Delete all 3 photos",
      "Cancel",
    ]);
    expect(find("modal")!.textContent).toContain("3 photos");
    nothingHappened();
  });

  test.each([
    ["chat-photo-m1", 0],
    ["chat-photo-m1-2", 2],
    ["chat-photo-m1-3", 3],
  ])("saves only the photo that was held: %s", async (photo, position) => {
    await pickFromMenu("cancel");
    let finish = () => {};
    add.mockImplementation(() => new Promise<void>((done) => (finish = done)));
    await hold(photo);
    await pickFromMenu("save-one");
    expect(shown()).toContain("Saving photo…");
    await act(async () => finish());
    expect(add.mock.calls).toEqual([[places(position)]]);
    expect(alert.mock.calls.map(([title]) => title)).toEqual(["Photo saved"]);
    expect(shown()).not.toContain("Saving");
    expect(remove).not.toHaveBeenCalled();
    expect(removePhoto).not.toHaveBeenCalled();
  });

  test("doesn't save the same one twice at once, but others", async () => {
    const finish: (() => void)[] = [];
    add.mockImplementation(() => new Promise<void>((done) => finish.push(done)));
    await pickFromMenu("save-one");
    await hold("chat-photo-m1-2");
    await pickFromMenu("save-one");
    expect(alert.mock.lastCall![0]).toBe("Still saving this photo");
    await hold("chat-photo-m1-3");
    await pickFromMenu("save-one");
    expect(add.mock.calls).toEqual([[places(2)], [places(3)]]);
    await act(async () => finish.forEach((done) => done()));
    expect(shown()).not.toContain("Saving");
  });

  test("says when the photo can't be saved", async () => {
    const { Gone } = await import("@/photos/gallery");
    add.mockRejectedValueOnce(new Gone());
    await pickFromMenu("save-one");
    expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
      "Photo not saved",
      "This photo is no longer available.",
    ]);
    expect(shown()).not.toContain("Saving");
  });

  test("saves all of them", async () => {
    await pickFromMenu("save-all");
    expect(add.mock.calls).toEqual([[places(0)], [places(2)], [places(3)]]);
    expect(alert.mock.calls.map(([title]) => title)).toEqual(["3 photos saved"]);
  });

  test("deletes only the photo that was held, after asking", async () => {
    await pickFromMenu("delete-one");
    expect(alert.mock.lastCall![0]).toBe("Delete this photo?");
    expect(removePhoto).not.toHaveBeenCalled();
    await press("Delete for me");
    expect(removePhoto.mock.calls).toEqual([
      [{ id: "m1", position: 2, scope: "me" }],
    ]);
    expect(remove).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  test("deletes all of them, after asking", async () => {
    await pickFromMenu("delete-all");
    expect(alert.mock.lastCall![0]).toBe("Delete all 3 photos?");
    expect(remove).not.toHaveBeenCalled();
    await press("Delete for me");
    expect(remove.mock.calls).toEqual([[{ id: "m1", scope: "me" }]]);
    expect(removePhoto).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  test.each([
    ["Cancel", "menu-cancel"],
    ["a tap outside", "menu-outside"],
    ["Back", "modal-back"],
  ])("%s closes it and does nothing, and it opens again", async (_, way) => {
    await tap(way);
    if (os === "ios") await tap("modal-gone");
    expect(find("modal")).toBe(null);
    nothingHappened();
    await hold("chat-photo-m1-3");
    expect(find("modal")).not.toBe(null);
    await pickFromMenu("save-one");
    expect(add.mock.calls).toEqual([[places(3)]]);
  });

  test("only the first of two quick taps counts", async () => {
    await act(async () => {
      const [cancel, all] = [find("menu-cancel")!, find("menu-delete-all")!];
      cancel.click();
      all.click();
    });
    if (os === "ios") await tap("modal-gone");
    nothingHappened();
  });

  test("a second finger doesn't change which photo it's about", async () => {
    await hold("chat-photo-m1-3");
    await pickFromMenu("save-one");
    expect(add.mock.calls).toEqual([[places(2)]]);
  });
});

test("iOS waits for the menu to be gone, or its next dialog would be lost", async () => {
  await receive([
    { id: "m1", outgoing: false, text: "", createdAt: 1, photos: grid(0, 1) },
  ]);
  await hold("chat-photo-m1-1");
  await tap("menu-delete-one");
  expect(alert).not.toHaveBeenCalled();
  await tap("modal-gone");
  expect(alert.mock.calls.map(([title]) => title)).toEqual(["Delete this photo?"]);
});

describe.each(["ios", "android"])("a reply to a story on %s", (os) => {
  const story = {
    id: "story1",
    photo: "/story-photos/story1/full",
    isVideo: false,
    expiresAt: Date.now() + 60_000,
  };
  const row = (extra: object) => ({
    id: "m1",
    outgoing: false,
    text: "Nice!",
    photos: [],
    batch: false,
    createdAt: 1000,
    reactions: { mine: null, theirs: null },
    story,
    ...extra,
  });
  const spoken = (key = "m1") => find(`bubble-${key}`)!.getAttribute("aria-label");
  beforeEach(() => void (phoneOs.OS = os));
  afterEach(() => {
    vi.useRealTimers();
    // Forgets what the time was.
    vi.stubGlobal("fetch", () => Promise.reject(new Error()));
    followServerTime()();
    vi.unstubAllGlobals();
  });

  test("shows the story's own photo above the text, and whose it is", async () => {
    await receive([row({})]);
    const card = find("replied-story-story1")!;
    expect(card.textContent).toBe("Your storyPhoto");
    expect(card.querySelector("img")!.getAttribute("alt")).toBe(story.photo);
    expect(shown()).toContain("Nice!");
    expect(spoken()).toMatch(/^bob: Reply to your story, photo, Nice!, /);
    await receive([
      row({ outgoing: true, clientId: "c1", story: { ...story, isVideo: true } }),
    ]);
    expect(find("replied-story-story1")!.textContent).toBe("bob’s storyVideo");
    expect(spoken("c1")).toMatch(/^You: Reply to bob’s story, video, Nice!, /);
  });

  test("keeps only the text once the story is gone", async () => {
    await receive([row({})]);
    await receive([row({ story: null })]);
    expect(find("story-unavailable")!.textContent).toBe(
      "Your storyStory unavailable",
    );
    expect(shown()).toContain("Nice!");
    expect(document.querySelector("img")).toBe(null);
    expect(spoken()).toMatch(/^bob: Reply to your story, Story unavailable, Nice!, /);
  });

  test("its time is up even if the server doesn't say so", async () => {
    vi.useFakeTimers();
    await receive([row({ story: { ...story, expiresAt: Date.now() + 5000 } })]);
    await act(() => vi.advanceTimersByTimeAsync(4900));
    expect(find("replied-story-story1")).not.toBe(null);
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(find("replied-story-story1")).toBe(null);
    expect(document.querySelector("img")).toBe(null);
    expect(shown()).toContain("Nice!");
  });

  test("its photo stays away when the phone's clock is set back", async () => {
    vi.useFakeTimers();
    const expiresAt = Date.now() + 5000;
    await receive([row({ story: { ...story, expiresAt } })]);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(find("replied-story-story1")).toBe(null);
    vi.setSystemTime(Date.now() - 3_600_000);
    await act(async () => renewServerTime());
    expect(find("replied-story-story1")).toBe(null);
    // The same in a chat that's opened anew.
    await act(async () => root.render(null));
    await receive([row({ story: { ...story, expiresAt } })]);
    expect(find("replied-story-story1")).toBe(null);
    expect(shown()).toContain("Nice!");
  });

  test.each([story, null])("can be reacted to and deleted like any", async (story) => {
    await receive([row({ outgoing: true, clientId: "c1", story })]);
    await hold("bubble-c1");
    await tap("react-heart");
    if (find("modal-gone")) await tap("modal-gone");
    expect(react.mock.calls).toEqual([[{ id: "m1", emoji: "❤️" }]]);
    await hold("bubble-c1");
    await tap("menu-delete");
    if (find("modal-gone")) await tap("modal-gone");
    await press("Delete for everyone");
    await press("Delete");
    expect(remove).toHaveBeenCalledWith({ id: "m1", scope: "everyone" });
  });

  test("a backend from before them sends just the text", async () => {
    await receive([row({ story: undefined })]);
    expect(find("story-unavailable")).toBe(null);
    expect(spoken()).toMatch(/^bob: Nice!, /);
  });

  describe("that isn't sent", () => {
    let outbox!: ReturnType<typeof useOutbox>;
    const seeOutbox = (now: typeof outbox) => void (outbox = now);
    function Outbox() {
      seeOutbox(useOutbox());
      return null;
    }
    const bob = { id: "b0b0b0b0b0b0b0b0b0", username: "bob" } as Profile;
    beforeEach(async () => {
      findRecipient.mockReset().mockImplementation(async () => ({
        status: "known",
        person: bob,
        canSend,
      }));
      deliver.mockRejectedValueOnce(new ConvexError("Too fast."));
      await act(async () =>
        root.render(
          <OutboxProvider>
            <Outbox />
            <ChatScreen />
          </OutboxProvider>,
        ),
      );
      await act(async () => outbox.reply(bob, story as never, "Nice!"));
    });
    const options = () => buttons().map(({ text }) => text);

    test("is in the chat, and can be tried again", async () => {
      expect(find("replied-story-story1")).not.toBe(null);
      expect(shown()).toContain("Not sent. Tap for options.");
      await tap("bubble-client1");
      expect(options()).toEqual(["Cancel", "Delete", "Try again"]);
      await press("Try again");
      expect(deliver.mock.calls.map(([{ clientId }]) => clientId)).toEqual([
        "client1",
        "client1",
      ]);
      expect(shown()).toBe("");
    });

    test("can only go as a message once the story is gone", async () => {
      await act(async () => outbox.forgetStory(story.id as never));
      expect(find("story-unavailable")).not.toBe(null);
      await tap("bubble-client1");
      expect(options()).toEqual(["Cancel", "Delete", "Send as message"]);
      await press("Send as message");
      expect(deliver.mock.lastCall![0]).toEqual({
        clientId: "client2",
        to: bob.id,
        text: "Nice!",
        mediaIds: [],
      });
    });

    test("a message in its place stays if it's refused, to retry or delete", async () => {
      await act(async () => outbox.forgetStory(story.id as never));
      await tap("bubble-client1");
      const said = () => alert.mock.lastCall![1];
      expect(said()).toContain("To bob: “Nice!”");
      deliver.mockRejectedValueOnce(new ConvexError("Nope."));
      await press("Send as message");
      expect(find("bubble-client1")).toBe(null);
      expect(shown()).toContain("Nice!");
      await tap("bubble-client2");
      expect(said()).toBe("Nope.\n\nTo bob: “Nice!”");
      expect(options()).toEqual(["Cancel", "Delete", "Try again"]);
      await press("Try again");
      expect(deliver.mock.calls.map(([{ clientId }]) => clientId)).toEqual([
        "client1",
        "client2",
        "client2",
      ]);
      expect(shown()).toBe("");
    });

    test("isn't sent as a message under a name that's out of date", async () => {
      await act(async () => outbox.forgetStory(story.id as never));
      findRecipient.mockResolvedValue({ status: "unknown" });
      await tap("bubble-client1");
      await press("Send as message");
      expect(alert.mock.lastCall![1]).toContain("couldn’t check who that is");
      const person = { ...bob, username: "bobby" };
      findRecipient.mockResolvedValue({ status: "known", person, canSend });
      await press("Try again");
      expect(alert.mock.lastCall![0]).toBe("Send to bobby as a message?");
      expect(deliver).toHaveBeenCalledTimes(1);
      await press("Send");
      expect(deliver.mock.lastCall![0]).toMatchObject({ to: bob.id });
      expect(deliver).toHaveBeenCalledTimes(2);
    });

    describe.each(["ios", "android"])("on %s", (os) => {
      beforeEach(() => void (phoneOs.OS = os));
      const ids = () => deliver.mock.calls.map(([{ clientId }]) => clientId);
      const known = (username: string, canSend = true) =>
        findRecipient.mockResolvedValue({
          status: "known",
          person: { ...bob, username },
          canSend,
        });
      const title = () => alert.mock.lastCall![0];
      const said = () => alert.mock.lastCall![1];

      // Every way to send one that waits. Only one without its story is new.
      describe.each([
        ["a reply", "Try again", "reply", "client1", "client1"],
        ["a reply without its story", "Send as message", "message", "client1", "client2"],
        ["a refused message", "Try again", "message", "client2", "client2"],
      ])("%s", (what, option, kind, waiting, next) => {
        let before: string[];
        const start = async () => {
          await tap(`bubble-${waiting}`);
          await press(option);
        };
        const isKept = () => {
          expect(ids()).toEqual(before);
          expect(find(`bubble-${waiting}`)!.textContent).toContain("Nice!");
          expect(shown()).toContain("Not sent. Tap for options.");
        };
        beforeEach(async () => {
          if (what !== "a reply")
            await act(async () => outbox.forgetStory(story.id as never));
          if (what === "a refused message") {
            deliver.mockRejectedValueOnce(new ConvexError("Nope."));
            await tap("bubble-client1");
            await press("Send as message");
          }
          before = ids();
          findRecipient.mockClear();
        });

        test("goes to the account by its ID, under the name that's shown", async () => {
          await start();
          expect(findRecipient.mock.calls).toEqual([[bob.id]]);
          expect(ids()).toEqual([...before, next]);
          const message = deliver.mock.lastCall![0];
          expect(message).toMatchObject({ to: bob.id, text: "Nice!" });
          expect(message.storyId).toBe(kind === "reply" ? story.id : undefined);
          expect(shown()).toBe("");
        });

        test("is asked about under a new name, again if that changes too", async () => {
          known("bobby");
          await start();
          expect(title()).toBe(`Send to bobby as a ${kind}?`);
          expect(said()).toContain(
            "You wrote this to bob, whose username is now bobby.",
          );
          known("rob");
          await press("Send");
          expect(title()).toBe(`Send to rob as a ${kind}?`);
          isKept();
          await press("Cancel");
          isKept();
          await start();
          await press("Send");
          expect(ids()).toEqual([...before, next]);
          expect(deliver.mock.lastCall![0].to).toBe(bob.id);
        });

        test("is kept offline, until it could be checked", async () => {
          findRecipient.mockResolvedValue({ status: "unknown" });
          await start();
          expect(said()).toContain("couldn’t check who that is");
          await press("Cancel");
          isKept();
          await start();
          known("bob");
          await press("Try again");
          expect(ids()).toEqual([...before, next]);
        });

        test("is kept if the account is gone", async () => {
          findRecipient.mockResolvedValue({ status: "gone" });
          await start();
          expect(said()).toContain("no longer available");
          expect(options()).toEqual(["OK"]);
          await press("OK");
          isKept();
        });

        // A refused one was told so already, and the server decides again.
        if (what !== "a refused message")
          test("is kept if they no longer follow each other", async () => {
            known("bob", false);
            await start();
            expect(said()).toContain("once you both follow each other");
            await press("OK");
            isKept();
          });
      });
    });

    test("offers no retry once its story is over by the phone's clock", async () => {
      const over = { ...story, id: "story2", expiresAt: Date.now() - 60_000 };
      deliver.mockRejectedValueOnce(new ConvexError("Too fast."));
      await act(async () => outbox.reply(bob, over as never, "Late"));
      expect(find("replied-story-story2")).toBe(null);
      await tap("bubble-client2");
      expect(options()).toEqual(["Cancel", "Delete", "Send as message"]);
    });

    test("has nothing to offer but deleting without following", async () => {
      await act(async () => {
        canSend = false;
        outbox.forgetStory(story.id as never);
      });
      await tap("bubble-client1");
      expect(options()).toEqual(["Cancel", "Delete"]);
      await press("Delete");
      expect(shown()).toBe("");
    });
  });
});

describe("a shared post", () => {
  const original = {
    id: "post1",
    author: { username: "cat" },
    photo: "/photos/m1/full",
    caption: "Sunset",
  };
  const row = (extra: object) => ({
    id: "m1",
    outgoing: false,
    text: "Shared a post",
    photos: [],
    batch: false,
    createdAt: 1000,
    post: original,
    ...extra,
  });

  test("shows the original's author, photo and caption, and opens it", async () => {
    await receive([row({})]);
    const card = find("shared-post-post1")!;
    expect(card.textContent).toContain("cat");
    expect(card.textContent).toContain("Sunset");
    // Its own photo, not one of the chat.
    expect(card.querySelector("img")!.getAttribute("alt")).toBe(original.photo);
    expect(shown()).not.toContain("Shared a post");
    await tap("shared-post-post1");
    expect(navigate).toHaveBeenCalledWith({
      pathname: "/post/[id]",
      params: { id: "post1" },
    });
  });

  test("becomes unavailable when the original goes, and opens nothing", async () => {
    await receive([row({})]);
    await receive([row({ post: null })]);
    expect(shown()).toContain("Post unavailable");
    expect(shown()).not.toMatch(/cat|Sunset|Shared a post/);
    expect(document.querySelector("img")).toBe(null);
    await tap("post-unavailable");
    expect(navigate).not.toHaveBeenCalled();
  });

  test.each([original, null])("can be deleted like any message", async (post) => {
    await receive([row({ outgoing: true, clientId: "c1", post })]);
    await hold(post ? "shared-post-post1" : "bubble-c1");
    await press("Delete for me");
    expect(remove).toHaveBeenCalledWith({ id: "m1", scope: "me" });
  });

  test("a text that says the same stays a text", async () => {
    await receive([row({ post: undefined })]);
    expect(shown()).toContain("Shared a post");
  });

  describe("on its way", () => {
    let outbox!: ReturnType<typeof useOutbox>;
    const seeOutbox = (now: typeof outbox) => void (outbox = now);
    function Outbox() {
      seeOutbox(useOutbox());
      return null;
    }
    const redraw = () =>
      act(async () =>
        root.render(
          <OutboxProvider>
            <Outbox />
            <ChatScreen />
          </OutboxProvider>,
        ),
      );
    const post = {
      ...original,
      author: { ...original.author, bio: "", displayName: "" },
    } as unknown as Post;
    const bob = { id: "b0b0b0b0b0b0b0b0b0", username: "bob" } as Profile;
    const options = () => buttons().map(({ text }) => text);

    beforeEach(async () => {
      await redraw();
      deliver.mockRejectedValue(new Error("offline"));
      await act(async () => void outbox.share(bob, post));
    });

    test("it's in the chat, and can be sent again or deleted", async () => {
      expect(shown()).toContain("Sunset");
      expect(shown()).toContain("Not sent. Tap for options.");
      await tap("shared-post-post1");
      expect(navigate).not.toHaveBeenCalled();
      await press("Try again");
      expect(
        deliver.mock.calls.map(([{ clientId, postId }]) => [clientId, postId]),
      ).toEqual([
        ["client1", "post1"],
        ["client1", "post1"],
      ]);
      await tap("shared-post-post1");
      await press("Delete");
      expect(shown()).toBe("");
    });

    test("one whose original is gone shows nothing of it, and can only be deleted", async () => {
      await act(async () => outbox.forgetPost("post1" as never));
      expect(shown()).toContain("Post unavailable");
      expect(shown()).not.toMatch(/cat|Sunset/);
      expect(document.querySelector("img")).toBe(null);
      await tap("bubble-client1");
      expect(options()).toEqual(["Cancel", "Delete"]);
      await press("Delete");
      expect(shown()).toBe("");
    });

    test("without following each other it can't be sent again, until they do", async () => {
      canSend = false;
      await redraw();
      await tap("shared-post-post1");
      expect(options()).toEqual(["Cancel", "Delete"]);
      canSend = true;
      await redraw();
      await tap("shared-post-post1");
      expect(options()).toContain("Try again");
    });
  });
});

describe.each(["ios", "android"])("reacting to a message on %s", (os) => {
  const none = { mine: null, theirs: null };
  const text = {
    id: "m1",
    outgoing: false,
    text: "hi",
    createdAt: 1,
    photos: [],
    reactions: none,
  };
  const post = { id: "post1", author: { username: "cat" }, photo: "/p", caption: "" };
  const pill = (key = "m1") => find(`reactions-${key}`);
  /** The choices by name, with the current one marked. */
  const choices = () =>
    [...document.querySelectorAll('[data-testid="modal"] [data-testid^="react-"]')].map(
      (one) =>
        one.textContent + (one.getAttribute("aria-selected") === "true" ? "*" : ""),
    );
  async function choose(testID: string) {
    await tap(testID);
    if (find("modal-gone")) await tap("modal-gone");
  }
  const options = () => buttons().map(({ text }) => text);
  const all = ["❤️", "👍", "👎", "😂", "😮", "😢", "😡"];
  const hint = (testID = "bubble-m1") =>
    find(testID)!.getAttribute("aria-description");
  /** With a reaction of mine, and maybe one of theirs. */
  const reacted = (mine: string | null, theirs: string | null = null) => ({
    ...text,
    reactions: { mine, theirs },
  });
  beforeEach(() => void (phoneOs.OS = os));

  test.each([
    ["a text", {}, "bubble-m1"],
    ["a photo", { text: "", photos: grid(0) }, "chat-photo-m1"],
    ["one of several photos", { photos: grid(0, 1) }, "chat-photo-m1-1"],
    ["a shared post", { text: "Shared a post", post }, "shared-post-post1"],
    [
      "a shared video",
      { text: "Shared a post", post: { ...post, video: { path: "/v", duration: 3 } } },
      "shared-post-post1",
    ],
    ["a post that's gone", { text: "Shared a post", post: null }, "bubble-m1"],
    ["my own", { outgoing: true, clientId: "k1" }, "bubble-k1"],
  ])("%s offers all seven when it's held", async (_, extra, held) => {
    await receive([{ ...text, ...extra }]);
    await hold(held);
    expect(choices()).toEqual(all);
    expect(alert).not.toHaveBeenCalled();
    await choose("react-thumbs-up");
    expect(react.mock.calls).toEqual([[{ id: "m1", emoji: "👍" }]]);
    expect(find("modal")).toBe(null);
  });

  test("shows it at once, and the current one can be changed or taken back", async () => {
    react.mockReturnValue(new Promise(() => {}));
    unreact.mockReturnValue(new Promise(() => {}));
    await receive([text]);
    expect(pill()).toBe(null);
    await hold("bubble-m1");
    await choose("react-heart");
    expect(pill()!.textContent).toBe("❤️");
    await hold("bubble-m1");
    expect(choices()[0]).toBe("❤️*");
    await choose("react-sad");
    expect(pill()!.textContent).toBe("😢");
    await hold("bubble-m1");
    expect(find("react-sad")!.getAttribute("aria-label")).toBe("Remove sad reaction");
    await choose("react-sad");
    expect(pill()).toBe(null);
    expect(react.mock.calls.map(([{ emoji }]) => emoji)).toEqual(["❤️", "😢"]);
    expect(unreact.mock.calls).toEqual([[{ id: "m1", emoji: "😢" }]]);
  });

  test("taking back one that's saved shows at once too", async () => {
    unreact.mockReturnValue(new Promise(() => {}));
    await receive([reacted("❤️", "😂")]);
    await hold("bubble-m1");
    await choose("react-heart");
    expect(pill()!.textContent).toBe("😂");
  });

  test("only the first of two quick taps counts", async () => {
    await receive([text]);
    await hold("bubble-m1");
    await act(async () => {
      const [heart, angry] = [find("react-heart")!, find("react-angry")!];
      heart.click();
      heart.click();
      angry.click();
    });
    if (os === "ios") await tap("modal-gone");
    expect(react.mock.calls).toEqual([[{ id: "m1", emoji: "❤️" }]]);
  });

  test("one that fails goes back to what it was, and says so", async () => {
    react.mockRejectedValueOnce(new ConvexError("Nope."));
    await receive([{ ...text, reactions: { mine: "😮", theirs: null } }]);
    await hold("bubble-m1");
    await choose("react-angry");
    expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
      "Couldn’t update your reaction",
      "Nope.",
    ]);
    expect(pill()!.textContent).toBe("😮");
  });

  test("shows the other member's as it comes and goes, next to mine", async () => {
    const before = { ...text, reactions: { mine: "👍", theirs: null } };
    await receive([before]);
    const status = shown()!.replace("👍", "");
    await receive([{ ...before, reactions: { mine: "👍", theirs: "😂" } }]);
    expect(pill()!.textContent).toBe("👍😂");
    expect(pill()!.getAttribute("aria-label")).toBe(
      "You reacted with thumbs up, bob reacted with laughing",
    );
    expect(find("bubble-m1")!.getAttribute("aria-label")).toMatch(
      /^bob: hi, .+, You reacted with thumbs up, bob reacted with laughing$/,
    );
    await receive([{ ...before, reactions: { mine: "👍", theirs: "👍" } }]);
    expect(pill()!.textContent).toBe("👍2");
    await receive([text]);
    expect(pill()).toBe(null);
    // The time is where it was.
    expect(shown()).toBe(status);
  });

  test("deleting is one step further, and works as before", async () => {
    await receive([{ ...text, outgoing: true, clientId: "k1" }]);
    expect(find("bubble-k1")!.getAttribute("aria-description")).toBe(
      "Touch and hold to react or delete",
    );
    await hold("bubble-k1");
    expect(menuOptions()).toEqual(["Delete message", "Cancel"]);
    await choose("menu-delete");
    expect(alert.mock.lastCall![0]).toBe("Delete message?");
    expect(options()).toEqual(["Cancel", "Delete for me", "Delete for everyone"]);
    await press("Delete for me");
    expect(remove.mock.calls).toEqual([[{ id: "m1", scope: "me" }]]);
    expect(react).not.toHaveBeenCalled();
  });

  test("a photo of several keeps its menu, and the last of them its dialog", async () => {
    await receive([{ ...text, photos: grid(0, 1) }]);
    await hold("chat-photo-m1-1");
    expect(menuOptions()).toEqual([
      "Save this photo",
      "Save all 2 photos",
      "Delete this photo",
      "Delete all 2 photos",
      "Cancel",
    ]);
    await choose("menu-cancel");
    await receive([{ ...text, batch: true, photos: grid(1) }]);
    await hold("chat-photo-m1-1");
    expect(menuOptions()).toEqual(["Delete photo", "Cancel"]);
    await choose("menu-delete");
    expect(options()).toEqual(["Cancel", "Whole message", "This photo"]);
  });

  test("closing the menu changes nothing", async () => {
    await receive([text]);
    await hold("bubble-m1");
    await choose("menu-outside");
    expect(react).not.toHaveBeenCalled();
    expect(pill()).toBe(null);
  });

  test("once they can't message each other, mine can only be taken back", async () => {
    canSend = false;
    await receive([text]);
    await hold("bubble-m1");
    expect(find("modal")).toBe(null);
    expect(alert.mock.lastCall![0]).toBe("Delete message?");
    await receive([{ ...text, reactions: { mine: "😡", theirs: "❤️" } }]);
    await hold("bubble-m1");
    expect(choices()).toEqual(["😡*"]);
    await choose("react-angry");
    expect(unreact.mock.calls).toEqual([[{ id: "m1", emoji: "😡" }]]);
    expect(react).not.toHaveBeenCalled();
  });

  test("thumbs down is called that, and can be taken back like the others", async () => {
    await receive([text]);
    await hold("bubble-m1");
    expect(find("react-thumbs-down")!.getAttribute("aria-label")).toBe(
      "React with thumbs down",
    );
    await choose("react-thumbs-down");
    expect(react.mock.calls).toEqual([[{ id: "m1", emoji: "👎" }]]);
    await receive([reacted("👎", "👎")]);
    expect(pill()!.textContent).toBe("👎2");
    expect(pill()!.getAttribute("aria-label")).toBe(
      "You reacted with thumbs down, bob reacted with thumbs down",
    );
    await hold("bubble-m1");
    expect(choices()[2]).toBe("👎*");
    expect(find("react-thumbs-down")!.getAttribute("aria-label")).toBe(
      "Remove thumbs down reaction",
    );
    await choose("react-thumbs-down");
    expect(unreact.mock.calls).toEqual([[{ id: "m1", emoji: "👎" }]]);
  });

  describe("while the menu is open", () => {
    test("it follows a reaction that's changed on another phone", async () => {
      await receive([reacted("👍")]);
      await hold("bubble-m1");
      expect(choices()[1]).toBe("👍*");
      await receive([reacted("😡")]);
      expect(choices()).toEqual([...all.slice(0, -1), "😡*"]);
      // What was "remove" a moment ago adds it now.
      await choose("react-thumbs-up");
      expect(unreact).not.toHaveBeenCalled();
      expect(react.mock.calls).toEqual([[{ id: "m1", emoji: "👍" }]]);
    });

    test("a tap that came just before such a change only removes what it was on", async () => {
      await receive([reacted("👍")]);
      await hold("bubble-m1");
      await tap("react-thumbs-up");
      await receive([reacted("😡")]);
      // On iOS it's only carried out now.
      if (os === "ios") await tap("modal-gone");
      expect(unreact.mock.calls).toEqual([[{ id: "m1", emoji: "👍" }]]);
      expect(react).not.toHaveBeenCalled();
      expect(pill()!.textContent).toBe("😡");
    });

    test("a change that fails is undone in it too", async () => {
      let fail = (_: Error) => {};
      react.mockReturnValueOnce(new Promise((_, no) => (fail = no)));
      await receive([reacted("👍")]);
      await hold("bubble-m1");
      await choose("react-heart");
      await hold("bubble-m1");
      expect(choices().slice(0, 2)).toEqual(["❤️*", "👍"]);
      await act(async () => fail(new ConvexError("Nope.")));
      expect(choices().slice(0, 2)).toEqual(["❤️", "👍*"]);
      await choose("react-thumbs-up");
      expect(unreact.mock.calls).toEqual([[{ id: "m1", emoji: "👍" }]]);
    });

    test("an unfollow leaves only mine to take back, and following again the rest", async () => {
      await receive([reacted("😢", "❤️")]);
      await hold("bubble-m1");
      expect(choices()).toHaveLength(7);
      canSend = false;
      await render();
      expect(choices()).toEqual(["😢*"]);
      expect(menuOptions()).toEqual(["Delete message", "Cancel"]);
      canSend = true;
      await render();
      expect(choices()).toHaveLength(7);
      canSend = false;
      await render();
      await choose("react-sad");
      expect(unreact.mock.calls).toEqual([[{ id: "m1", emoji: "😢" }]]);
    });

    test("an unfollow without one leaves deleting", async () => {
      await receive([text]);
      await hold("bubble-m1");
      canSend = false;
      await render();
      expect(choices()).toEqual([]);
      await choose("menu-delete");
      expect(alert.mock.lastCall![0]).toBe("Delete message?");
    });

    test.each([
      ["the message", {}, "bubble-m1", []],
      [
        "the photo",
        { photos: grid(0, 1, 2) },
        "chat-photo-m1-1",
        [{ ...text, photos: grid(0, 2) }],
      ],
    ])("it closes once %s is gone, and stays closed", async (_, extra, held, left) => {
      const before = { ...text, ...extra };
      await receive([before]);
      await hold(held);
      expect(find("modal")).not.toBe(null);
      await receive(left);
      expect(find("modal")).toBe(null);
      if (os === "ios") await tap("modal-gone");
      await receive([before]);
      expect(find("modal")).toBe(null);
      for (const call of [react, unreact, remove, removePhoto, alert])
        expect(call).not.toHaveBeenCalled();
      // And it can be opened again.
      await hold(held);
      expect(choices()).toEqual(all);
    });

    test("another message changes nothing in it", async () => {
      await receive([text]);
      await hold("bubble-m1");
      await receive([{ ...text, id: "m2", createdAt: 2 }, text]);
      await choose("react-heart");
      expect(react.mock.calls).toEqual([[{ id: "m1", emoji: "❤️" }]]);
    });

    test("it counts the photos that are left", async () => {
      await receive([{ ...text, photos: grid(0, 1, 2) }]);
      await hold("chat-photo-m1-1");
      await receive([{ ...text, photos: grid(0, 1) }]);
      expect(menuOptions()).toContain("Save all 2 photos");
      await receive([{ ...text, batch: true, photos: grid(1) }]);
      expect(menuOptions()).toEqual(["Delete photo", "Cancel"]);
      await choose("menu-cancel");
    });
  });

  test("the hint says what holding it can do with mine, also after an unfollow", async () => {
    const photos = [{ ...reacted("👍"), id: "m2", createdAt: 2, photos: grid(0, 1) }];
    const hints = async (mine: string | null) => {
      await receive([{ ...photos[0], reactions: { mine, theirs: "❤️" } }, reacted(mine, "❤️")]);
      return [hint(), hint("chat-photo-m2")];
    };
    const start = "Touch and hold to";
    expect(await hints(null)).toEqual([
      `${start} react or delete`,
      `${start} react, save or delete`,
    ]);
    expect(await hints("👍")).toEqual([
      `${start} change or remove your reaction, or delete`,
      `${start} change or remove your reaction, save or delete`,
    ]);
    canSend = false;
    expect(await hints("👍")).toEqual([
      `${start} remove your reaction, or delete`,
      `${start} remove your reaction, save or delete`,
    ]);
    expect(await hints(null)).toEqual([
      `${start} delete`,
      `${start} save or delete`,
    ]);
  });

  test("a backend from before them leaves holding as it was", async () => {
    await receive([{ ...text, reactions: undefined }]);
    expect(find("bubble-m1")!.getAttribute("aria-description")).toBe(
      "Touch and hold to delete",
    );
    await hold("bubble-m1");
    expect(find("modal")).toBe(null);
    expect(alert.mock.lastCall![0]).toBe("Delete message?");
  });

  test("isn't offered while the message is being sent", async () => {
    deliver.mockImplementationOnce(forever);
    await write("hello");
    await hold("bubble-client1");
    expect(find("modal")).toBe(null);
  });
});
