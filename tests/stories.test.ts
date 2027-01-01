import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { all, backend, page } from "./backend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const HOUR = 60 * 60 * 1000;

async function setup() {
  const all = backend({ transactionLimits: true });
  const { t, files } = all;
  let shares = 0;
  async function join(name: string) {
    const me = await all.join(name);
    const publish = (mediaId: Id<"media">, clientId = `s${++shares}`) =>
      me.as.mutation(api.stories.publish, { mediaId, clientId });
    const open = (authorId: string = me.id) =>
      me.as.query(api.stories.byAuthor, { authorId });
    return {
      ...me,
      publish,
      open,
      /** Publishes a new photo. Returns the story with its photo's ID. */
      async story(clientId?: string) {
        const mediaId = await me.upload();
        vi.advanceTimersByTime(5);
        await publish(mediaId, clientId);
        const { id } = (await open())!.stories.at(-1)!;
        return { id, mediaId, file: `codexgram/${mediaId}` };
      },
      strip: async () => {
        const { own, people } = (await me.as.query(api.stories.strip))!;
        return [
          own,
          ...people.map((one) => [one.profile.username, one.unseen]),
        ];
      },
      view: (id: Id<"stories">) => me.as.mutation(api.stories.view, { id }),
      remove: (id: Id<"stories">) => me.as.mutation(api.stories.remove, { id }),
      like: (id: Id<"stories">, liked = true) =>
        me.as.mutation(api.stories.setLike, { id, liked }),
      /** Of each of a member's stories, whether this one likes it. */
      likes: async (authorId: string) =>
        (await open(authorId))?.stories.map(({ liked }) => liked),
      /** Who likes one, as its owner is told. */
      fans: async (id: Id<"stories">) =>
        (await me.as.query(api.stories.viewers, { id, ...page() })).page.flatMap(
          ({ profile, liked }) => (liked ? [profile.username] : []),
        ),
      viewers: async (id: Id<"stories">) =>
        (await me.as.query(api.stories.viewers, { id, ...page() })).page.map(
          ({ profile }) => profile.username,
        ),
      photo: async (id: string, size = "full") =>
        (await me.as.fetch(`/story-photos/${id}/${size}`)).status,
    };
  }
  /** Runs only what's due by then. */
  const pass = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  };
  const rows = <
    T extends
      | "stories"
      | "deletedStories"
      | "storyViews"
      | "storyViewCounts"
      | "storyLikes"
      | "media",
  >(
    table: T,
  ) => t.run((ctx) => ctx.db.query(table).collect());
  return { ...all, join, pass, rows, has: (file: string) => files.has(file) };
}

/** Ben follows Ana. Cat follows nobody. */
async function members() {
  const all = await setup();
  const ana = await all.join("ana");
  const ben = await all.join("ben");
  const cat = await all.join("cat");
  await ben.follow(ana.id);
  return { ...all, ana, ben, cat };
}

