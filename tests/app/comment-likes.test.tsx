// @vitest-environment happy-dom
import { act, useEffect, useState, type ReactNode } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CommentRow } from "@/feed/CommentRow";
import type { Comment } from "@/feed/Comments";
import { LikeButton } from "@/feed/LikeButton";
import { LikesProvider } from "@/feed/Likes";
import type { Id } from "../../convex/_generated/dataModel";

const id = "c1c1c1c1c1c1c1c1c1" as Id<"comments">;
const replyId = "c2c2c2c2c2c2c2c2c2" as Id<"comments">;
const comment = (extra: Partial<Comment> = {}): Comment => ({
  id,
  author: {
    id: "b0b0b0b0b0b0b0b0b0" as Id<"profiles">,
    username: "bob",
    displayName: "Bob",
    bio: "",
    own: true,
    following: false,
  },
  text: "Nice",
  parentId: undefined,
  createdAt: 0,
  likes: 4,
  liked: false,
  ...extra,
});

/** The comments as the server has them. */
let rows: Comment[] = [];
let show: (next: Comment[]) => void;
const publish = (next: Comment[]) => {
  rows = next;
  show(next);
};

/** Requests that the server hasn't answered, in order. */
let waiting: { liked: boolean; accept: () => void; refuse: () => void }[] = [];
const like = vi.fn(
  ({ commentId, liked }: { commentId: string; liked: boolean }) =>
    new Promise<null>((resolve, reject) => {
      waiting.push({
        liked,
        accept: () => {
          publish(
            rows.map((row) =>
              row.id === commentId && row.liked !== liked
                ? { ...row, liked, likes: row.likes + (liked ? 1 : -1) }
                : row,
            ),
          );
          resolve(null);
        },
        refuse: () => reject(new Error("offline")),
      });
    }),
);
const likePost = vi.fn(async () => null);
const answer = (how: "accept" | "refuse") =>
  act(async () => waiting.shift()![how]());

const alert = vi.fn();
const openProfile = vi.fn();
const onReply = vi.fn();
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(mutation) === "likes:setForComment" ? like : likePost,
}));
const platform = vi.hoisted(() => ({ OS: "ios" }));
vi.mock("react-native", async () => ({
  ...(await import("./react-native")).reactNative({
    alert: (...args) => alert(...args),
    platform,
  }),
  BackHandler: {},
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: vi.fn() }));
vi.mock("expo-image", () => ({
  Image: ({ source, style }: { source: string; style: { width: number } }) => (
    <i
      data-kind={/heart-(\w+)\.svg$/.exec(source)?.[1]}
      data-image={style.width}
    />
  ),
}));
vi.mock("expo-symbols", () => ({ SymbolView: () => <i data-kind="outline" /> }));
vi.mock("@/feed/ProfileRow", () => ({ Avatar: () => null }));
vi.mock("@/feed/open-profile", () => ({
  openProfile: (...args: unknown[]) => openProfile(...args),
}));

function Rows() {
  // Like Convex's, these updates are drawn a moment later, not at once.
  const [shown, setShown] = useState(rows);
  useEffect(() => void (show = setShown), []);
  return shown.map((row) => (
    <CommentRow
      key={row.id}
      row={row}
      now={0}
      onReply={onReply}
      onOptions={() => {}}
    />
  ));
}

