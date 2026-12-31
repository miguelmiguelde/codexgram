import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { searchTerm } from "../convex/model/search";
import { all, backend, page } from "./backend";

const HOUR = 60 * 60 * 1000;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("upload capacity", () => {
  test("chat, post and avatar uploads share one budget", async () => {
    const { friends } = backend();
    const [ana, ben] = await friends("ana", "ben");
    for (let i = 0; i < 10; i++) {
      await ana.authorize("post");
      await ana.authorize("avatar");
      await ana.authorize("message", ben.id);
    }
    for (const [purpose, to] of [["post"], ["avatar"], ["message", ben.id]] as const)
      await expect(ana.authorize(purpose, to)).rejects.toThrow("too often");
    // Someone else isn't affected.
    await ben.authorize("post");
  });

  test("everyone together stays within the account's budget", async () => {
    const { join } = backend();
    let refused = "";
    for (let i = 0; i < 7 && !refused; i++) {
      const member = await join(`m${i}`);
      for (let n = 0; n < 30 && !refused; n++)
        await member.authorize().catch((error) => (refused = `${i * 30 + n} ${error}`));
    }
    expect(refused).toMatch(/^200 .*Photos are busy/);
  });

  test("a chat upload needs a recipient who follows back", async () => {
    const { t, friends, join } = backend();
    const [ana, ben] = await friends("ana", "ben");
    const cat = await join("cat");
    await ana.follow(cat.id);
    for (const to of [undefined, cat.id, ana.id])
      await expect(ana.authorize("message", to)).rejects.toThrow("both follow");
    expect(await t.run((ctx) => ctx.db.query("media").collect())).toEqual([]);
    // And it can't be sent to anyone else.
    await cat.follow(ana.id);
    const mediaId = await ana.upload("message", ben.id);
    await expect(ana.send(cat.id, "", { mediaId })).rejects.toThrow("can’t be used");
    await ana.send(ben.id, "", { mediaId });
  });

  test("new uploads can be paused without hiding existing photos", async () => {
    const { friends } = backend();
    const [ana, ben] = await friends("ana", "ben");
    const mediaId = await ana.upload("message", ben.id);
    const id = await ana.send(ben.id, "", { mediaId });
    vi.stubEnv("PHOTO_UPLOADS_PAUSED", "chat");
    await expect(ana.authorize("message", ben.id)).rejects.toThrow("paused");
    await ana.authorize("post");
    vi.stubEnv("PHOTO_UPLOADS_PAUSED", "all");
    await expect(ana.authorize("post")).rejects.toThrow("paused");
    expect((await ben.as.fetch(`/chat-photos/${id}/full`)).status).toBe(200);
  });
});

describe("verification", () => {
  test("failed checks back off instead of calling Cloudinary again", async () => {
    const { join, calls, rules } = backend();
    const ana = await join("ana");
    const mediaId = await ana.authorize();
    rules.push(() => new Response("", { status: 500 }));
    await expect(ana.verify(mediaId)).rejects.toThrow("Couldn’t check");
    for (let i = 0; i < 5; i++)
      await expect(ana.verify(mediaId)).rejects.toThrow("Try again in 2 seconds");
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(2500);
    await expect(ana.verify(mediaId)).rejects.toThrow("Please try again");
    await expect(ana.verify(mediaId)).rejects.toThrow("Try again in 4 seconds");
    expect(calls).toHaveLength(2);
    rules.length = 0;
    vi.advanceTimersByTime(4500);
    await ana.verify(mediaId);
    await ana.verify(mediaId);
    expect(calls).toHaveLength(3);
  });

  test("simultaneous checks make one request", async () => {
    const { join, calls } = backend();
    const ana = await join("ana");
    const mediaId = await ana.authorize();
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => ana.verify(mediaId)),
    );
    expect(results.some((result) => result.status === "fulfilled")).toBe(true);
    expect(calls).toHaveLength(1);
  });

  test("a check that never finished can be repeated after a minute", async () => {
    const { join } = backend();
    const ana = await join("ana");
    const mediaId = await ana.authorize();
    await ana.as.mutation(internal.media.startCheck, { mediaId });
    await expect(ana.verify(mediaId)).rejects.toThrow("Still checking");
    vi.advanceTimersByTime(61_000);
    await ana.verify(mediaId);
  });

  test("a used-up Cloudinary quota stops checks for everyone", async () => {
    const { join, calls, rules } = backend();
    const [ana, ben] = [await join("ana"), await join("ben")];
    const [one, two] = [await ana.authorize(), await ben.authorize()];
    rules.push(() => new Response("", { status: 420 }));
    await expect(ana.verify(one)).rejects.toThrow("Couldn’t check");
    rules.length = 0;
    await expect(ben.verify(two)).rejects.toThrow("Photos are busy");
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(HOUR);
    await ben.verify(two);
  });

  test("one member can't use up the checks", async () => {
    const { t, join, calls } = backend();
    const ana = await join("ana");
    const ids = await t.run(async (ctx) => {
      const rows: Id<"media">[] = [];
      for (let i = 0; i < 70; i++)
        rows.push(
          await ctx.db.insert("media", {
            ownerId: ana.id,
            purpose: "post",
            status: "pending",
          }),
        );
      return rows;
    });
    const results = await Promise.allSettled(ids.map((id) => ana.verify(id)));
    expect(calls).toHaveLength(60);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(70);
  });

  test("an expired upload is reported so the phone can send it again", async () => {
    const { t, friends } = backend();
    const [ana, ben] = await friends("ana", "ben");
    const mediaId = await ana.upload("message", ben.id);
    vi.advanceTimersByTime(25 * HOUR);
    await t.finishInProgressScheduledFunctions();
    const expired = { data: { code: "photo_expired" } };
    await expect(ana.verify(mediaId)).rejects.toMatchObject(expired);
    await expect(
      ana.send(ben.id, "", { mediaId, clientId: "same" }),
    ).rejects.toMatchObject(expired);
    // The same message goes out with a new upload, once.
    const again = await ana.upload("message", ben.id);
    const id = await ana.send(ben.id, "", { mediaId: again, clientId: "same" });
    expect(await ana.send(ben.id, "", { mediaId: again, clientId: "same" })).toBe(id);
  });
});

