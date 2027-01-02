import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { useFindRecipient } from "@/chat/recipient";
import type { Id } from "../../convex/_generated/dataModel";

const session = vi.hoisted(() => ({
  photoToken: { peek: vi.fn(), get: vi.fn() },
}));
vi.mock("@/session/ConvexSession", () => ({ useSessionState: () => session }));
vi.mock("@/config", () => ({
  config: { convexUrl: "https://test-name-123.convex.cloud" },
}));
const id = "ben" as Id<"profiles">;
const person = { id, username: "benny" };
const request = vi.fn();
const answer = (value: unknown) =>
  new Response(JSON.stringify({ status: "success", value, logLines: [] }));
// It's no component, but the hook has no state of its own.
// eslint-disable-next-line react-hooks/rules-of-hooks
const find = () => useFindRecipient()(id);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request);
  request.mockReset();
  session.photoToken.peek.mockReset().mockReturnValue("old");
  session.photoToken.get.mockReset().mockResolvedValue("new");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("asks the server by ID, as this member, each time", async () => {
  request.mockImplementation(async () =>
    answer({ person, canSend: true, unread: 0 }),
  );
  const known = { status: "known", person, canSend: true };
  expect(await find()).toEqual(known);
  expect(await find()).toEqual(known);
  expect(request).toHaveBeenCalledTimes(2);
  const [url, { headers, body }] = request.mock.calls[0];
  expect(url).toBe("https://test-name-123.convex.cloud/api/query");
  expect(headers.Authorization).toBe("Bearer old");
  // A query that every backend with messages has.
  expect(JSON.parse(body)).toMatchObject({
    path: "messages:thread",
    args: [{ profileId: "ben" }],
  });
});

test("an account that's not there any more isn't the same as no answer", async () => {
  request.mockImplementation(async () => answer(null));
  expect(await find()).toEqual({ status: "gone" });
  request.mockRejectedValue(new TypeError("offline"));
  expect(await find()).toEqual({ status: "unknown" });
});

test("a token that's refused is replaced once", async () => {
  request
    .mockResolvedValueOnce(new Response("no", { status: 401 }))
    .mockResolvedValueOnce(answer({ person, canSend: false, unread: 0 }));
  expect(await find()).toMatchObject({ status: "known", canSend: false });
  expect(session.photoToken.get.mock.calls).toEqual([[true]]);
  expect(request.mock.calls[1][1].headers.Authorization).toBe("Bearer new");
});

test("without a token nobody is asked, as the answer would be wrong", async () => {
  session.photoToken.peek.mockReturnValue(undefined);
  session.photoToken.get.mockResolvedValue(null);
  expect(await find()).toEqual({ status: "unknown" });
  expect(request).not.toHaveBeenCalled();
});

test("it isn't waited for forever", async () => {
  request.mockReturnValue(new Promise(() => {}));
  const found = find();
  await vi.advanceTimersByTimeAsync(6000);
  expect(await found).toEqual({ status: "unknown" });
});
