// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forgetAlerts } from "@/alert";
import PostDetail from "@/app/post/[id]";
import { OutboxProvider, useOutbox } from "@/chat/Outbox";
import { homeLayout } from "@/feed/home-layout";
import { LikesProvider } from "@/feed/Likes";
import { PostCard } from "@/feed/PostCard";
import type { Post } from "@/feed/posts";
import { SavesProvider } from "@/feed/Saves";
import type { Photo } from "@/photos/picker";
import { NoticeProvider } from "@/Notice";
import { fitActions, compactCount } from "@/feed/action-row";
import { ShareProvider } from "@/share/Share";
import { UnsentShares } from "@/share/UnsentShares";
import type { Id } from "../../convex/_generated/dataModel";

const written: Post = {
  id: "p1" as Id<"posts">,
  author: {
    id: "a1" as Id<"profiles">,
    username: "cat",
    displayName: "Cat",
    bio: "",
    own: false,
    following: true,
  },
  photo: "/photos/m1/full",
  thumbnail: "/photos/m1/thumbnail",
  ratio: 1,
  measured: true,
  caption: "Hello",
  createdAt: Date.now(),
  likes: 2,
  liked: false,
  saved: false,
  comments: 3,
};
let post: Post;
/** What the server says about the post on its own. Null once it's deleted. */
let live: Post | null;
/** Whether the two follow each other. */
let canSend = true;
let screen = { width: 402, height: 874, fontScale: 1 };
const person = (id: string, username: string) => ({
  ...written.author,
  id,
  username,
  displayName: "",
});
let contacts = {
  results: [] as object[],
  status: "Exhausted",
  loadMore: vi.fn(),
};
const save = vi.fn();
const deliver = vi.fn();
const upload = vi.fn();
const alert = vi.fn();
const announce = vi.fn();
/** Given the outbox each time it changes. */
const seeOutbox = vi.fn<(outbox: ReturnType<typeof useOutbox>) => void>();
const outbox = () => seeOutbox.mock.lastCall![0];

vi.mock("@/chat/use-confirmed-send", () => ({
  useConfirmedSend: () => () => {},
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: (query: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(query) === "messages:thread" ? { canSend } : live,
  usePaginatedQuery: (query: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(query) === "messages:contacts"
      ? contacts
      : { results: [], status: "Exhausted", loadMore: () => {} },
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    ({ "saves:set": save, "messages:send": deliver })[
      getFunctionName(mutation)
    ] ?? (async () => null),
}));
vi.mock("react-native", async () => {
  const native = (await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
    announce: (text) => announce(text),
    window: () => screen,
  });
  type List = Parameters<typeof native.FlatList>[0];
  return {
    ...native,
    FlatList: ({
      ListEmptyComponent,
      ...props
    }: List & { ListEmptyComponent: ReactNode }) =>
      props.data.length ? <native.FlatList {...props} /> : ListEmptyComponent,
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  const fade = { duration: () => fade };
  return { default: { View }, FadeIn: fade, FadeOut: fade };
});
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "p1p1p1p1p1p1p1p1p1" }),
  router: {},
}));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
let ids = 0;
vi.mock("expo-crypto", () => ({ randomUUID: () => `client${++ids}` }));
vi.mock("@/feed/use-photo-upload", () => ({
  usePhotoUpload: () => ({ send: upload, verify: async () => null }),
}));
vi.mock("@/feed/FeedSession", () => ({
  useFeedSession: () => ({
    me: { id: "me" },
    viewer: { username: "ana" },
    tiles: { results: [] },
  }),
}));
vi.mock("@/photos/MemberPhoto", () => ({
  MemberPhoto: ({ source }: { source: string }) => <img alt={source} />,
}));
vi.mock("@/feed/ProfilePager", () => ({ ProfilePager: () => null }));
vi.mock("@/feed/ProfileRow", () => ({ Avatar: () => null }));
vi.mock("@/feed/PostPhoto", () => ({ PostPhoto: () => null }));
vi.mock("@/feed/Follows", () => ({ FollowButton: () => null }));
vi.mock("@/feed/CommentComposer", () => ({ CommentComposer: () => null }));
vi.mock("@/feed/CommentRow", () => ({
  CommentMenu: () => null,
  CommentRow: () => null,
}));
vi.mock("@/feed/CommentThread", () => ({
  CommentThread: () => null,
  EarlierButton: () => null,
}));
vi.mock("@/feed/open-profile", () => ({ openProfile: () => {} }));

