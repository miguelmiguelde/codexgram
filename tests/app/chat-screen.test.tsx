// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ChatScreen from "@/app/chat/[id]";
import { OutboxProvider } from "@/chat/Outbox";
import type { Photo } from "@/photos/picker";
import { ConvexError } from "convex/values";

const chosen = { uri: "file:///a.jpg", width: 3, height: 2 } as Photo;

/** The server and the phone's upload, which each test can hold up. */
const upload = vi.fn();
const verify = vi.fn();
const deliver = vi.fn();
const alert = vi.fn();

vi.mock("@/feed/use-photo-upload", () => ({
  usePhotoUpload: () => ({ send: upload, verify }),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useMutation: () => deliver,
  useQuery: () => ({
    person: { id: "b0b0b0b0b0b0b0b0b0", username: "bob" },
    canSend: true,
    unread: 0,
  }),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
}));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({
    viewer: { username: "ana" },
    takeRecovered: () => {},
  }),
}));
vi.mock("@/session/ConvexSession", () => ({
  useSessionState: () => ({ userId: "u1", photoToken: { peek: () => "t" } }),
}));
vi.mock("@/photos/picker", () => ({
  pickPhoto: async () => chosen,
  takePhoto: async () => chosen,
}));
vi.mock("@/photos/MemberPhoto", () => ({ useMemberPhoto: () => ({}) }));
vi.mock("@/feed/open-profile", () => ({ openProfile: () => {} }));
let ids = 0;
vi.mock("expo-crypto", () => ({ randomUUID: () => `client${++ids}` }));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "b0b0b0b0b0b0b0b0b0" }),
  useIsFocused: () => true,
  router: {},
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
    Text: Box,
    View: Box,
    // Only the innermost one handles a tap, as on a phone.
    Pressable: ({
      children,
      testID,
      onPress,
      disabled,
    }: Props & { onPress?: () => void; disabled?: boolean }) => (
      <div
        data-testid={testID}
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
const history = () => find("chat-history")!.textContent;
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
  const [, , buttons] = alert.mock.lastCall as [
    string,
    string,
    { text: string; onPress: () => void }[],
  ];
  // Not returned, or this would wait for the retry to finish.
  await act(async () => {
    buttons.find(({ text }) => text === option)!.onPress();
  });
}
const forever = () => new Promise<never>(() => {});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  ids = 0;
  upload.mockReset().mockResolvedValue("media");
  verify.mockReset().mockResolvedValue(null);
  deliver.mockReset().mockResolvedValue("message");
  alert.mockReset();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  await act(async () =>
    root.render(
      <OutboxProvider>
        <ChatScreen />
      </OutboxProvider>,
    ),
  );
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
    expect(history()).toContain("Uploading photo…");
    expect(delivered()).toEqual([]);

    await tap("cancel-upload");
    expect(upload.mock.calls[0][3].aborted).toBe(true);
    expect(delivered()).toEqual(["next"]);
    expect(history()).toBe("");
  });

  test("while its upload is being checked sends the message after it", async () => {
    verify.mockImplementationOnce(forever);
    await sendPhoto("stuck");
    await write("next");
    expect(verify).toHaveBeenCalled();
    expect(delivered()).toEqual([]);

    await tap("cancel-upload");
    expect(delivered()).toEqual(["next"]);
    expect(history()).toBe("");
  });

  test.each([
    ["upload", upload],
    ["check", verify],
  ])("while its retry is stuck in the %s sends the message after it", async (_, step) => {
    step.mockRejectedValueOnce(new Error("offline"));
    await sendPhoto("stuck");
    expect(history()).toContain("Not sent. Tap for options.");
    // The dialog has its own way to delete it.
    expect(find("cancel-upload")).toBe(null);

    step.mockImplementationOnce(forever);
    await choose("Try again");
    await write("next");
    expect(step).toHaveBeenCalledTimes(2);
    expect(delivered()).toEqual([]);

    await tap("cancel-upload");
    expect(delivered()).toEqual(["next"]);
    expect(history()).toBe("");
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
    expect(history()).toContain("Sending…");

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
    expect(history()).toContain("Sending…");
    expect(find("cancel-upload")).toBe(null);
  });
});
