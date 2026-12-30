import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { interestKey } from "../convex/model/interests";
import { backend } from "./backend";
import { differentInterests, sameInterests } from "./interests-samples";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup() {
  const s = backend();
  const [ana, ben] = [await s.join("ana"), await s.join("ben")];
  const save = (interests?: string[], bio = "hi") =>
    ana.as.mutation(api.profiles.update, {
      username: "ana",
      displayName: "Ana",
      bio,
      interests,
    });
  const mine = async () => (await ana.as.query(api.profiles.me))!.interests;
  const rows = () =>
    s.t.run((ctx) => ctx.db.query("profileInterests").collect());
  return { ...s, ana, ben, save, mine, rows };
}

test("a profile from before interests has none, and nothing is stored", async () => {
  const { ana, ben, rows } = await setup();
  expect(await ana.as.query(api.profiles.me)).toMatchObject({ interests: [] });
  expect(await ben.as.query(api.profiles.get, { id: ana.id })).toMatchObject({
    username: "ana",
    interests: [],
  });
  expect(await rows()).toEqual([]);
});

test("interests are added, changed and removed, and others see them", async () => {
  const { ana, ben, save, mine, rows } = await setup();
  await save(["photography", "Coffee"]);
  expect(await mine()).toEqual(["photography", "Coffee"]);
  expect(
    (await ben.as.query(api.profiles.get, { id: ana.id }))!.interests,
  ).toEqual(["photography", "Coffee"]);
  await save(["photography", "tea", "travel"]);
  expect(await mine()).toEqual(["photography", "tea", "travel"]);
  expect(await rows()).toHaveLength(1);
  await save([]);
  expect(await mine()).toEqual([]);
  expect(await rows()).toEqual([]);
  // Only ever the member's own.
  expect((await ben.as.query(api.profiles.me))!.interests).toEqual([]);
});

test("an app from before interests leaves them as they are", async () => {
  const { ana, save, mine } = await setup();
  await save(["travel"]);
  await save(undefined, "new bio");
  expect(await mine()).toEqual(["travel"]);
  expect((await ana.as.query(api.profiles.me))!.bio).toBe("new bio");
});

test("they're stored without the # and spaces around them, in any language", async () => {
  const { save, mine } = await setup();
  await save([" #photography ", "café", "写真", "film_35"]);
  expect(await mine()).toEqual(["photography", "café", "写真", "film_35"]);
});

test.each([
  ["a sixth", ["a", "b", "c", "d", "e", "f"], "up to 5"],
  ["the same twice", ["Travel", "#travel"], "already on your list"],
  ["the same, typed another way", ["café", "cafe\u0301"], "already on your"],
  ["two words", ["street food"], "letters, numbers"],
  ["an empty one", ["#"], "letters, numbers"],
  ["only underscores", ["___"], "letters, numbers"],
  ["a link", ["a.com/b"], "letters, numbers"],
  ["one that's too long", ["x".repeat(25)], "24 characters"],
])("%s is refused, and nothing else is saved", async (_, list, message) => {
  const { ana, save, mine } = await setup();
  await save(["coffee"]);
  await expect(save(list, "changed")).rejects.toThrow(message);
  expect(await mine()).toEqual(["coffee"]);
  expect((await ana.as.query(api.profiles.me))!.bio).toBe("hi");
});

test("only members can save them", async () => {
  const { t, rows } = await setup();
  await expect(
    t.mutation(api.profiles.update, {
      username: "x",
      displayName: "X",
      bio: "",
      interests: ["a"],
    }),
  ).rejects.toThrow("Sign in");
  expect(await rows()).toEqual([]);
});

test("saving something else leaves newer interests from another phone", async () => {
  const { save, mine } = await setup();
  await save(["coffee"]);
  await save(["coffee", "travel"]);
  await save(undefined, "changed on the first phone");
  expect(await mine()).toEqual(["coffee", "travel"]);
});

test("five of 24 letters each are stored whole, in any script", async () => {
  const { save, mine } = await setup();
  const long = ["𐐨", "𐐩", "𐐪", "𐐫", "𐐬"].map((letter) => letter.repeat(24));
  await save(long);
  expect(await mine()).toEqual(long);
  await expect(save([long[0] + "𐐨"])).rejects.toThrow("24 characters");
  expect(await mine()).toEqual(long);
});

test.each(sameInterests)("%s and %s are the same", async (one, other) => {
  const { save, mine } = await setup();
  for (const list of [
    [one, other],
    [other, one],
  ])
    await expect(save(list)).rejects.toThrow("already on your list");
  expect(await mine()).toEqual([]);
});

test.each(differentInterests)("%s and %s are different", async (one, other) => {
  const { save, mine } = await setup();
  await save([one, other]);
  expect(await mine()).toEqual([one, other]);
});

test("a sigma's place in a word doesn't matter", () => {
  // Engines lowercase a whole word differently, which this mustn't depend on.
  const lower = vi.spyOn(String.prototype, "toLowerCase");
  interestKey("ΟΔΟΣ");
  expect(
    lower.mock.contexts.every((letter) => String(letter).length === 1),
  ).toBe(true);
  lower.mockRestore();
});