describe("publishing", () => {
  test("a member can have several, shown oldest first, for a day", async () => {
    const { ana } = await members();
    const [one, two] = [await ana.story(), await ana.story()];
    const { author, stories } = (await ana.open())!;
    expect(author).toMatchObject({ username: "ana", own: true });
    expect(stories.map(({ id }) => id)).toEqual([one.id, two.id]);
    expect(stories[0]).toMatchObject({
      photo: `/story-photos/${one.id}/full`,
      seen: true,
      views: 0,
    });
    expect(await ana.strip()).toEqual([2]);
    expect(await ana.as.query(api.profiles.me)).toMatchObject({
      hasStories: true,
      posts: 0,
    });
  });

  test("publishing again makes one, also with another copy of the photo", async () => {
    const { ana, rows, has } = await members();
    const first = await ana.story("same");
    await ana.publish(first.mediaId, "same");
    const copy = await ana.upload();
    await ana.publish(copy, "same");
    expect(await rows("stories")).toHaveLength(1);
    // The copy goes, and the story keeps its own photo.
    expect((await rows("media")).map(({ _id }) => _id)).toEqual([
      first.mediaId,
    ]);
    expect(has(first.file)).toBe(true);
    expect(await ana.photo(first.id)).toBe(200);
  });

  test("at the same moment makes one too", async () => {
    const { ana, rows } = await members();
    const mediaId = await ana.upload();
    await Promise.all([1, 2, 3].map(() => ana.publish(mediaId, "same")));
    expect(await rows("stories")).toHaveLength(1);
  });

  test("one that was deleted isn't brought back by a late retry", async () => {
    const { ana, rows } = await members();
    const { id, mediaId } = await ana.story("same");
    await ana.remove(id);
    await ana.publish(mediaId, "same");
    await ana.publish(await ana.upload(), "same");
    expect(await rows("stories")).toEqual([]);
    expect(await rows("media")).toEqual([]);
  });

  test("two members' phones can pick the same ID", async () => {
    const { ana, ben, rows } = await members();
    await ana.story("same");
    await ben.story("same");
    expect(await rows("stories")).toHaveLength(2);
  });

  test("only takes the member's own finished photo, once", async () => {
    const { t, ana, ben } = await members();
    const theirs = await ben.upload();
    await expect(ana.publish(theirs)).rejects.toThrow("can’t be used");
    const picture = await ana.upload("avatar");
    await expect(ana.publish(picture)).rejects.toThrow("can’t be used");
    const unfinished = await ana.authorize();
    await expect(ana.publish(unfinished)).rejects.toThrow("didn’t finish");
    const { mediaId } = await ana.story();
    await expect(ana.publish(mediaId)).rejects.toThrow("can’t be used");
    // A post and a story never share a photo, so neither can take the other's.
    await expect(
      ana.as.mutation(api.posts.create, { mediaId, caption: "" }),
    ).rejects.toThrow();
    const post = await ana.as.query(api.posts.get, { id: await ana.post() });
    const posted = post!.photo.split("/")[2] as Id<"media">;
    await expect(ana.publish(posted)).rejects.toThrow("can’t be used");
    await expect(
      t.mutation(api.stories.publish, { mediaId, clientId: "x" }),
    ).rejects.toThrow("Sign in");
  });

  test("an upload that expired is asked for again", async () => {
    const { ana, pass } = await members();
    const mediaId = await ana.upload();
    await pass(24 * HOUR);
    await expect(ana.publish(mediaId)).rejects.toThrow("uploaded again");
  });

  test("no more than 30 at a time", async () => {
    const { t, ana } = await members();
    const mediaId = await ana.upload();
    await t.run(async (ctx) => {
      for (let i = 0; i < 30; i++)
        await ctx.db.insert("stories", {
          authorId: ana.id,
          mediaId,
          clientId: `x${i}`,
          expiresAt: Date.now() + HOUR,
        });
    });
    await expect(ana.publish(mediaId)).rejects.toThrow("up to 30");
    vi.advanceTimersByTime(HOUR + 5);
    await ana.publish(mediaId);
  });
});

describe("sharing several", () => {
  test("shows them in the order they were published, one after the other", async () => {
    const { ana, ben } = await members();
    // Uploaded in another order, and all within the same moment.
    const ids = [await ana.upload(), await ana.upload(), await ana.upload()];
    const chosen = [ids[2], ids[0], ids[1]];
    for (const mediaId of chosen) await ana.publish(mediaId);
    const { stories } = (await ben.open(ana.id))!;
    const shown = await Promise.all(
      stories.map(({ id }) =>
        ana.as.run(async (ctx) => (await ctx.db.get("stories", id))!.mediaId),
      ),
    );
    expect(shown).toEqual(chosen);
  });

  test("the last one that fits is accepted, and the rest isn't", async () => {
    const { t, ana, rows } = await members();
    const mediaId = await ana.upload();
    await t.run(async (ctx) => {
      for (let i = 0; i < 28; i++)
        await ctx.db.insert("stories", {
          authorId: ana.id,
          mediaId,
          clientId: `x${i}`,
          expiresAt: Date.now() + HOUR,
        });
    });
    // From two phones at once.
    const extra = [await ana.upload(), await ana.upload(), await ana.upload()];
    const results = await Promise.allSettled(
      extra.map((id) => ana.publish(id)),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "fulfilled",
      "rejected",
    ]);
    expect(await rows("stories")).toHaveLength(30);
  });

  test("uploads that were given up go at once, and nothing that's in use", async () => {
    const { ana, ben, rows, has, pass } = await members();
    const shared = await ana.story();
    const [left, unfinished] = [await ana.upload(), await ana.authorize()];
    const theirs = await ben.upload();
    const picture = await ana.upload("avatar");
    const mediaIds = [shared.mediaId, left, unfinished, theirs, picture];
    await ana.as.mutation(api.media.abandon, { mediaIds });
    // Again, as after a lost answer.
    await ana.as.mutation(api.media.abandon, { mediaIds });
    await pass(5);
    expect((await rows("media")).map(({ _id }) => _id)).toEqual([
      shared.mediaId,
      theirs,
      picture,
    ]);
    expect(has(`codexgram/${left}`)).toBe(false);
    for (const id of [shared.mediaId, theirs, picture])
      expect(has(`codexgram/${id}`)).toBe(true);
    expect(await ana.photo(shared.id)).toBe(200);
  });

  test("one given up while it was being checked leaves nothing behind", async () => {
    const { t, ana, rules, has, pass } = await members();
    const mediaId = await ana.authorize();
    let answer!: () => void;
    const asked = new Promise<void>((isAsked) =>
      rules.push((method) => {
        if (method !== "lookup") return;
        isAsked();
        return new Promise((done) => {
          answer = () =>
            done(Response.json({ width: 3, height: 2, version: 7 }));
        });
      }),
    );
    const check = ana.verify(mediaId);
    await asked;
    await ana.as.mutation(api.media.abandon, { mediaIds: [mediaId] });
    await pass(5);
    expect(has(`codexgram/${mediaId}`)).toBe(false);
    answer();
    await check;
    await pass(5);
    // Otherwise it would be looked for every day from then on.
    for (const table of ["mediaDeletions", "openMoves", "media"] as const)
      expect(await t.run((ctx) => ctx.db.query(table).collect())).toEqual([]);
  });
});

