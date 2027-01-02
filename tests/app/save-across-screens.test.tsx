// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ChatScreen from "@/app/chat/[id]";
import ChatPhotoViewer from "@/app/chat-photo";
import { OutboxProvider } from "@/chat/Outbox";
import type { Photo } from "@/photos/picker";
import { phone, photo, resetPhone } from "./phone";

/**
 * Saving chat photos from the chat and the full-screen viewer, with everything
 * in between that's ours. Only the phone and the server are stand-ins.
 */
const bob = "b0b0b0b0b0b0b0b0b0";
const os = vi.hoisted(() => ({ OS: "ios", Version: 36 }));

/** The phone's dialogs, the one on top last. Android only has room for one. */
let dialogs: Dialog[] = [];
type Dialog = {
  title: string;
  buttons: { text: string; onPress?: () => void }[];
  onDismiss?: () => void;
};
const app = vi.hoisted(() => ({
  currentState: "active",
  listeners: new Set<(state: string) => void>(),
  addEventListener: (_: string, listener: (state: string) => void) => {
    app.listeners.add(listener);
    return { remove: () => void app.listeners.delete(listener) };
  },
}));
function openDialog(
  title: string,
  _?: string,
  buttons: Dialog["buttons"] = [{ text: "OK" }],
  options: { onDismiss?: () => void } = {},
) {
  const dialog = { title, buttons, onDismiss: options.onDismiss };
  if (os.OS !== "android") return void dialogs.push(dialog);
  // Without an app on screen it's lost.
  if (app.currentState !== "active") return;
  const [replaced] = dialogs;
  dialogs = [dialog];
  replaced?.onDismiss?.();
}
const dialog = () => dialogs.at(-1)?.title;