function Outbox() {
  seeOutbox(useOutbox());
  return null;
}
const Card = () => (
  <PostCard
    post={post}
    now={0}
    layout={{ ...homeLayout(402), viewport: 690 }}
    onProfile={() => {}}
    onComments={() => {}}
    onMore={() => {}}
  />
);

let root: { render: (node: ReactNode) => void; unmount: () => void };
const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const tap = (testID: string) => act(async () => find(testID)!.click());
const render = (page: ReactNode) =>
  act(async () =>
    root.render(
      <NoticeProvider>
        <SavesProvider>
          <LikesProvider>
            <OutboxProvider>
              <Outbox />
              <ShareProvider>{page}</ShareProvider>
              <UnsentShares scale={1} />
            </OutboxProvider>
          </LikesProvider>
        </SavesProvider>
      </NoticeProvider>,
    ),
  );
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  post = live = written;
  canSend = true;
  screen = { width: 402, height: 874, fontScale: 1 };
  ids = 0;
  contacts = {
    results: [person("b1", "ben"), person("d1", "dan")],
    status: "Exhausted",
    loadMore: vi.fn(),
  };
  save.mockReset().mockResolvedValue(null);
  deliver.mockReset().mockResolvedValue("message");
  upload.mockReset().mockResolvedValue("media");
  alert.mockReset();
  announce.mockReset();
  forgetAlerts();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe.each([
  ["Home", () => <Card />, "", ["like-p1", "comment-p1"]],
  [
    "the Post screen",
    () => <PostDetail />,
    "detail-",
    ["detail-like-p1", "detail-comments"],
  ],
] as const)("in %s", (_, screen, prefix, before) => {
  const shareId = `${prefix}share-p1`;
  const saveId = `${prefix}save-p1`;
  /** What the picture says, by whether a tap saves or removes it. */
  const taps = () => save.mock.calls.map(([{ saved }]) => saved);

  test("the airplane follows the comments, and the bookmark is last", async () => {
    await render(screen());
    const row = find(shareId)!.parentElement!;
    expect(
      [...row.children].map((one) => one.getAttribute("data-testid")),
    ).toEqual([...before, shareId, saveId]);
  });

  test("a backend from before them shows neither", async () => {
    post = live = { ...written, saved: undefined as never };
    await render(screen());
    expect(find(before[1])).not.toBe(null);
    expect(find(shareId)).toBe(null);
    expect(find(saveId)).toBe(null);
  });

  test("tapping saves, and tapping again removes it", async () => {
    await render(screen());
    await tap(saveId);
    expect(save).toHaveBeenLastCalledWith({ postId: "p1", saved: true });
    post = live = { ...written, saved: true };
    await render(screen());
    await tap(saveId);
    expect(save).toHaveBeenLastCalledWith({ postId: "p1", saved: false });
  });

  test("quick taps each ask for the opposite of the one before", async () => {
    save.mockReturnValue(new Promise(() => {}));
    await render(screen());
    // All before anything is drawn again.
    await act(async () => {
      for (let i = 0; i < 3; i++) find(saveId)!.click();
    });
    expect(taps()).toEqual([true, false, true]);
  });

  test("one that fails says so, and the next tap tries again", async () => {
    save.mockRejectedValueOnce(
      new ConvexError("This post is no longer available."),
    );
    await render(screen());
    await tap(saveId);
    expect(alert.mock.calls[0].slice(0, 2)).toEqual([
      "Couldn’t update your saved posts",
      "This post is no longer available.",
    ]);
    await tap(saveId);
    expect(taps()).toEqual([true, true]);
  });

  test("the airplane opens the people to send it to", async () => {
    await render(screen());
    expect(find("modal")).toBe(null);
    await tap(shareId);
    expect(find("share-to-b1")!.textContent).toBe("Send");
    // Nothing is sent by opening or closing it.
    for (const close of ["share-close", "share-backdrop", "modal-back"]) {
      await tap(close);
      expect(find("modal")).toBe(null);
      await tap(shareId);
    }
    expect(deliver).not.toHaveBeenCalled();
  });
});