describe("who can see them", () => {
  test("only their owner and followers, in every way", async () => {
    const { t, ana, ben, cat } = await members();
    const { id, mediaId } = await ana.story();
    expect((await ben.open(ana.id))!.stories).toHaveLength(1);
    expect(await ben.strip()).toEqual([0, ["ana", true]]);
    expect(await ben.photo(id)).toBe(200);

    expect(await cat.open(ana.id)).toBe(null);
    expect(await cat.strip()).toEqual([0]);
    expect(await cat.photo(id)).toBe(404);
    // Seeing it doesn't count, and the photo's own ID leads nowhere.
    await cat.view(id);
    expect(await ana.viewers(id)).toEqual([]);
    for (const size of ["full", "thumbnail", "avatar"])
      for (const one of [ana, ben, cat])
        expect((await one.as.fetch(`/photos/${mediaId}/${size}`)).status).toBe(
          404,
        );

    // Nor signed out.
    expect(await t.query(api.stories.strip)).toBe(null);
    expect(await t.query(api.stories.byAuthor, { authorId: ana.id })).toBe(
      null,
    );
    expect((await t.fetch(`/story-photos/${id}/full`)).status).toBe(401);
    await expect(t.mutation(api.stories.view, { id })).rejects.toThrow(
      "Sign in",
    );
  });

  test("not any more after unfollowing", async () => {
    const { ana, ben } = await members();
    const { id } = await ana.story();
    await ben.follow(ana.id, false);
    expect(await ben.open(ana.id)).toBe(null);
    expect(await ben.strip()).toEqual([0]);
    expect(await ben.photo(id)).toBe(404);
  });

  test("addresses that make no sense lead nowhere", async () => {
    const { ana, ben } = await members();
    const { id } = await ana.story();
    expect(await ben.open("nonsense")).toBe(null);
    expect(await ben.photo("nonsense")).toBe(404);
    expect(await ben.photo(id, "avatar")).toBe(404);
  });
});