let root: { render: (node: ReactNode) => void; unmount: () => void };
const find = (testID: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const heart = (of: string = id) => find("like-comment-" + of);
/** What the heart looks like, and the number next to it. */
const shown = (of?: string) => [
  heart(of)!.querySelector("i")!.dataset.kind,
  heart(of)!.textContent,
];
const tap = (element: HTMLElement | null) => act(async () => element!.click());
const open = (extra?: ReactNode) =>
  act(async () =>
    root.render(
      <LikesProvider>
        <Rows />
        {extra}
      </LikesProvider>,
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  platform.OS = "ios";
  waiting = [];
  rows = [comment()];
  for (const mock of [like, likePost, alert, openProfile, onReply])
    mock.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("the heart and count change at once, and stay once it's saved", async () => {
  await open();
  expect(shown()).toEqual(["outline", "4"]);
  await tap(heart());
  expect(like).toHaveBeenCalledWith({ commentId: id, liked: true });
  expect(shown()).toEqual(["filled", "5"]);
  await answer("accept");
  expect(shown()).toEqual(["filled", "5"]);
  await tap(heart());
  expect(shown()).toEqual(["outline", "4"]);
  await answer("accept");
  expect(shown()).toEqual(["outline", "4"]);
});

test("a like that fails is taken back, and the member is told", async () => {
  await open();
  await tap(heart());
  await answer("refuse");
  expect(shown()).toEqual(["outline", "4"]);
  expect(alert.mock.calls[0][0]).toBe("Couldn’t update your like");
  // An unlike too.
  await act(async () => publish([comment({ liked: true })]));
  await tap(heart());
  expect(shown()).toEqual(["outline", "3"]);
  await answer("refuse");
  expect(shown()).toEqual(["filled", "4"]);
});

test("quick taps never flicker back, and end with the last one", async () => {
  await open();
  for (let i = 0; i < 5; i++) await tap(heart());
  expect(waiting.map(({ liked }) => liked)).toEqual([
    true,
    false,
    true,
    false,
    true,
  ]);
  while (waiting.length) {
    expect(shown()).toEqual(["filled", "5"]);
    await answer("accept");
  }
  expect(shown()).toEqual(["filled", "5"]);
  expect(rows[0]).toMatchObject({ likes: 5, liked: true });
});

test("taps that come before the screen is drawn again each count", async () => {
  await open();
  await act(async () => {
    for (let i = 0; i < 3; i++) heart()!.click();
  });
  expect(waiting.map(({ liked }) => liked)).toEqual([true, false, true]);
  while (waiting.length) await answer("accept");
  expect(shown()).toEqual(["filled", "5"]);
  // Starts from what the server has again.
  await act(async () => {
    for (let i = 0; i < 2; i++) heart()!.click();
  });
  expect(waiting.map(({ liked }) => liked)).toEqual([false, true]);
});

test("a tap counts between the server's answer and drawing it", async () => {
  await open();
  await tap(heart());
  await act(async () => {
    waiting.shift()!.accept();
    // Lets the answer arrive, while nothing is drawn yet.
    for (let i = 0; i < 10; i++) await Promise.resolve();
    heart()!.click();
  });
  expect(waiting.map(({ liked }) => liked)).toEqual([false]);
  expect(shown()).toEqual(["outline", "4"]);
  await answer("accept");
  expect(shown()).toEqual(["outline", "4"]);
});

test("a tap right after a like was refused likes it again", async () => {
  await open();
  await act(async () => {
    // The refusal comes before the first tap is drawn.
    heart()!.click();
    waiting.shift()!.refuse();
    await vi.waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    heart()!.click();
  });
  expect(like.mock.calls.map(([args]) => args.liked)).toEqual([true, true]);
  await answer("accept");
  expect(shown()).toEqual(["filled", "5"]);
});

test("if the last of several taps fails, what the server has is shown", async () => {
  await open();
  await tap(heart());
  await tap(heart());
  await answer("accept");
  expect(shown()).toEqual(["outline", "4"]);
  await answer("refuse");
  expect(shown()).toEqual(["filled", "5"]);
});

test("only the last of several taps says that it failed", async () => {
  await open();
  for (let i = 0; i < 3; i++) await tap(heart());
  await answer("refuse");
  await answer("refuse");
  expect(alert).not.toHaveBeenCalled();
  expect(shown()).toEqual(["filled", "5"]);
  await answer("refuse");
  expect(alert).toHaveBeenCalledTimes(1);
  expect(shown()).toEqual(["outline", "4"]);
  // A new tap that fails is news again.
  await tap(heart());
  await answer("refuse");
  expect(alert).toHaveBeenCalledTimes(2);
});

test("a failed tap isn't mentioned once a newer one worked", async () => {
  await open();
  for (let i = 0; i < 3; i++) await tap(heart());
  await answer("accept");
  await answer("refuse");
  await answer("accept");
  expect(alert).not.toHaveBeenCalled();
  expect(shown()).toEqual(["filled", "5"]);
  expect(rows[0]).toMatchObject({ likes: 5, liked: true });
});

test("failures on different comments are each mentioned", async () => {
  rows = [comment(), comment({ id: replyId, parentId: id })];
  await open();
  await tap(heart());
  await tap(heart(replyId));
  await answer("refuse");
  await answer("refuse");
  expect(alert).toHaveBeenCalledTimes(2);
  expect([shown(), shown(replyId)]).toEqual([
    ["outline", "4"],
    ["outline", "4"],
  ]);
});

test("a like that another device took back can be given again", async () => {
  await open();
  await tap(heart());
  await answer("accept");
  expect(shown()).toEqual(["filled", "5"]);
  await act(async () => publish([comment()]));
  expect(shown()).toEqual(["outline", "4"]);
  await tap(heart());
  expect(waiting.map(({ liked }) => liked)).toEqual([true]);
  await answer("accept");
  expect(shown()).toEqual(["filled", "5"]);
});

test("a backend without comment likes shows no heart, and no NaN", async () => {
  const { likes: _likes, liked: _liked, ...old } = comment();
  rows = [old as Comment, { ...old, id: replyId, parentId: id } as Comment];
  await open();
  expect([heart(), heart(replyId)]).toEqual([null, null]);
  expect(document.body.textContent).not.toContain("NaN");
  await tap(find("reply-" + id));
  expect(onReply).toHaveBeenCalledTimes(1);
  // They come once the backend has them, also with none.
  await act(async () => publish([comment({ likes: 0 })]));
  expect(shown()).toEqual(["outline", "0"]);
});

test("Android's empty heart is a picture, which large text can't cut off", async () => {
  platform.OS = "android";
  await open();
  const icon = () => ({ ...heart()!.querySelector("i")!.dataset });
  expect(icon()).toEqual({ kind: "outline", image: "17" });
  await tap(heart());
  expect(icon()).toEqual({ kind: "filled", image: "17" });
});

test("likes from other phones arrive, also while one is being saved", async () => {
  await open();
  await act(async () => publish([comment({ likes: 7 })]));
  expect(shown()).toEqual(["outline", "7"]);
  await tap(heart());
  await act(async () => publish([comment({ likes: 9 })]));
  expect(shown()).toEqual(["filled", "10"]);
  // The same member, on another device.
  await act(async () => publish([comment({ likes: 10, liked: true })]));
  expect(shown()).toEqual(["filled", "10"]);
});

test("a like is still shown after the screen was closed while saving", async () => {
  await open();
  await tap(heart());
  await act(async () => publish([]));
  await act(async () => publish([comment()]));
  expect(shown()).toEqual(["filled", "5"]);
  await answer("accept");
  expect(shown()).toEqual(["filled", "5"]);
});

test("a reply has its own heart, and a deleted comment none", async () => {
  rows = [comment({ text: "" }), comment({ id: replyId, parentId: id, likes: 0 })];
  await open();
  expect(heart()).toBe(null);
  await tap(heart(replyId));
  expect(like).toHaveBeenCalledWith({ commentId: replyId, liked: true });
  expect(shown(replyId)).toEqual(["filled", "1"]);
});

test("reply, profile and options still work, and don't like anything", async () => {
  await open();
  await tap(find("reply-" + id));
  expect(onReply).toHaveBeenCalledTimes(1);
  await tap(find("comment-avatar-" + id));
  expect(openProfile).toHaveBeenCalledTimes(1);
  expect(find("options-" + id)).not.toBe(null);
  expect(like).not.toHaveBeenCalled();
  await tap(heart());
  expect(onReply).toHaveBeenCalledTimes(1);
  expect(openProfile).toHaveBeenCalledTimes(1);
});

test("liking a post still saves it as a post", async () => {
  const post = { id: "p1" as Id<"posts">, likes: 2, liked: false };
  await open(<LikeButton post={post} />);
  await tap(find("detail-like-p1"));
  expect(likePost).toHaveBeenCalledWith({ postId: "p1", liked: true });
  expect(like).not.toHaveBeenCalled();
  expect(shown()).toEqual(["outline", "4"]);
});