/** The chat's messages, newest first. The server has no other photos. */
let rows: Row[] = [];
type Row = {
  id: string;
  clientId?: string;
  outgoing: boolean;
  text: string;
  createdAt: number;
  photos: { position: number; ratio: number }[];
};
const hasPhoto = (url: string) => {
  const [, , , , id, , position] = url.split("/");
  return rows.some(
    (row) =>
      row.id === id && row.photos.some((one) => one.position === Number(position)),
  );
};
const deliver = vi.fn();
vi.mock("@/Notice", () => ({ useNotice: () => () => {} }));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(mutation) === "messages:send" ? deliver : async () => null,
  useQuery: () => ({ person: { id: bob, username: "bob" }, canSend: true, unread: 0 }),
  usePaginatedQuery: (_: unknown, args: { direction?: string }) => ({
    results: args.direction === "newer" ? [] : rows,
    status: "Exhausted",
    loadMore: () => {},
  }),
}));
vi.mock("@/feed/use-photo-upload", () => ({
  usePhotoUpload: () => ({ send: async () => "media", verify: async () => null }),
}));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({ viewer: { username: "ana" }, takeRecovered: () => {} }),
}));
vi.mock("@/session/ConvexSession", () => {
  const session = {
    userId: "u1",
    signal: new AbortController().signal,
    photoToken: { peek: () => "t", get: async () => "t" },
  };
  return { useSessionState: () => session };
});
vi.mock("@/config", () => ({ config: { convexSiteUrl: "https://site" } }));
let picked: Photo[] = [];
vi.mock("@/photos/picker", () => ({ pickPhotos: async () => picked }));
vi.mock("@/photos/MemberPhoto", () => ({ useMemberPhoto: () => ({}) }));
vi.mock("@/feed/open-profile", () => ({ openProfile: () => {} }));
vi.mock("@/feed/PhotoViewer", () => ({
  PhotoViewer: ({ onSave, isSaving }: { onSave?: () => void; isSaving: boolean }) => (
    <button data-testid="save-photo" disabled={isSaving} onClick={onSave} />
  ),
}));
vi.mock("expo-file-system", async () => (await import("./phone")).fileSystem);
/** Adds a photo to the gallery: a file, or a copy of what was downloaded. */
const create = vi.fn();
vi.mock("expo-media-library", () => ({
  requestPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  Asset: { create: (uri: string) => create(phone.files.get(uri)!.text) },
}));
let ids = 0;
vi.mock("expo-crypto", () => ({ randomUUID: () => `client${++ids}` }));
vi.mock("expo-image", () => ({
  Image: Object.assign(() => null, { clearMemoryCache: async () => true }),
}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
let params: Record<string, string> = {};
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => params,
  useIsFocused: () => true,
  router: { navigate: () => {}, canGoBack: () => true, back: () => {} },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => children,
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
vi.mock("react-native", async () =>
  (await import("./react-native")).reactNative({
    alert: (...args) => openDialog(...(args as Parameters<typeof openDialog>)),
    platform: os,
    appState: app,
  }),
);

let root: { render: (node: ReactNode) => void; unmount: () => void };
const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const tap = (testID: string) => act(async () => find(testID)!.click());
/** Presses a button of the dialog on top, which closes it. */
const press = (text: string) =>
  act(async () => {
    const { buttons } = dialogs.pop()!;
    buttons.find((one) => one.text === text)!.onPress?.();
  });
const render = (screen: ReactNode) =>
  act(async () => root.render(<OutboxProvider>{screen}</OutboxProvider>));
let visits = 0;
const openChat = () => {
  params = { id: bob };
  // A new one each time, as after going back.
  return render(<ChatScreen key={++visits} />);
};
const openPhoto = (message: string, position: number) => {
  params = { chat: bob, message, position: String(position) };
  return render(<ChatPhotoViewer key={++visits} />);
};
const leave = () => render(null);
async function choose(photo: string, action: "save-one" | "save-all") {
  await act(async () => {
    find(photo)!.dispatchEvent(new Event("contextmenu", { bubbles: true }));
  });
  await tap(`menu-${action}`);
  if (find("modal-gone")) await tap("modal-gone");
}
/** Holds up the next photo to reach the gallery. */
function holdUp() {
  let end = (_?: Error) => {};
  create.mockReturnValueOnce(
    new Promise<void>((done, fail) => {
      end = (error) => (error ? fail(error) : done());
    }),
  );
  return (error?: Error) => act(async () => end(error));
}
const row = (id: string, ...positions: number[]): Row => ({
  id,
  outgoing: false,
  text: "",
  createdAt: Number(id.slice(1)),
  photos: positions.map((position) => ({ position, ratio: 1 })),
});
const m1 = "m10000000000000001";
const m2 = "m20000000000000002";
const saved = () => create.mock.calls.map(([what]) => what);
const from = (id: string, position: number) => `${id}/${position}`;
/** What's below a message: the time, or how far saving it is. */
const status = (id: string) => find(`bubble-${id}`)!.parentElement!.textContent!;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  resetPhone();
  os.OS = "ios";
  app.currentState = "active";
  dialogs = [];
  rows = [row(m2, 0, 1), row(m1, 0, 1, 2)];
  create.mockReset().mockResolvedValue(undefined);
  deliver.mockReset().mockResolvedValue("m30000000000000003");
  phone.download.mockImplementation(async (url: string, to: { uri: string }) => {
    if (!hasPhoto(url)) throw new Error("response has status 404");
    const [, , , , id, , position] = url.split("/");
    phone.files.set(to.uri, { text: `${id}/${position}`, modifiedAt: 0 });
  });
  vi.stubGlobal("fetch", async (url: string) => {
    const ok = hasPhoto(url);
    return { ok, status: ok ? 200 : 404 };
  });
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  // Nothing stays open or under way for the next test.
  await act(async () => root.unmount());
  while (dialogs.length) {
    const { buttons } = dialogs.pop()!;
    await act(async () => buttons[0].onPress?.());
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(["ios", "android"])("on %s", (OS) => {
  beforeEach(() => void (os.OS = OS));

  describe("a photo of mine that's deleted while others are saved", () => {
    const sent = "m30000000000000003";
    /** Sends three, whose files stay on this phone, and starts saving them. */
    async function start() {
      picked = ["a", "b", "c"].map((name) => photo(name));
      await openChat();
      await tap("chat-gallery");
      await tap("chat-send");
      const { clientId } = deliver.mock.lastCall![0];
      rows = [{ ...row(sent, 0, 1, 2), outgoing: true, clientId }];
      await openChat();
      const finish = holdUp();
      await choose(`chat-photo-${sent}`, "save-all");
      expect(saved()).toEqual(["a"]);
      const deleteLast = () => {
        rows = [{ ...rows[0], photos: rows[0].photos.slice(0, 2) }];
      };
      return { finish, deleteLast };
    }

    test("isn't saved after leaving the chat and coming back", async () => {
      const { finish, deleteLast } = await start();
      await leave();
      await openChat();
      deleteLast();
      await openChat();
      await finish();
      expect(saved()).toEqual(["a", "b"]);
      expect(dialog()).toBe("2 of 3 photos saved");
    });

    test("isn't saved while no chat is open to notice", async () => {
      const { finish, deleteLast } = await start();
      await leave();
      deleteLast();
      await finish();
      expect(saved()).toEqual(["a", "b"]);
    });

    test("and the others still come from this phone", async () => {
      const { finish } = await start();
      await leave();
      await finish();
      expect(saved()).toEqual(["a", "b", "c"]);
      expect(phone.download).not.toHaveBeenCalled();
    });
  });

  describe("the same photo from two places", () => {
    test("isn't saved from the viewer while the chat is saving it", async () => {
      await openChat();
      const finish = holdUp();
      await choose(`chat-photo-${m1}`, "save-all");
      await openPhoto(m1, 1);
      await tap("save-photo");
      if (dialog() === "Save this photo?") await press("Save");
      await finish();
      expect(saved()).toEqual([0, 1, 2].map((n) => from(m1, n)));
    });

    test("isn't saved from the chat while the viewer is saving it", async () => {
      await openPhoto(m1, 1);
      const finish = holdUp();
      await tap("save-photo");
      await press("Save");
      await openChat();
      await choose(`chat-photo-${m1}-1`, "save-one");
      expect(saved()).toEqual([from(m1, 1)]);
      expect(dialog()).toBe("Still saving this photo");
      await press("OK");
      await finish();
      expect(dialog()).toBe("Photo saved");
      // On purpose, once it's there.
      await press("OK");
      await choose(`chat-photo-${m1}-1`, "save-one");
      expect(saved()).toEqual([from(m1, 1), from(m1, 1)]);
    });

    test("is saved once if all are saved while the viewer is saving it", async () => {
      await openPhoto(m1, 1);
      const finish = holdUp();
      await tap("save-photo");
      await press("Save");
      await openChat();
      await choose(`chat-photo-${m1}`, "save-all");
      await finish();
      expect(saved().sort()).toEqual([0, 1, 2].map((n) => from(m1, n)));
    });
  });

  test("another message's photos don't wait", async () => {
    await openChat();
    const finish = holdUp();
    await choose(`chat-photo-${m1}`, "save-all");
    await choose(`chat-photo-${m2}`, "save-all");
    expect(saved()).toEqual([from(m1, 0), from(m2, 0), from(m2, 1)]);
    expect(dialog()).toBe("2 photos saved");
    await press("OK");
    await finish();
    expect(dialog()).toBe("3 photos saved");
  });

  describe("the note that a photo is being saved", () => {
    test("is below its message, also after leaving and coming back", async () => {
      await openChat();
      const finish = holdUp();
      await choose(`chat-photo-${m1}-1`, "save-one");
      await leave();
      await openChat();
      expect(status(m1)).toContain("Saving photo…");
      expect(status(m2)).not.toContain("Saving");
      await finish();
      expect(status(m1)).not.toContain("Saving");
    });

    test("is there when it was started in the viewer", async () => {
      await openPhoto(m2, 1);
      const finish = holdUp();
      await tap("save-photo");
      await press("Save");
      await openChat();
      expect(status(m2)).toContain("Saving photo…");
      expect(status(m1)).not.toContain("Saving");
      await finish();
      expect(status(m2)).not.toContain("Saving");
    });

    test("belongs to each of two, and goes when that one ends", async () => {
      await openChat();
      const [finishFirst, finishSecond] = [holdUp(), holdUp()];
      await choose(`chat-photo-${m1}-1`, "save-one");
      await choose(`chat-photo-${m2}`, "save-one");
      expect(status(m1)).toContain("Saving photo…");
      expect(status(m2)).toContain("Saving photo…");
      await finishFirst();
      expect(status(m1)).not.toContain("Saving");
      expect(status(m2)).toContain("Saving photo…");
      await finishSecond();
      expect(status(m2)).not.toContain("Saving");
    });

    test("doesn't change when a second save is refused", async () => {
      await openChat();
      const finish = holdUp();
      await choose(`chat-photo-${m1}`, "save-all");
      await choose(`chat-photo-${m1}-1`, "save-one");
      expect(status(m1)).toContain("Saving photo 1 of 3…");
      await finish();
    });
  });

  describe("trying the failed ones again", () => {
    /** Saves m1, whose photo 1 can't be saved, up to its last photo. */
    async function startFailing() {
      await openChat();
      create
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("No space"));
      const finish = holdUp();
      await choose(`chat-photo-${m1}`, "save-all");
      return finish;
    }
    async function retry() {
      expect(dialog()).toBe("2 of 3 photos saved");
      create.mockClear();
      await press("Try again");
      expect(saved()).toEqual([from(m1, 1)]);
    }

    test("is still offered after another save ends", async () => {
      const finishAll = await startFailing();
      const finishOne = holdUp();
      await choose(`chat-photo-${m2}`, "save-one");
      await finishAll();
      await finishOne();
      // iOS has the newest on top.
      if (OS === "ios") await press("OK");
      await retry();
    });

    test("is offered after another save's message is closed", async () => {
      const finishAll = await startFailing();
      await choose(`chat-photo-${m2}`, "save-one");
      expect(dialog()).toBe("Photo saved");
      await finishAll();
      if (OS === "android") {
        expect(dialog()).toBe("Photo saved");
        await press("OK");
      }
      await retry();
    });

    test("is offered once the app is back on screen", async () => {
      const finishAll = await startFailing();
      app.currentState = "background";
      await finishAll();
      app.currentState = "active";
      await act(async () => {
        for (const listener of [...app.listeners]) listener("active");
      });
      await retry();
    });
  });
});