describe("having seen them", () => {
  test("is kept for each story, and turns the ring once all are", async () => {
    const { ana, ben } = await members();
    const [one, two] = [await ana.story(), await ana.story()];
    const seen = async () =>
      (await ben.open(ana.id))!.stories.map((story) => story.seen);
    await ben.view(one.id);
    expect(await seen()).toEqual([true, false]);
    expect(await ben.strip()).toEqual([0, ["ana", true]]);
    await ben.view(two.id);
    expect(await ben.strip()).toEqual([0, ["ana", false]]);
    // A new one is news again.
    await ana.story();
    expect(await ben.strip()).toEqual([0, ["ana", true]]);
  });

  test("unseen ones come first, then the newest", async () => {
    const { join, ben, ana } = await members();
    const [dan, eve] = [await join("dan"), await join("eve")];
    await ben.follow(dan.id);
    await ben.follow(eve.id);
    await ana.story();
    await dan.story();
    const { id } = await eve.story();
    const names = async () =>
      (await ben.strip()).slice(1).map((one) => (one as string[])[0]);
    expect(await names()).toEqual(["eve", "dan", "ana"]);
    await ben.view(id);
    expect(await names()).toEqual(["dan", "ana", "eve"]);
  });

  test("counts each viewer once, and never the owner", async () => {
    const { join, ana, ben, rows } = await members();
    const dan = await join("dan");
    await dan.follow(ana.id);
    const { id } = await ana.story();
    await ana.view(id);
    await ben.view(id);
    vi.advanceTimersByTime(5);
    await dan.view(id);
    await ben.view(id);
    expect(await ana.viewers(id)).toEqual(["dan", "ben"]);
    expect((await ana.open())!.stories[0].views).toBe(2);
    expect(await rows("storyViews")).toHaveLength(2);
  });

  test("only the owner learns who or how many", async () => {
    const { t, ana, ben } = await members();
    const { id } = await ana.story();
    await ben.view(id);
    expect(await ben.viewers(id)).toEqual([]);
    expect((await ben.open(ana.id))!.stories[0]).not.toHaveProperty("views");
    expect(
      (await t.query(api.stories.viewers, { id, ...page() })).page,
    ).toEqual([]);
  });
});

describe("the end of a story", () => {
  test("is told beforehand, so that phones can keep to it", async () => {
    const { ana, ben, rows } = await members();
    const [one, two] = [await ana.story(), await ana.story()];
    const ends = (await rows("stories")).map(({ expiresAt }) => expiresAt);
    const { stories } = (await ben.open(ana.id))!;
    expect(stories.map(({ expiresAt }) => expiresAt)).toEqual(ends);
    const strip = async (who: typeof ana) =>
      (await who.as.query(api.stories.strip))!;
    expect((await strip(ana)).ownEnds).toEqual(ends);
    const person = async () => (await strip(ben)).people[0];
    await ben.view(two.id);
    expect(await person()).toMatchObject({
      unseen: true,
      endsAt: ends[1],
      unseenEndsAt: ends[0],
    });
    await ben.view(one.id);
    expect(await person()).toMatchObject({ unseen: false, unseenEndsAt: null });
  });

  test("comes after exactly a day, for everyone, and takes its photo and views", async () => {
    const { ana, ben, rows, has, pass } = await members();
    const { id, file } = await ana.story();
    await ben.view(id);
    const [{ expiresAt }] = await rows("stories");
    // Its row is still there, as when `expire` runs late.
    vi.setSystemTime(expiresAt - 1);
    expect(await ben.photo(id)).toBe(200);
    vi.setSystemTime(expiresAt);
    for (const one of [ana, ben]) {
      expect(await one.photo(id)).toBe(404);
      expect(await one.open(ana.id)).toBe(null);
      expect(await one.strip()).toEqual([0]);
    }
    expect(await ana.viewers(id)).toEqual([]);
    await pass(24 * HOUR);
    for (const table of [
      "stories",
      "storyViews",
      "storyViewCounts",
      "media",
    ] as const)
      expect(await rows(table)).toEqual([]);
    expect(has(file)).toBe(false);
  });

  test("seeing one that has ended isn't noted", async () => {
    const { ana, ben, rows } = await members();
    const { id } = await ana.story();
    vi.setSystemTime((await rows("stories"))[0].expiresAt);
    await ben.view(id);
    expect(await rows("storyViews")).toEqual([]);
  });

  test("the sweep ends those whose own end was lost, and no others", async () => {
    const { t, ana, ben, rows, settleSweep } = await sweeping();
    const kept = await ana.story();
    await ben.view(kept.id);
    await settleSweep();
    expect((await rows("stories")).map(({ _id }) => _id)).toEqual([kept.id]);
    expect((await rows("media")).map(({ _id }) => _id)).toEqual([kept.mediaId]);
    expect(await rows("deletedStories")).toEqual([]);
    expect(await rows("storyViews")).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.get("stories", kept.id))).not.toBe(null);
  });

  async function sweeping() {
    const all = await members();
    const { t, ana } = all;
    await t.run(async (ctx) => {
      for (let i = 0; i < 120; i++) {
        const mediaId = await ctx.db.insert("media", {
          ownerId: ana.id,
          purpose: "post",
          status: "attached",
        });
        const row = {
          authorId: ana.id,
          clientId: `x${i}`,
          expiresAt: Date.now(),
        };
        await ctx.db.insert("stories", { ...row, mediaId });
        await ctx.db.insert("deletedStories", row);
      }
    });
    return {
      ...all,
      async settleSweep() {
        await t.mutation(internal.stories.sweep, {});
        for (let i = 0; i < 10; i++) {
          vi.advanceTimersByTime(10);
          await t.finishInProgressScheduledFunctions();
        }
      },
    };
  }
});