describe("sending a post", () => {
  const button = (id = "b1") => find(`share-to-${id}`)!.textContent;
  const open = async () => {
    await render(<Card />);
    await tap("share-p1");
  };

  test("waits for people to load, then says if there are none", async () => {
    contacts = { ...contacts, results: [], status: "CanLoadMore" };
    await open();
    expect(contacts.loadMore).toHaveBeenCalledWith(100);
    expect(find("modal")!.textContent).not.toContain("No one to send this to");
    contacts = { ...contacts, status: "Exhausted" };
    await render(<Card />);
    expect(find("modal")!.textContent).toContain("No one to send this to yet");
  });

  test("shows it on its way, then sent, to that person only", async () => {
    const sending = deferred();
    deliver.mockReturnValueOnce(sending.promise);
    await open();
    await tap("share-to-b1");
    expect(button()).toBe("Sending…");
    expect(button("d1")).toBe("Send");
    expect(deliver).toHaveBeenCalledWith({
      clientId: "client1",
      to: "b1",
      text: "",
      mediaIds: [],
      postId: "p1",
    });
    await act(async () => sending.resolve("message"));
    expect(button()).toBe("Sent");
    await tap("share-to-b1");
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
    await tap("share-to-d1");
    expect(deliver.mock.lastCall![0]).toMatchObject({ to: "d1" });
  });

  test("quick taps send it once", async () => {
    deliver.mockReturnValue(new Promise(() => {}));
    await open();
    await act(async () => {
      for (let i = 0; i < 4; i++) find("share-to-b1")!.click();
    });
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  test("a failure says why, and trying again sends the same message", async () => {
    deliver.mockRejectedValueOnce(
      new ConvexError("You’re doing that too often."),
    );
    await open();
    await tap("share-to-b1");
    expect(button()).toBe("Try again");
    expect(find("modal")!.textContent).toContain(
      "Not sent. You’re doing that too often.",
    );
    // Also after closing it and coming back.
    await tap("share-close");
    await tap("share-p1");
    expect(button()).toBe("Try again");
    await tap("share-to-b1");
    expect(button()).toBe("Sent");
    const sent = deliver.mock.calls.map(([{ clientId }]) => clientId);
    expect(sent).toEqual(["client1", "client1"]);
  });

  test("closing it doesn't stop what's on its way", async () => {
    const sending = deferred();
    deliver.mockReturnValueOnce(sending.promise);
    await open();
    await tap("share-to-b1");
    await tap("share-close");
    await tap("share-p1");
    expect(button()).toBe("Sending…");
    await act(async () => sending.resolve("message"));
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(outbox().items).toEqual([]);
  });

  test("behind photos that are uploading, it can be cancelled", async () => {
    const uploading = deferred();
    upload.mockReturnValueOnce(uploading.promise);
    await open();
    const photo = { uri: "file:///a.jpg", width: 3, height: 2 } as Photo;
    await act(async () => {
      outbox().send("b1" as Id<"profiles">, "photo", [photo]);
    });
    await tap("share-to-b1");
    expect(button()).toBe("Cancel");
    await tap("share-to-b1");
    expect(button()).toBe("Send");
    await act(async () => uploading.resolve("media"));
    // Only the photo went, as before.
    expect(deliver.mock.calls.map(([{ text }]) => text)).toEqual(["photo"]);
    expect(deliver.mock.calls[0][0]).not.toHaveProperty("postId");
  });

  test("one that arrives after closing and opening again is Sent, and stays so", async () => {
    const sending = deferred();
    deliver.mockReturnValueOnce(sending.promise);
    await open();
    await tap("share-to-b1");
    await tap("share-close");
    await tap("share-p1");
    expect(button()).toBe("Sending…");
    await act(async () => sending.resolve("message"));
    expect(button()).toBe("Sent");
    await tap("share-to-b1");
    // Whatever asks for it.
    await act(
      async () => void outbox().share(person("b1", "ben") as never, post),
    );
    await tap("share-close");
    await tap("share-p1");
    expect(button()).toBe("Sent");
    expect(button("d1")).toBe("Send");
    expect(deliver).toHaveBeenCalledTimes(1);
    // Another post can still go to the same person.
    await act(
      async () =>
        void outbox().share(person("b1", "ben") as never, {
          ...written,
          id: "p2" as Id<"posts">,
        }),
    );
    expect(deliver.mock.lastCall![0]).toMatchObject({ postId: "p2" });
  });

  const unfollowed = new ConvexError(
    "You can message each other once you both follow each other.",
  );
  /** Ben stops following before it arrives. */
  async function unfollow(sending: ReturnType<typeof deferred>) {
    canSend = false;
    contacts = { ...contacts, results: [person("d1", "dan")] };
    await act(async () => sending.reject(unfollowed));
  }

  test("without a connection, opening it again shows who it's on its way to", async () => {
    deliver.mockReturnValue(new Promise(() => {}));
    await open();
    await tap("share-to-b1");
    await tap("share-close");
    contacts = { ...contacts, results: [], status: "LoadingFirstPage" };
    await render(<Card />);
    await tap("share-p1");
    expect(button()).toBe("Sending…");
    expect(find("share-to-d1")).toBe(null);
  });

  test("someone who unfollows meanwhile stays listed, to discard it", async () => {
    const sending = deferred();
    deliver.mockReturnValueOnce(sending.promise);
    await open();
    await tap("share-to-b1");
    await unfollow(sending);
    expect(find("modal")!.textContent).toContain("once you both follow");
    // It would only fail again.
    expect(find("share-to-b1")).toBe(null);
    // Also in a sheet that's opened later.
    await tap("share-close");
    await tap("share-p1");
    await tap("share-discard-b1");
    expect(find("modal")!.textContent).not.toContain("ben");
    expect(outbox().items).toEqual([]);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  test("a first message that fails behind a closed sheet is said and kept in Messages", async () => {
    const sending = deferred();
    deliver.mockReturnValueOnce(sending.promise);
    await open();
    await tap("share-to-b1");
    await tap("share-close");
    await unfollow(sending);
    expect(find("notice")!.textContent).toBe(
      "Post not sent to ben. See Messages.",
    );
    const row = find("unsent-client1")!;
    expect(row.textContent).toContain("Post not sent to ben");
    expect(row.textContent).toContain("once you both follow each other");
    expect(find("unsent-retry-client1")).toBe(null);
    // Once they follow each other again, the same message can go.
    canSend = true;
    await render(<Card />);
    await tap("unsent-retry-client1");
    expect(deliver.mock.calls.map(([{ clientId }]) => clientId)).toEqual([
      "client1",
      "client1",
    ]);
    expect(find("unsent-client1")).toBe(null);
  });

  test("a failure in an open sheet isn't said twice", async () => {
    deliver.mockRejectedValueOnce(new Error("offline"));
    await open();
    await tap("share-to-b1");
    await tap("share-close");
    expect(find("notice")).toBe(null);
    await tap("unsent-discard-client1");
    expect(find("unsent-client1")).toBe(null);
  });

  const other = (id: string, values: Partial<Post> = {}): Post => ({
    ...written,
    id: id as Id<"posts">,
    ...values,
  });
  const ben = person("b1", "ben") as unknown as Post["author"];
  /** Shares it from elsewhere than the sheet. */
  const share = (post: Post, to = ben) =>
    act(async () => void outbox().share(to, post));
  const label = (testID: string) => find(testID)!.getAttribute("aria-label");
  const notices = () => announce.mock.calls.map(([text]) => text);

  test("failed ones to the same person show and say which post each is", async () => {
    deliver.mockRejectedValue(new Error("offline"));
    await render(<Card />);
    await share(written);
    await share(
      other("p2", {
        author: { ...written.author, username: "dog" },
        photo: "/photos/m2/full",
        caption: "",
      }),
    );
    const [first, second] = ["client1", "client2"].map((id) =>
      find(`unsent-${id}`)!,
    );
    expect(first.textContent).toContain("catHello");
    expect(first.querySelector("img")!.alt).toBe("/photos/m1/full");
    expect(second.textContent).toContain("dog");
    expect(second.querySelector("img")!.alt).toBe("/photos/m2/full");
    expect(label("unsent-retry-client1")).toBe(
      "Try again, post by cat, “Hello”, to ben",
    );
    expect(label("unsent-discard-client1")).toBe(
      "Discard, post by cat, “Hello”, to ben",
    );
    expect(label("unsent-discard-client2")).toBe(
      "Discard, post by dog, to ben",
    );
    // Each button is about its own.
    await tap("unsent-discard-client2");
    expect(outbox().items.map(({ clientId }) => clientId)).toEqual(["client1"]);
  });

  test("failed ones that read the same are numbered", async () => {
    deliver.mockRejectedValue(new Error("offline"));
    await render(<Card />);
    // Only different where the label has already been cut short.
    const long = "a".repeat(90);
    await share(other("p1", { caption: `${long}1` }));
    await share(other("p2", { caption: `${long}2` }));
    const labels = () =>
      [...document.querySelectorAll('[data-testid^="unsent-discard-"]')].map(
        (one) => one.getAttribute("aria-label"),
      );
    const name = `Discard, post by cat, “${"a".repeat(80)}…”, to ben`;
    expect(labels()).toEqual([`${name}, 1 of 2`, `${name}, 2 of 2`]);
    // Once they're gone, nothing of them is left to tell them apart by.
    live = null;
    await render(<Card />);
    expect(labels()).toEqual([
      "Discard, unavailable post to ben, 1 of 2",
      "Discard, unavailable post to ben, 2 of 2",
    ]);
    const row = find("unsent-client1")!;
    expect(row.textContent).not.toMatch(/cat|aaa/);
    expect(row.querySelector("img")).toBe(null);
    await tap("unsent-discard-client1");
    expect(labels()).toEqual(["Discard, unavailable post to ben"]);
  });

  test("another post's failure waits until the sheet is closed, and is said once", async () => {
    const sending = deferred();
    deliver.mockReturnValueOnce(sending.promise);
    await render(<Card />);
    await share(other("p2"));
    await tap("share-p1");
    await act(async () => sending.reject(new Error("offline")));
    // The sheet would cover it.
    expect(find("notice")).toBe(null);
    await tap("share-close");
    expect(find("notice")!.textContent).toBe(
      "Post not sent to ben. See Messages.",
    );
    await tap("share-p1");
    await tap("share-close");
    expect(notices()).toEqual(["Post not sent to ben. See Messages."]);
    // Failing once more is news again.
    deliver.mockRejectedValueOnce(new Error("offline"));
    await tap("unsent-retry-client1");
    expect(notices()).toHaveLength(2);
  });

  test("closing the sheet only tells of other posts that are still unsent", async () => {
    const [toBen, toDan] = [deferred(), deferred()];
    deliver
      .mockReturnValueOnce(toBen.promise)
      .mockReturnValueOnce(toDan.promise)
      .mockRejectedValueOnce(new Error("offline"));
    await render(<Card />);
    await share(other("p2"));
    await share(other("p3"), person("d1", "dan") as never);
    await tap("share-p1");
    await act(async () => {
      toBen.reject(new Error("offline"));
      toDan.reject(new Error("offline"));
    });
    // The sheet shows this one itself.
    await tap("share-to-b1");
    expect(button()).toBe("Try again");
    await act(async () => outbox().discard("client1"));
    await tap("share-close");
    expect(notices()).toEqual(["Post not sent to dan. See Messages."]);
  });

  test("several that failed meanwhile are told of together", async () => {
    const sending = [deferred(), deferred()];
    for (const { promise } of sending) deliver.mockReturnValueOnce(promise);
    await render(<Card />);
    await share(other("p2"));
    await share(other("p3"), person("d1", "dan") as never);
    await tap("share-p1");
    for (const { reject } of sending)
      await act(async () => reject(new Error("offline")));
    await tap("share-close");
    expect(notices()).toEqual(["Posts not sent to 2 people. See Messages."]);
  });

  test.each([
    [402, 1, false],
    [320, 1, false],
    [402, 3.1, true],
    [320, 2, true],
    [280, 2, true],
  ])(
    "at %i points and %fx text a name shows whole, button below: %s",
    async (width, fontScale, below) => {
      screen = { width, height: 800, fontScale };
      const names = ["the_real_photographer_1", "the_real_photographer_2"];
      contacts = {
        ...contacts,
        results: names.map((name, i) => person(`b${i + 1}`, name)),
      };
      await open();
      names.forEach((name, i) => {
        const shown = find(`share-name-b${i + 1}`)!;
        expect(shown.textContent).toBe(name);
        expect(shown.hasAttribute("data-lines")).toBe(false);
        const column = shown.parentElement!;
        expect(column.contains(find(`share-to-b${i + 1}`))).toBe(below);
        expect(label(`share-to-b${i + 1}`)).toBe(`Send, ${name}`);
      });
      await tap("share-to-b2");
      expect(deliver).toHaveBeenCalledWith(
        expect.objectContaining({ to: "b2" }),
      );
      expect(button("b2")).toBe("Sent");
    },
  );

  test("a post that goes before it's delivered leaves nothing to show or retry", async () => {
    deliver.mockRejectedValueOnce(new Error("offline"));
    await open();
    await tap("share-to-b1");
    expect(button()).toBe("Try again");
    live = null;
    await render(<Card />);
    expect(outbox().items[0].share!.preview).toBe(null);
    expect(JSON.stringify(outbox().items)).not.toMatch(
      /Hello|photos\/m1|"cat"/,
    );
    expect(find("share-gone")).not.toBe(null);
    expect(find("share-to-b1")).toBe(null);
    // Nor can it be sent to anyone else.
    await tap("share-to-d1");
    await tap("share-close");
    const row = find("unsent-client1")!;
    expect(row.textContent).toContain("Post unavailable, not sent to ben");
    expect(find("unsent-retry-client1")).toBe(null);
    await act(async () => void outbox().retry("client1"));
    expect(deliver).toHaveBeenCalledTimes(1);
    await tap("unsent-discard-client1");
    expect(outbox().items).toEqual([]);
  });

  test("a post that goes while it waits for photos is never sent", async () => {
    const uploading = deferred();
    upload.mockReturnValueOnce(uploading.promise);
    await open();
    const photo = { uri: "file:///a.jpg", width: 3, height: 2 } as Photo;
    await act(async () => {
      outbox().send("b1" as Id<"profiles">, "photo", [photo]);
    });
    await tap("share-to-b1");
    live = null;
    await render(<Card />);
    expect(find("modal")!.textContent).toContain("no longer available");
    await act(async () => uploading.resolve("media"));
    expect(deliver.mock.calls.map(([{ text }]) => text)).toEqual(["photo"]);
    expect(outbox().items).toMatchObject([
      { error: "This post is no longer available." },
    ]);
  });

  test("a post that goes while it's being delivered may still have arrived", async () => {
    const sending = deferred();
    deliver.mockReturnValueOnce(sending.promise);
    await open();
    await tap("share-to-b1");
    live = null;
    await render(<Card />);
    expect(button()).toBe("Sending…");
    await act(async () => sending.resolve("message"));
    expect(button()).toBe("Sent");
  });
});

describe("the word about a bookmark", () => {
  const notice = () => find("notice")?.textContent;
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

  test("comes once it's saved or removed, is read out, and goes by itself", async () => {
    const saving = deferred();
    save.mockReturnValueOnce(saving.promise);
    await render(<Card />);
    await tap("save-p1");
    expect(notice()).toBe(undefined);
    await act(async () => saving.resolve(null));
    expect(notice()).toBe("Post saved");
    expect(announce.mock.calls).toEqual([["Post saved"]]);
    await wait(2000);
    expect(notice()).toBe("Post saved");
    await wait(1000);
    expect(notice()).toBe(undefined);

    post = { ...written, saved: true };
    await render(<Card />);
    await tap("save-p1");
    expect(notice()).toBe("Post removed from saved");
  });

  test("isn't there after a failure, nor what an earlier tap said", async () => {
    await render(<Card />);
    await tap("save-p1");
    expect(notice()).toBe("Post saved");
    save.mockRejectedValueOnce(new Error("offline"));
    await tap("save-p1");
    expect(notice()).toBe(undefined);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  test("comes once for quick taps, about the last one", async () => {
    const saves = [deferred(), deferred(), deferred()];
    for (const { promise } of saves) save.mockReturnValueOnce(promise);
    await render(<Card />);
    await act(async () => {
      for (let i = 0; i < 3; i++) find("save-p1")!.click();
    });
    await act(async () => saves[0].resolve(null));
    await act(async () => saves[1].resolve(null));
    expect(notice()).toBe(undefined);
    await act(async () => saves[2].resolve(null));
    expect(notice()).toBe("Post saved");
    expect(document.querySelectorAll('[data-testid="notice"]')).toHaveLength(1);
    expect(announce.mock.calls).toEqual([["Post saved"]]);
  });

  test("a newer one gets its whole time", async () => {
    await render(<Card />);
    await tap("save-p1");
    await wait(2000);
    save.mockResolvedValueOnce(null);
    post = { ...written, saved: true };
    await render(<Card />);
    await tap("save-p1");
    await wait(2000);
    expect(notice()).toBe("Post removed from saved");
    await wait(1000);
    expect(notice()).toBe(undefined);
  });
});

describe("the action row", () => {
  test("counts are shortened to at most four characters, never rounded up", () => {
    for (const [count, label] of [
      [0, "0"],
      [999, "999"],
      [1000, "1K"],
      [1999, "1.9K"],
      [12_345, "12K"],
      [999_999, "999K"],
      [1_250_000, "1.2M"],
      [4_000_000_000, "4B"],
    ] as const)
      expect(compactCount(count)).toBe(label);
  });

  /** As on the Post screen. */
  const fit = (window: number, fontScale: number, counts: number[]) => {
    const row = {
      width: window - 34,
      fixed: 121,
      gap: 26,
      smallestGap: 14,
      fontSize: 17,
      fontScale,
      counts,
    };
    const { gap, label, textScale } = fitActions(row);
    const text = counts.map(label).join("").length * 17 * 0.68;
    return {
      gap,
      label,
      textScale,
      left: row.width - row.fixed - 3 * gap - text * (textScale ?? fontScale),
    };
  };

  test.each([
    [402, 1, [12, 3]],
    [411, 1.3, [1234, 56]],
    [320, 1, [12, 3]],
  ])("on %i points at %s it's as designed", (window, scale, counts) => {
    const { gap, label, textScale } = fit(window, scale, counts);
    expect(gap).toBe(26);
    expect(label(1234)).toBe("1234");
    expect(textScale).toBe(undefined);
  });

  test("every button fits on narrow phones, up to the largest text", () => {
    for (const window of [280, 320, 344, 360, 411])
      for (const scale of [1, 1.3, 2, 3.12])
        for (const counts of [
          [0, 0],
          [87, 4],
          [9999, 9999],
          [123_456, 98_765],
          [999_999_999, 999_999_999],
        ]) {
          const { left, gap } = fit(window, scale, counts);
          expect(left).toBeGreaterThanOrEqual(-0.001);
          expect(gap).toBeGreaterThanOrEqual(10);
        }
  });

  test.each([
    ["Home", () => <Card />, ""],
    ["the Post screen", () => <PostDetail />, "detail-"],
  ] as const)(
    "in %s it's all there with large text",
    async (_, page, prefix) => {
      screen = { width: 320, height: 640, fontScale: 2 };
      post = live = { ...written, likes: 123_456, comments: 98_765 };
      await render(page());
      const row = find(`${prefix}share-p1`)!.parentElement!;
      expect(row.children).toHaveLength(4);
      expect(row.textContent).toBe("123K98K");
      await tap(`${prefix}save-p1`);
      expect(save).toHaveBeenCalledWith({ postId: "p1", saved: true });
    },
  );
});
