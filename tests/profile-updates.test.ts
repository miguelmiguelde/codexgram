import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { FunctionArgs } from "convex/server";
import { api } from "../convex/_generated/api";
import { backend } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Changes = FunctionArgs<typeof api.profiles.update>;
const start = {
  username: "ana",
  displayName: "Ana",
  bio: "Hello",
  interests: ["coffee"],
};
async function setup() {
  const s = backend();
  const [ana, ben] = [await s.join("ana"), await s.join("ben")];
  const save = (changes: Changes) =>
    ana.as.mutation(api.profiles.update, changes);
  const mine = async () => (await ana.as.query(api.profiles.me))!;
  await save({ ...start, avatarMediaId: await ana.upload("avatar") });
  const { avatar } = await mine();
  expect(avatar).toBeTruthy();
  return { ...s, ana, ben, save, mine, avatar };
}

const changes: Changes[] = [
  { username: "ana_new" },
  { displayName: "Ana New" },
  { bio: "New bio" },
  { interests: ["travel", "tea"] },
];

test.each(changes)("%o changes nothing else", async (change) => {
  const { save, mine, avatar } = await setup();
  await save(change);
  expect(await mine()).toMatchObject({ ...start, avatar, ...change });
});

test.each(
  changes.flatMap((one) =>
    changes.filter((other) => other !== one).map((other) => [one, other]),
  ),
)("%o and then %o are both kept", async (one, other) => {
  const { save, mine, avatar } = await setup();
  await save(one);
  await save(other);
  expect(await mine()).toMatchObject({ ...start, avatar, ...one, ...other });
});

test("changes to different fields at the same time are all kept", async () => {
  const { ana, save, mine, avatar } = await setup();
  const avatarMediaId = await ana.upload("avatar");
  await Promise.all([...changes, { avatarMediaId }].map(save));
  const now = await mine();
  expect(now).toMatchObject(Object.assign({}, ...changes));
  expect(now.avatar).toContain(avatarMediaId);
  expect(now.avatar).not.toBe(avatar);
});

test("people are found by the latest of both names", async () => {
  const { ben, save } = await setup();
  await save({ username: "zelda" });
  await save({ displayName: "Quentin" });
  for (const term of ["zelda", "quentin"])
    expect(
      (await ben.as.query(api.profiles.search, { term })).map(
        (one) => one.username,
      ),
    ).toEqual(["zelda"]);
});

test("the bio and interests can be cleared, and nothing at all changed", async () => {
  const { save, mine, avatar } = await setup();
  await save({});
  expect(await mine()).toMatchObject({ ...start, avatar });
  await save({ bio: "" });
  expect(await mine()).toMatchObject({ ...start, avatar, bio: "" });
  await save({ interests: [] });
  expect(await mine()).toMatchObject({
    ...start,
    avatar,
    bio: "",
    interests: [],
  });
});

test.each<[string, Changes, string]>([
  ["no username", { username: " " }, "Usernames use"],
  ["a username with spaces", { username: "a b" }, "Usernames use"],
  ["someone else's username", { username: "BEN" }, "already taken"],
  ["no display name", { displayName: " " }, "display name"],
  ["a long display name", { displayName: "x".repeat(33) }, "display name"],
  ["a long bio", { bio: "x".repeat(151) }, "150"],
])("%s is refused, with everything sent with it", async (_, bad, message) => {
  const { save, mine } = await setup();
  await expect(save({ interests: ["tea"], ...bad })).rejects.toThrow(message);
  expect(await mine()).toMatchObject(start);
});

test("a change of one field also needs a member, and is only theirs", async () => {
  const { t, ben, save } = await setup();
  for (const change of [{}, ...changes])
    await expect(t.mutation(api.profiles.update, change)).rejects.toThrow(
      "Sign in",
    );
  await save({ bio: "Mine" });
  expect((await ben.as.query(api.profiles.me))!.bio).toBe("");
});

test("an app from before this can still save everything at once", async () => {
  const { save, mine, avatar } = await setup();
  await save({ username: "ana3", displayName: "Ana C", bio: "" });
  expect(await mine()).toMatchObject({
    username: "ana3",
    displayName: "Ana C",
    bio: "",
    interests: ["coffee"],
    avatar,
    savesChanges: true,
  });
});