describe("deleting", () => {
  test("takes one story, and nothing else of anyone's", async () => {
    const { ana, ben, rows, has, pass } = await members();
    const postId = await ana.post("stays");
    const [one, two] = [await ana.story(), await ana.story()];
    const theirs = await ben.story();
    await ben.view(one.id);
    await ben.view(two.id);
    await ana.remove(one.id);
    expect(await ben.photo(one.id)).toBe(404);
    // Again, as after a lost answer.
    await ana.remove(one.id);
    await pass(5);
    expect(has(one.file)).toBe(false);
    for (const { file } of [two, theirs]) expect(has(file)).toBe(true);
    expect((await ana.open())!.stories).toMatchObject([
      { id: two.id, views: 1 },
    ]);
    expect(await ana.viewers(one.id)).toEqual([]);
    expect(await rows("storyViews")).toHaveLength(1);
    const post = await ana.as.query(api.posts.get, { id: postId });
    expect((await ana.as.fetch(post!.photo)).status).toBe(200);
  });

  test("only its owner can", async () => {
    const { t, ana, ben, rows } = await members();
    const { id } = await ana.story();
    await expect(ben.remove(id)).rejects.toThrow("your own stories");
    await expect(t.mutation(api.stories.remove, { id })).rejects.toThrow(
      "Sign in",
    );
    expect(await rows("stories")).toHaveLength(1);
  });

  test("a photo that something else uses stays", async () => {
    const { t, ana, rows, has, pass } = await members();
    const { id, mediaId, file } = await ana.story();
    // Can't happen through the app.
    await t.run((ctx) =>
      ctx.db.insert("posts", {
        authorId: ana.id,
        mediaId,
        caption: "",
        likeCount: 0,
        commentCount: 0,
      }),
    );
    await ana.remove(id);
    await pass(5);
    expect(await rows("media")).toHaveLength(1);
    expect(has(file)).toBe(true);
  });

  test("a failed deletion at Cloudinary is tried again", async () => {
    const { ana, rules, has, pass } = await members();
    const { id, file } = await ana.story();
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fails = 1;
    rules.push((method) =>
      method === "destroy" && fails-- > 0
        ? new Response("", { status: 500 })
        : undefined,
    );
    await ana.remove(id);
    await pass(5);
    expect(has(file)).toBe(true);
    await pass(60_000);
    expect(has(file)).toBe(false);
  });

  test("hundreds of views go in batches", async () => {
    const { t, ana, rows, seedProfiles, pass } = await members();
    const { id } = await ana.story();
    const people = await seedProfiles(450);
    await t.run(async (ctx) => {
      for (const profileId of people)
        await ctx.db.insert("storyViews", {
          storyId: id,
          authorId: ana.id,
          profileId,
        });
    });
    const { rows: listed } = await all((opts) =>
      ana.as.query(api.stories.viewers, { id, ...opts }),
    );
    expect(listed).toHaveLength(450);
    await ana.remove(id);
    for (let i = 0; i < 4; i++) await pass(5);
    expect(await rows("storyViews")).toEqual([]);
  });
});

test("the strip works for someone following 1,000 people with stories", async () => {
  const { t, ben, ana, seedProfiles, seedFollows } = await members();
  const people = await seedProfiles(999);
  await seedFollows(people.map((id) => [ben.id, id]));
  const mediaId = await ana.upload();
  await t.run(async (ctx) => {
    for (const [i, authorId] of people.entries())
      for (let n = 0; n < (i < 200 ? 10 : 1); n++)
        await ctx.db.insert("stories", {
          authorId,
          mediaId,
          clientId: `x${n}`,
          expiresAt: Date.now() + HOUR,
        });
  });
  const { people: shown } = (await ben.as.query(api.stories.strip))!;
  expect(shown).toHaveLength(200);
}, 60_000);