describe("photo delivery", () => {
  test("posts and avatars open only for signed-in members", async () => {
    const { t, join } = backend();
    const [ana, ben] = [await join("ana"), await join("ben")];
    const id = await ana.post("hi");
    const avatarMediaId = await ana.upload("avatar");
    await ana.as.mutation(api.profiles.update, {
      username: "ana",
      displayName: "Ana",
      bio: "",
      avatarMediaId,
    });
    const post = (await ben.as.query(api.posts.get, { id }))!;
    expect(JSON.stringify(post)).not.toContain("cloudinary");
    const paths = [post.photo, post.thumbnail, post.author.avatar!];
    const stranger = t.withIdentity({ subject: "x", tokenIdentifier: "test|x" });
    for (const path of paths) {
      const response = await ben.as.fetch(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect((await t.fetch(path)).status).toBe(401);
      // Signed in to Clerk, but never joined.
      expect((await stranger.fetch(path)).status).toBe(404);
    }
    await ana.as.mutation(api.posts.remove, { id });
    expect((await ben.as.fetch(post.photo)).status).toBe(404);
    for (const path of ["/photos/nonsense/full", "/photos/", `${post.photo}x`])
      expect((await ben.as.fetch(path)).status).toBe(404);
  });

  test("private, unused and replaced photos aren't reachable as posts", async () => {
    const { friends } = backend();
    const [ana, ben] = await friends("ana", "ben");
    const chat = await ana.upload("message", ben.id);
    await ana.send(ben.id, "", { mediaId: chat });
    const unused = await ana.upload("post");
    const avatar = await ana.upload("avatar");
    const save = (avatarMediaId: Id<"media">) =>
      ana.as.mutation(api.profiles.update, {
        username: "ana",
        displayName: "Ana",
        bio: "",
        avatarMediaId,
      });
    await save(avatar);
    await save(await ana.upload("avatar"));
    for (const id of [chat, unused, avatar])
      for (const size of ["full", "thumbnail", "avatar"])
        expect((await ana.as.fetch(`/photos/${id}/${size}`)).status).toBe(404);
  });

  test("moving old photos ends links that were already copied", async () => {
    const { t, join, files } = backend();
    const ana = await join("ana");
    const id = await ana.post("old");
    const { photo } = (await ana.as.query(api.posts.get, { id }))!;
    const oldFile = [...files][0];
    const before = Date.now() + 1;
    vi.advanceTimersByTime(10);
    await ana.post("new");
    expect(await t.action(internal.media.moveOldPhotos, { before })).toEqual({
      moved: 1,
      failed: 0,
    });
    expect(files.has(oldFile)).toBe(false);
    expect((await ana.as.fetch(photo)).status).toBe(200);
    expect(await t.action(internal.media.moveOldPhotos, { before })).toEqual({
      moved: 0,
      failed: 0,
    });
    // Deleting it afterwards finds the new address.
    await ana.as.mutation(api.posts.remove, { id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(files.size).toBe(1);
  });
});

describe("an interrupted move of old photos", () => {
  /** Cloudinary moves the file, but its answer never arrives. */
  async function interrupted() {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const setup = backend();
    const ana = await setup.join("ana");
    const id = await ana.post();
    const [oldFile] = setup.files;
    const newFile = oldFile.replace("codexgram/", "codexgram/moved/");
    setup.rules.push((method) => {
      if (method !== "rename") return undefined;
      setup.files.delete(oldFile);
      setup.files.add(newFile);
      throw new Error("connection lost");
    });
    const { photo } = (await ana.as.query(api.posts.get, { id }))!;
    const before = Date.now() + 1;
    const move = () =>
      setup.t.action(internal.media.moveOldPhotos, { before });
    expect(await move()).toEqual({ moved: 0, failed: 1 });
    setup.rules.length = 0;
    return { ...setup, ana, id, photo, move, newFile };
  }
  afterEach(() => void vi.restoreAllMocks());

  test("keeps the photo visible, and is finished by a repeat", async () => {
    const { ana, photo, move, calls } = await interrupted();
    expect((await ana.as.fetch(photo)).status).toBe(200);
    expect(await move()).toEqual({ moved: 1, failed: 0 });
    calls.length = 0;
    expect((await ana.as.fetch(photo)).status).toBe(200);
    // Settled, so it's found at once.
    expect(calls).toHaveLength(1);
    expect(await move()).toEqual({ moved: 0, failed: 0 });
  });

  test("keeps it visible when the old address can't be reached", async () => {
    const { ana, photo, rules, newFile } = await interrupted();
    rules.push((method, id) => {
      if (method === "deliver" && id !== newFile)
        throw new Error("connection lost");
      return undefined;
    });
    expect((await ana.as.fetch(photo)).status).toBe(200);
  });

  test("answers with an error, and logs no link, if neither can be", async () => {
    const { ana, photo, rules } = await interrupted();
    const log = vi.spyOn(console, "error");
    log.mockClear();
    rules.push(() => {
      throw new Error("failed: https://res.cloudinary.com/secret");
    });
    expect((await ana.as.fetch(photo)).status).toBe(502);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls)).toContain("no connection");
    expect(String(log.mock.calls)).not.toContain("cloudinary.com");
  });

  test("leaves none behind if the move finishes long after that", async () => {
    const { t, ana, id, files, newFile } = await interrupted();
    files.clear();
    await ana.as.mutation(api.posts.remove, { id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.advanceTimersByTime(24 * HOUR);
    files.add(newFile);
    await t.mutation(internal.media.sweepDeletions);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect([...files]).toEqual([]);
    expect(
      await t.run((ctx) => ctx.db.query("mediaDeletions").collect()),
    ).toEqual([]);
  });

  test("leaves no file behind when the post is deleted", async () => {
    const { t, ana, id, files, newFile } = await interrupted();
    expect([...files]).toEqual([newFile]);
    await ana.as.mutation(api.posts.remove, { id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(files.size).toBe(0);
  });

  test("a move that lands just after a deletion is cleaned up too", async () => {
    const { t, ana, id, files, newFile } = await interrupted();
    files.clear();
    await ana.as.mutation(api.posts.remove, { id });
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    files.add(newFile);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(files.size).toBe(0);
  });

  test("a photo that couldn't move stays where it was", async () => {
    const { join, t, rules } = backend();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ana = await join("ana");
    const id = await ana.post();
    const { photo } = (await ana.as.query(api.posts.get, { id }))!;
    rules.push((method) =>
      method === "rename" ? new Response("", { status: 500 }) : undefined,
    );
    const before = Date.now() + 1;
    expect(await t.action(internal.media.moveOldPhotos, { before })).toEqual({
      moved: 0,
      failed: 1,
    });
    expect((await ana.as.fetch(photo)).status).toBe(200);
    expect((await t.fetch(photo)).status).toBe(401);
  });
});

describe("photo deletion", () => {
  async function unsentPhoto() {
    const setup = backend();
    const [ana, ben] = await setup.friends("ana", "ben");
    const mediaId = await ana.upload("message", ben.id);
    // As if the move had left a copy behind.
    setup.files.add(`codexgram/${mediaId}`);
    const remove = () => setup.t.mutation(internal.media.expire, { mediaId });
    const queue = () =>
      setup.t.run((ctx) => ctx.db.query("mediaDeletions").collect());
    async function pass(ms: number) {
      vi.advanceTimersByTime(ms);
      await setup.t.finishInProgressScheduledFunctions();
    }
    return { ...setup, mediaId, remove, queue, pass };
  }

  test.each(["codexgram/chat/", "codexgram/"])(
    "a failure at %s doesn't stop the other deletion",
    async (prefix) => {
      const { files, rules, mediaId, remove, queue, pass } = await unsentPhoto();
      const failing = prefix + mediaId;
      rules.push((method, id) =>
        method === "destroy" && id === failing
          ? new Response("", { status: 500 })
          : undefined,
      );
      await remove();
      await pass(1);
      expect([...files]).toEqual([failing]);
      expect(await queue()).toMatchObject([{ publicId: failing, attempts: 1 }]);
    },
  );

  test("both keep being retried through a long outage", async () => {
    const { files, rules, remove, queue, pass } = await unsentPhoto();
    rules.push(() => {
      throw new Error("offline");
    });
    await remove();
    await pass(1);
    // Far beyond the nine attempts the previous version gave up after.
    for (let i = 0; i < 14; i++) await pass(24 * HOUR);
    const rows = await queue();
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.attempts).toBeGreaterThan(9);
    expect(files.size).toBe(2);
    rules.length = 0;
    await pass(24 * HOUR);
    expect(files.size).toBe(0);
    expect(await queue()).toEqual([]);
  });

  test("the hourly sweep restarts a deletion whose run was lost", async () => {
    const { t, files } = backend();
    files.add("codexgram/lost");
    await t.run((ctx) =>
      ctx.db.insert("mediaDeletions", {
        publicId: "codexgram/lost",
        attempts: 3,
        overdueAt: Date.now() - 1,
      }),
    );
    await t.mutation(internal.media.sweepDeletions);
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect(files.size).toBe(0);
  });

  test("a photo moved while it was being removed isn't stranded", async () => {
    const { t, files, mediaId, remove, pass } = await unsentPhoto();
    await remove();
    await pass(1);
    files.add(`codexgram/chat/${mediaId}`);
    await t.mutation(internal.media.markReady, {
      mediaId,
      width: 1,
      height: 1,
      version: 1,
    });
    await pass(1);
    expect(files.size).toBe(0);
  });

  test("an unexpected answer from Cloudinary isn't taken as success", async () => {
    const { rules, remove, queue, pass } = await unsentPhoto();
    rules.push(() => Response.json({ result: "pending" }));
    await remove();
    await pass(1);
    expect(await queue()).toHaveLength(2);
  });
});

describe("comments", () => {
  async function thread() {
    const setup = backend();
    const ana = await setup.join("ana");
    const postId = await ana.post();
    const seed = (count: number, parentId?: Id<"comments">, text = "r") =>
      setup.t.run(async (ctx) => {
        const ids: Id<"comments">[] = [];
        for (let i = 0; i < count; i++)
          ids.push(
            await ctx.db.insert("comments", {
              postId,
              authorId: ana.id,
              text: text + i,
              parentId,
            }),
          );
        const post = (await ctx.db.get("posts", postId))!;
        await ctx.db.patch("posts", postId, {
          commentCount: post.commentCount + count,
        });
        return ids;
      });
    return { ...setup, ana, postId, seed };
  }

  test("a comment with 500 replies stays visible and complete", async () => {
    const { ana, postId, seed } = await thread();
    const [parentId] = await seed(1, undefined, "root");
    await seed(500, parentId);
    const { page: roots } = await ana.as.query(api.comments.list, { postId, ...page() });
    expect(roots).toMatchObject([{ text: "root0", hasEarlier: true }]);
    expect(roots[0].replies.map((row) => row.text)).toEqual(
      Array.from({ length: 10 }, (_, i) => `r${499 - i}`),
    );
    const { rows } = await all((opts) =>
      ana.as.query(api.comments.replies, { parentId, ...opts }), 50);
    expect(new Set(rows.map((row) => row.id)).size).toBe(500);
    expect((await ana.as.query(api.posts.get, { id: postId }))!.comments).toBe(501);
  });

  test("pages of comments neither skip nor repeat, and end with the newest first", async () => {
    const { ana, postId, seed } = await thread();
    await seed(45);
    const { rows, pages } = await all((opts) =>
      ana.as.query(api.comments.list, { postId, ...opts }));
    expect(rows.map((row) => row.text)).toEqual(
      Array.from({ length: 45 }, (_, i) => `r${44 - i}`),
    );
    expect(pages).toBe(3);
  });

  test("exactly ten replies need no second page", async () => {
    const { ana, postId, seed } = await thread();
    const [parentId] = await seed(1);
    await seed(10, parentId);
    const { page: roots } = await ana.as.query(api.comments.list, { postId, ...page() });
    expect(roots[0]).toMatchObject({ hasEarlier: false });
    expect(roots[0].replies).toHaveLength(10);
  });

  test("a deleted post's comments are unreachable before cleanup runs", async () => {
    const { t, ana, postId, seed } = await thread();
    const [parentId] = await seed(1);
    await seed(3, parentId);
    await ana.as.mutation(api.posts.remove, { id: postId });
    expect(await t.run((ctx) => ctx.db.query("comments").collect())).toHaveLength(4);
    const nothing = { page: [], isDone: true };
    expect(await ana.as.query(api.comments.list, { postId, ...page() })).toMatchObject(nothing);
    expect(await ana.as.query(api.comments.replies, { parentId, ...page() })).toMatchObject(nothing);
    await expect(
      ana.as.mutation(api.comments.edit, { id: parentId, text: "x" }),
    ).rejects.toThrow("no longer available");
    // More than one cleanup batch.
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.query("comments").collect())).toEqual([]);
  });

  test("signed-out callers get nothing", async () => {
    const { t, postId, seed } = await thread();
    const [parentId] = await seed(1);
    expect((await t.query(api.comments.list, { postId, ...page() })).page).toEqual([]);
    expect((await t.query(api.comments.replies, { parentId, ...page() })).page).toEqual([]);
  });
});

/** Reads a feed page, and splits it when the app's pagination hook would. */
function likeTheApp({ as }: { as: ReturnType<typeof backend>["t"] | object }) {
  const { query } = as as ReturnType<typeof backend>["t"];
  type Opts = ReturnType<typeof page>["paginationOpts"] & {
    endCursor?: string;
  };
  async function load(paginationOpts: Opts): Promise<string[]> {
    if (++load.requests > 60) throw new Error("Splitting never ended");
    const result = await query(api.posts.feed, { paginationOpts });
    const { pageStatus, splitCursor, continueCursor } = result as {
      pageStatus?: string;
      splitCursor?: string;
      continueCursor: string;
    };
    if (pageStatus !== "SplitRequired" || !splitCursor)
      return result.page.map(({ caption }) => caption);
    return [
      ...(await load({ ...paginationOpts, endCursor: splitCursor })),
      ...(await load({
        ...paginationOpts,
        cursor: splitCursor,
        endCursor: continueCursor,
      })),
    ];
  }
  load.requests = 0;
  return load;
}

describe("long lists", () => {
  test("a post says whether it's the viewer's own, and whether they follow its author", async () => {
    const { join } = backend();
    const [ana, ben] = [await join("ana"), await join("ben")];
    const id = await ben.post();
    const author = async (viewer: typeof ana) =>
      (await viewer.as.query(api.posts.get, { id }))!.author;
    expect(await author(ben)).toMatchObject({ own: true, following: false });
    expect(await author(ana)).toMatchObject({ own: false, following: false });
    await ana.follow(ben.id);
    expect((await author(ana)).following).toBe(true);
    await ana.follow(ben.id, false);
    expect((await author(ana)).following).toBe(false);
  });

  test("the feed includes the first of 201 followed accounts", async () => {
    const { t, join, seedProfiles, seedFollows } = backend();
    const [ana, ben] = [await join("ana"), await join("ben")];
    await ben.post("from ben");
    await ana.follow(ben.id);
    const others = await seedProfiles(200);
    await seedFollows(others.map((id) => [ana.id, id]));
    const feed = await ana.as.query(api.posts.feed, page());
    expect(feed.page.map((post) => post.caption)).toEqual(["from ben"]);
    const { rows } = await all((opts) => ana.as.query(api.profiles.following, opts), 50);
    expect(rows).toHaveLength(201);
    expect(rows.at(-1)!.username).toBe("ben");
    expect((await t.query(api.profiles.following, page())).page).toEqual([]);
  });

  test("nobody is missing from the feed of someone over the follow limit", async () => {
    const { t, join, seedProfiles, seedFollows } = backend();
    const [ana, ben, cat] = [await join("ana"), await join("ben"), await join("cat")];
    await ben.post("from ben");
    await cat.post("from a stranger");
    // The oldest follow, which the newest 1,000 leave out.
    await ana.follow(ben.id);
    const others = await seedProfiles(1000);
    const follow = (ids: Id<"profiles">[]) =>
      seedFollows(ids.map((id) => [ana.id, id]));
    await follow(others.slice(0, 999));
    vi.advanceTimersByTime(5);
    await t.run(async (ctx) => {
      const mediaId = await ctx.db.insert("media", {
        ownerId: cat.id,
        purpose: "post",
        status: "attached",
      });
      const post = { mediaId, likeCount: 0, commentCount: 0 };
      for (let i = 0; i < 600; i++)
        await ctx.db.insert("posts", { ...post, authorId: cat.id, caption: "" });
    });
    await ana.post("first");
    await ana.post("second");
    const captions = (rows: { caption: string }[]) =>
      rows.map(({ caption }) => caption);
    const feed = (opts: ReturnType<typeof page>) =>
      ana.as.query(api.posts.feed, opts);

    const atLimit = await feed(page(1));
    expect(captions(atLimit.page)).toEqual(["second"]);
    // Going over the limit between two pages doesn't lose the place.
    await follow(others.slice(999));
    const rest = await feed(page(1, atLimit.continueCursor));
    expect(captions(rest.page)).toEqual(["first"]);

    const { rows, pages } = await all(feed, 10);
    expect(captions(rows)).toEqual(["second", "first", "from ben"]);
    // Each page looks through a limited number of posts.
    expect(pages).toBeGreaterThan(1);
  });

  test("a page never has to be split at its own end", async () => {
    const { t, join, seedProfiles, seedFollows } = backend();
    const [ana, cat] = [await join("ana"), await join("cat")];
    const others = await seedProfiles(1001);
    await seedFollows(others.map((id) => [ana.id, id]));
    const mediaId = await t.run((ctx) =>
      ctx.db.insert("media", {
        ownerId: cat.id,
        purpose: "post",
        status: "attached",
      }),
    );
    const seedPosts = (authorId: Id<"profiles">, count: number) =>
      t.run(async (ctx) => {
        for (let i = 0; i < count; i++)
          await ctx.db.insert("posts", {
            authorId,
            mediaId,
            caption: authorId === cat.id ? "stranger" : "followed",
            likeCount: 0,
            commentCount: 0,
          });
      });
    const load = likeTheApp(ana);

    await seedPosts(others[0], 1);
    // The only match is the last post that one page may look at.
    await seedPosts(cat.id, 329);
    const first = { numItems: 10, cursor: null };
    expect(await load(first)).toEqual(["followed"]);
    expect(load.requests).toBe(1);

    // The same page once others have posted, up to its larger limit and beyond.
    const { continueCursor } = await ana.as.query(api.posts.feed, {
      paginationOpts: first,
    });
    for (const more of [330, 660]) {
      await seedPosts(cat.id, more);
      load.requests = 0;
      expect(await load({ ...first, endCursor: continueCursor })).toEqual([
        "followed",
      ]);
    }
  });

  /**
   * A page on a phone that showed 20 posts, after `more` came in. Convex's
   * limits apply, also to seeding, which is why that's done in batches.
   */
  async function livePage(count: number, more: number) {
    const { t, join, seedProfiles, seedFollows } = backend({
      transactionLimits: true,
    });
    const ana = await join("ana");
    const others: Id<"profiles">[] = [];
    for (let i = 0; i < count; i += 250)
      others.push(...(await seedProfiles(Math.min(250, count - i), `p${i}_`)));
    await seedFollows(others.map((id) => [ana.id, id]));
    let posted = 0;
    /** Each by someone else, which costs the most to show. */
    const seedPosts = (number: number) =>
      t.run(async (ctx) => {
        for (let i = 0; i < number; i++) {
          const authorId = others[posted % count];
          const mediaId = await ctx.db.insert("media", {
            ownerId: authorId,
            purpose: "post",
            status: "attached",
          });
          await ctx.db.insert("posts", {
            authorId,
            mediaId,
            caption: String(posted++),
            likeCount: 0,
            commentCount: 0,
          });
        }
      });
    await seedPosts(30);
    const newest = await ana.as.query(api.posts.feed, page(10));
    // The second page, with everyone's posts between two cursors.
    const { continueCursor } = await ana.as.query(
      api.posts.feed,
      page(10, newest.continueCursor),
    );
    for (let i = 0; i < more; i += 100) await seedPosts(100);
    return {
      ana,
      live: { numItems: 10, cursor: null, endCursor: continueCursor },
      /** The captions of the newest posts, after skipping some. */
      expected: (length: number, skip = 0) =>
        Array.from({ length }, (_, i) => String(more + 29 - skip - i)),
    };
  }

  // convex-test has no indexes: each lookup goes through the whole table. With
  // 1,000 follows that's up to 3,000 times for one page, so loading every page
  // of 600 new posts took over 30 seconds on CI. So these load every page with
  // few lookups, the next test does with 1,000 follows but fewer posts, and the
  // one after it checks the limits on the pages that need the most lookups.
  test.each([
    [10, 600],
    // One more than can be merged, which takes few lookups.
    [1001, 1000],
  ])(
    "with %i follows, a live page that grew by %i has every post once, in order",
    async (count, more) => {
      const { ana, live, expected } = await livePage(count, more);
      const load = likeTheApp(ana);
      expect(await load(live)).toEqual(expected(more + 20));
      expect(await load({ numItems: 1000, cursor: null })).not.toEqual([]);
    },
    30_000,
  );

  // The most follows that are merged, with every page loaded. Few enough posts to
  // stay fast, but enough that the live page has to be split more than once.
  test("with 1,000 follows, all 220 posts of a live page and the whole feed are there once, in order", async () => {
    const { ana, live, expected } = await livePage(1000, 200);
    const load = likeTheApp(ana);
    expect(await load(live)).toEqual(expected(220));
    // The page itself, and two more for each of at least two splits.
    expect(load.requests).toBeGreaterThanOrEqual(5);

    // Scrolling from the top to the very end, which has 10 older posts.
    const { rows, pages } = await all(
      (opts) => ana.as.query(api.posts.feed, opts),
      50,
    );
    expect(rows.map(({ caption }) => caption)).toEqual(expected(230));
    expect(pages).toBeGreaterThanOrEqual(5);
  }, 30_000);

  test("with 1,000 follows, a live page that grew by 600 stays within Convex's limits", async () => {
    const { ana, live, expected } = await livePage(1000, 600);
    const feed = async (paginationOpts: {
      numItems: number;
      cursor: string | null;
      endCursor?: string;
    }) => {
      const result = await ana.as.query(api.posts.feed, { paginationOpts });
      const { pageStatus, splitCursor } = result as {
        pageStatus?: string;
        splitCursor?: string;
      };
      return {
        captions: result.page.map(({ caption }) => caption),
        status: pageStatus,
        split: splitCursor,
        end: result.continueCursor,
      };
    };
    // Too long for one page, so it's cut off and has to be split.
    const whole = await feed(live);
    expect(whole).toMatchObject({
      captions: expected(100),
      status: "SplitRequired",
      end: live.endCursor,
    });
    const split = whole.split!;
    // The two halves the app loads instead. The second has both a start and an
    // end, which takes the most lookups, and is itself still too long. Loading
    // the rest only repeats this with fewer posts.
    const newer = await feed({ ...live, endCursor: split });
    expect(newer.captions).toEqual(expected(50));
    expect(newer.status).not.toBe("SplitRequired");
    const older = await feed({ ...live, cursor: split });
    expect(older).toMatchObject({
      captions: expected(100, 50),
      status: "SplitRequired",
      end: live.endCursor,
    });
    // However many the phone asks for.
    const most = await feed({ numItems: 1000, cursor: null });
    expect(most.captions).toEqual(expected(100));
  }, 30_000);

  test("the follow limit is enforced and explained, and unfollowing still works", async () => {
    const { t, join } = backend();
    const [ana, ben, cat] = [await join("ana"), await join("ben"), await join("cat")];
    await ana.follow(ben.id);
    await t.run((ctx) => ctx.db.patch("profiles", ana.id, { followingCount: 1000 }));
    await expect(ana.follow(cat.id)).rejects.toThrow("up to 1,000 people");
    await ana.follow(ben.id, false);
    await ana.follow(cat.id);
  });

  test("101 conversations are all reachable, and the badge counts the oldest", async () => {
    const { t, join, seedProfiles } = backend();
    const ana = await join("ana");
    const others = await seedProfiles(101);
    await t.run(async (ctx) => {
      for (const [i, otherId] of others.entries()) {
        const conversationId = await ctx.db.insert("conversations", {});
        const lastMessageId = await ctx.db.insert("messages", {
          conversationId,
          senderId: otherId,
          text: `m${i}`,
          clientId: `m${i}`,
        });
        await ctx.db.insert("conversationMembers", {
          conversationId,
          profileId: ana.id,
          otherId,
          lastMessageId,
          lastMessageAt: i,
          unread: i ? 0 : 3,
        });
      }
    });
    const { rows } = await all((opts) => ana.as.query(api.messages.inbox, opts), 30);
    expect(rows).toHaveLength(101);
    expect(rows.at(-1)).toMatchObject({ text: "m0", unread: 3 });
    expect(await ana.as.query(api.messages.unreadTotal)).toBe(3);
    const unread = await all((opts) =>
      ana.as.query(api.messages.inbox, { unreadOnly: true, ...opts }));
    expect(unread.rows.map((row) => row.text)).toEqual(["m0"]);
    expect(await t.query(api.messages.unreadTotal)).toBe(0);
  });

  test("mutual contacts are found behind 201 one-way follows", async () => {
    const { friends, join, seedProfiles, seedFollows } = backend();
    const [ana, ben] = await friends("ana", "ben");
    const cat = await join("cat");
    await cat.follow(ana.id);
    await ana.follow(cat.id);
    const others = await seedProfiles(201);
    await seedFollows(others.map((id) => [ana.id, id]));
    const { rows } = await all((opts) => ana.as.query(api.messages.contacts, opts), 100);
    expect(rows.map((person) => person.id)).toEqual([cat.id, ben.id]);
  });
});

describe("read acknowledgments", () => {
  test("only what was displayed is marked read, and late ones change nothing", async () => {
    const { friends } = backend();
    const [ana, ben] = await friends("ana", "ben");
    const unread = async () =>
      (await ben.as.query(api.messages.thread, { profileId: ana.id }))!.unread;
    const read = (through: Id<"messages">) =>
      ben.as.mutation(api.messages.markRead, { profileId: ana.id, through });
    const one = await ana.send(ben.id, "one");
    const two = await ana.send(ben.id, "two");
    const three = await ana.send(ben.id, "three");
    await read(one);
    expect(await unread()).toBe(2);
    await read(two);
    expect(await unread()).toBe(1);
    // Out of order, as after a reconnection.
    await read(one);
    expect(await unread()).toBe(1);
    // The member's own replies don't count.
    await ben.send(ana.id, "reply");
    expect(await unread()).toBe(1);
    expect(await ben.as.query(api.messages.unreadTotal)).toBe(1);
    await read(three);
    expect(await unread()).toBe(0);
    await ana.send(ben.id, "four");
    await read(three);
    expect(await unread()).toBe(1);
  });

  test("a message from another conversation is no acknowledgment", async () => {
    const { friends, join } = backend();
    const [ana, ben] = await friends("ana", "ben");
    const cat = await join("cat");
    await cat.follow(ben.id);
    await ben.follow(cat.id);
    await ana.send(ben.id, "hi");
    const elsewhere = await cat.send(ben.id, "hey");
    await ben.as.mutation(api.messages.markRead, {
      profileId: ana.id,
      through: elsewhere,
    });
    expect(await ben.as.query(api.messages.unreadTotal)).toBe(2);
  });
});

test("a client ID can't be reused for a different message", async () => {
  const { friends, join } = backend();
  const [ana, ben] = await friends("ana", "ben");
  const cat = await join("cat");
  await cat.follow(ana.id);
  await ana.follow(cat.id);
  const mediaId = await ana.upload("message", ben.id);
  const clientId = "same";
  const id = await ana.send(ben.id, "hi", { clientId, mediaId });
  expect(await ana.send(ben.id, " hi ", { clientId, mediaId })).toBe(id);
  const other = await ana.upload("message", ben.id);
  for (const send of [
    () => ana.send(cat.id, "hi", { clientId, mediaId }),
    () => ana.send(ben.id, "changed", { clientId, mediaId }),
    () => ana.send(ben.id, "hi", { clientId, mediaId: other }),
    () => ana.send(ben.id, "hi", { clientId }),
  ])
    await expect(send()).rejects.toThrow("already sent differently");
  // Another member's ID is their own.
  await ben.send(ana.id, "hello", { clientId });
});

describe("presence", () => {
  test("a room token shows nothing to anyone but its owner", async () => {
    const { t, friends, join } = backend();
    const [ana, ben] = await friends("ana", "ben");
    const cat = await join("cat");
    const { roomToken, sessionToken } = await ben.as.mutation(
      api.presence.heartbeat,
      { roomId: "", userId: "", sessionId: "s", interval: 30000 },
    );
    const list = (who: { query: typeof t.query }) =>
      who.query(api.presence.list, { roomToken });
    expect(await list(t)).toEqual([]);
    for (const { as } of [ana, cat]) expect(await list(as)).toEqual([]);
    expect(await list(ben.as)).toMatchObject([{ userId: ben.id, online: true }]);
    // The app sends this without a login as it closes.
    expect(await t.mutation(api.presence.disconnect, { sessionToken })).toBeNull();
    expect(await list(ben.as)).toMatchObject([{ online: false }]);
  });
});

test("a goodbye that arrives late doesn't take a returning member offline", async () => {
  const { t, friends } = backend();
  const [ana, ben] = await friends("ana", "ben");
  await ben.send(ana.id, "hi");
  const beat = (sessionId: string) =>
    ben.as.mutation(api.presence.heartbeat, {
      roomId: "",
      userId: "",
      sessionId,
      interval: 30000,
    });
  const online = async () =>
    (await ana.as.query(api.messages.inbox, page())).page[0].online;
  const { sessionToken } = await beat("before");
  await beat("after");
  await t.mutation(api.presence.disconnect, { sessionToken });
  expect(await online()).toBe(true);
});

describe("first sign-in", () => {
  const picture = "https://img.clerk.com/abc";
  const person = (t: ReturnType<typeof backend>["t"], pictureUrl?: string) =>
    t.withIdentity({
      subject: "new",
      tokenIdentifier: "test|new",
      name: "Real Name",
      pictureUrl,
    });
  const names = { username: "new.one", displayName: "Newbie" };

  test("nothing is public until the member confirms it", async () => {
    const { t, join } = backend();
    const ana = await join("ana");
    const as = person(t, picture);
    expect(await as.query(api.profiles.setup)).toEqual({ picture });
    expect(await as.query(api.profiles.me)).toBeNull();
    expect(await ana.as.query(api.profiles.suggestions)).toEqual([]);
    expect(await as.query(api.profiles.usernameAvailable, { username: "ANA" })).toBe(false);
    expect(await as.query(api.profiles.usernameAvailable, { username: "new.one" })).toBe(true);
    await as.mutation(api.profiles.create, { ...names, usePicture: false });
    expect(await as.query(api.profiles.setup)).toBeNull();
    const [seen] = await ana.as.query(api.profiles.suggestions);
    expect(seen).toMatchObject(names);
    expect(seen.avatar).toBeUndefined();
    expect(JSON.stringify(seen)).not.toContain("Real Name");
  });

  test.each([
    [picture, picture],
    ["https://img.clerk.com.evil.example/a", undefined],
    ["https://evil.example/https://img.clerk.com/", undefined],
    ["http://img.clerk.com/a", undefined],
    [`https://img.clerk.com/${"a".repeat(1000)}`, undefined],
    ["not a url", undefined],
    [undefined, undefined],
  ])("the token's picture %s is used only from Clerk", async (url, expected) => {
    const { t } = backend();
    const as = person(t, url);
    await as.mutation(api.profiles.create, { ...names, usePicture: true });
    expect((await as.query(api.profiles.me))!.avatar).toBe(expected);
  });

  test("the phone can't supply a picture, and names are validated", async () => {
    const { t } = backend();
    const as = person(t);
    await expect(
      as.mutation(api.profiles.create, {
        ...names,
        usePicture: true,
        imageUrl: "https://img.clerk.com/someone-else",
      } as never),
    ).rejects.toThrow();
    for (const bad of [{ username: "a b" }, { displayName: " " }, { displayName: "x".repeat(33) }])
      await expect(
        as.mutation(api.profiles.create, { ...names, ...bad, usePicture: false }),
      ).rejects.toThrow();
    await expect(
      t.mutation(api.profiles.create, { ...names, usePicture: false }),
    ).rejects.toThrow("Sign in");
  });

  test("two people claiming one username can't both get it", async () => {
    const { t } = backend();
    const claims = ["1", "2"].map((subject) =>
      t
        .withIdentity({ subject, tokenIdentifier: `test|${subject}` })
        .mutation(api.profiles.create, { ...names, usePicture: false }),
    );
    const results = await Promise.allSettled(claims);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});

describe("people search", () => {
  test.each([
    ["@ana", "ana"],
    ["  Ana   Lee ", "Ana Lee"],
    ["ana.lee", "ana lee"],
    ["José", "José"],
    ["🎉", ""],
    [Array.from({ length: 40 }, (_, i) => `w${i}`).join(" "), "w0 w1 w2 w3 w4 w5 w6 w7"],
    ["a.".repeat(500), "a a a a a a a a"],
    ["x".repeat(5000), "x".repeat(32)],
  ])("%s is searched as %s", (input, expected) => {
    expect(searchTerm(input)).toBe(expected);
  });

  test("odd input returns people or nothing, never an error", async () => {
    const { join } = backend();
    const ana = await join("ana");
    const search = (term: string) => ana.as.query(api.profiles.search, { term });
    expect(await search("@ana")).toMatchObject([{ username: "ana" }]);
    expect(await search("a b c d e f g h i j k l m n o p q r s t")).toBeInstanceOf(Array);
    expect(await search("🎉")).toEqual([]);
    expect(await search("  ")).toHaveLength(1);
    expect(await search("@")).toHaveLength(1);
  });
});