describe("liking one", () => {
  test("is kept until it's taken back, and only its owner is told", async () => {
    const { ana, ben, cat, rows } = await members();
    await cat.follow(ana.id);
    const [{ id }, other] = [await ana.story(), await ana.story()];
    expect(await ben.likes(ana.id)).toEqual([false, false]);
    await ben.view(id);
    await cat.view(id);
    await ben.like(id);
    expect(await ben.likes(ana.id)).toEqual([true, false]);
    expect(await cat.likes(ana.id)).toEqual([false, false]);
    expect(await ana.fans(id)).toEqual(["ben"]);
    expect(await ana.viewers(id)).toEqual(["cat", "ben"]);
    expect(await ana.fans(other.id)).toEqual([]);
    // Not even who else likes it, or how many.
    expect(await cat.viewers(id)).toEqual([]);
    expect(await ben.viewers(id)).toEqual([]);
    expect(await ana.likes(ana.id)).toEqual([undefined, undefined]);

    await ben.like(id, false);
    expect(await ben.likes(ana.id)).toEqual([false, false]);
    expect(await ana.fans(id)).toEqual([]);
    expect(await ana.viewers(id)).toEqual(["cat", "ben"]);
    expect(await rows("storyLikes")).toEqual([]);
  });

  test("repeating it, also at the same moment, changes nothing", async () => {
    const { ana, ben, rows } = await members();
    const { id } = await ana.story();
    await ben.like(id, false);
    await Promise.all([1, 2, 3].map(() => ben.like(id)));
    expect(await rows("storyLikes")).toHaveLength(1);
    await ben.like(id, false);
    await ben.like(id, false);
    expect(await rows("storyLikes")).toEqual([]);
  });

  test("counts as having seen it, once", async () => {
    const { ana, ben } = await members();
    const { id } = await ana.story();
    await ben.like(id);
    await ben.view(id);
    expect(await ana.fans(id)).toEqual(["ben"]);
    expect((await ana.open())!.stories[0].views).toBe(1);
    expect((await ben.open(ana.id))!.stories[0].seen).toBe(true);
  });

  test("only for those who can see it, and not the owner", async () => {
    const { t, ana, ben, cat, rows } = await members();
    const { id } = await ana.story();
    await expect(cat.like(id)).rejects.toThrow("no longer available");
    await expect(ana.like(id)).rejects.toThrow("your own");
    await expect(
      t.mutation(api.stories.setLike, { id, liked: true }),
    ).rejects.toThrow("Sign in");
    await ben.follow(ana.id, false);
    await expect(ben.like(id)).rejects.toThrow("no longer available");
    expect(await rows("storyLikes")).toEqual([]);
    expect(await rows("storyViews")).toEqual([]);
  });

  test("not once its time is up, even if it's still stored", async () => {
    const { ana, ben, rows } = await members();
    const { id } = await ana.story();
    vi.setSystemTime(Date.now() + 24 * HOUR);
    await expect(ben.like(id)).rejects.toThrow("no longer available");
    expect(await rows("storyLikes")).toEqual([]);
  });

  test.each(["deleted", "over"])("goes when the story is %s", async (how) => {
    const { t, ana, ben, rows, pass } = await members();
    const [one, two] = [await ana.story(), await ben.story()];
    await ana.follow(ben.id);
    await ana.like(two.id);
    await ben.like(one.id);
    // More than one batch, which also outnumbers the views.
    await t.run(async (ctx) => {
      for (let i = 0; i < 450; i++)
        await ctx.db.insert("storyLikes", {
          storyId: one.id,
          profileId: ben.id,
        });
    });
    if (how === "deleted") await ana.remove(one.id);
    else
      await t.run((ctx) =>
        ctx.db.patch("stories", one.id, { expiresAt: Date.now() }),
      );
    if (how === "over") await t.mutation(internal.stories.expire, { id: one.id });
    await expect(ben.like(one.id)).rejects.toThrow("no longer available");
    await pass(1);
    await pass(1);
    expect(await rows("storyLikes")).toMatchObject([{ storyId: two.id }]);
    expect(await rows("storyViews")).toMatchObject([{ storyId: two.id }]);
  });

  test("has a limit, which repeating doesn't use up", async () => {
    const { ana, ben } = await members();
    const { id } = await ana.story();
    for (let i = 0; i < 70; i++) await ben.like(id, false);
    for (let i = 0; i < 71; i++) await ben.like(id);
    for (let i = 0; i < 59; i++) await ben.like(id, i % 2 === 1);
    await expect(ben.like(id)).rejects.toThrow("too often");
  });
});
