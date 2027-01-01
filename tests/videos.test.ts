import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { jpegSize } from "../convex/model/videos";
import { all, backend, jpeg, page } from "./backend";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const MB = 1024 * 1024;
const fileOf = (id: Id<"media">) => `codexgram/videos/${id}`;

/** Ben follows Ana. Cat follows nobody. */
async function setup() {
  const app = backend({ transactionLimits: true });
  const { t } = app;
  const ana = await app.join("ana");
  const ben = await app.join("ben");
  const cat = await app.join("cat");
  await ben.follow(ana.id);
  const pass = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    for (let i = 0; i < 3; i++) {
      await t.finishInProgressScheduledFunctions();
      vi.advanceTimersByTime(1);
    }
  };
  const rows = <
    T extends "media" | "videos" | "uploads" | "videoPosts" | "mediaDeletions",
  >(
    table: T,
  ) => t.run((ctx) => ctx.db.query(table).collect());
  const post = async (who: typeof ana, caption = "") => {
    const mediaId = await who.uploadVideo();
    vi.advanceTimersByTime(5);
    const id = await who.as.mutation(api.posts.create, { mediaId, caption });
    return { id, mediaId };
  };
  const story = async (who: typeof ana, clientId = "one") => {
    const mediaId = await who.uploadVideo();
    await who.as.mutation(api.stories.publish, { mediaId, clientId });
    const shown = await who.as.query(api.stories.byAuthor, {
      authorId: who.id,
    });
    return { mediaId, ...shown!.stories.at(-1)! };
  };
  return { ...app, ana, ben, cat, pass, rows, post, story };
}

describe("authorizing a video", () => {
  test("signs a private upload that converts in the background", async () => {
    const { ana, rows } = await setup();
    const { mediaId, url, fields } = await ana.as.mutation(
      api.videos.authorize,
      { duration: 60, size: 100 * MB },
    );
    expect(url).toMatch(/\/video\/upload$/);
    expect(fields).toMatchObject({
      public_id: fileOf(mediaId),
      type: "authenticated",
      overwrite: "false",
      eager_async: "true",
    });
    expect(fields.eager.split("|")).toHaveLength(3);
    expect(await rows("videos")).toMatchObject([{ mediaId }]);
  });

  test.each([
    ["a minute and a bit of camera delay", 60.4, 5 * MB, null],
    ["more than a minute", 61, 5 * MB, "up to 60 seconds"],
    ["no length", 0, 5 * MB, "up to 60 seconds"],
    ["a length that isn't a number", NaN, 5 * MB, "up to 60 seconds"],
    ["more than 100 MB", 10, 100 * MB + 1, "smaller than 100 MB"],
    ["an empty file", 10, 0, "smaller than 100 MB"],
  ])("%s", async (_, duration, size, problem) => {
    const { ana, rows } = await setup();
    const asked = ana.as.mutation(api.videos.authorize, { duration, size });
    if (problem) {
      // The phone mustn't offer to send it again.
      await expect(asked).rejects.toMatchObject({
        data: {
          code: "video_refused",
          message: expect.stringContaining(problem),
        },
      });
      expect(await rows("media")).toEqual([]);
    } else await expect(asked).resolves.toBeTruthy();
  });

  test("needs a member", async () => {
    const { t } = await setup();
    await expect(
      t.mutation(api.videos.authorize, { duration: 5, size: MB }),
    ).rejects.toThrow();
  });

  test("has an hourly limit of its own", async () => {
    const { ana } = await setup();
    for (let i = 0; i < 20; i++) await ana.authorizeVideo();
    await expect(ana.authorizeVideo()).rejects.toThrow();
    // Photos still have room.
    await expect(ana.authorize()).resolves.toBeTruthy();
  });

  test("stops while uploads are paused", async () => {
    const { ana } = await setup();
    vi.stubEnv("PHOTO_UPLOADS_PAUSED", "all");
    await expect(ana.authorizeVideo()).rejects.toThrow("paused");
    vi.unstubAllEnvs();
  });
});

describe("checking a video", () => {
  test("waits for the conversion, then takes the size it's shown at", async () => {
    const { ana, video, calls, rows } = await setup();
    video.converted = false;
    const mediaId = await ana.authorizeVideo();
    for (let i = 0; i < 3; i++)
      expect(await ana.verifyVideo(mediaId)).toEqual({ isReady: false });
    await expect(
      ana.as.mutation(api.posts.create, { mediaId, caption: "" }),
    ).rejects.toThrow("The video didn’t finish uploading.");
    video.converted = true;
    expect(await ana.verifyVideo(mediaId)).toEqual({ isReady: true });
    expect(await ana.verifyVideo(mediaId)).toEqual({ isReady: true });
    // Only the first check uses up the hourly quota.
    expect(calls.filter(({ method }) => method === "lookup")).toHaveLength(1);
    expect(await rows("media")).toMatchObject([
      { status: "ready", width: 720, height: 1280, version: 7 },
    ]);
  });

  test("a video that can't be asked for in parts yet isn't ready", async () => {
    const { ana, rules } = await setup();
    const mediaId = await ana.authorizeVideo();
    rules.push((method) =>
      method === "deliver"
        ? new Response("whole", { headers: { "Content-Type": "video/mp4" } })
        : undefined,
    );
    expect(await ana.verifyVideo(mediaId)).toEqual({ isReady: false });
    rules.length = 0;
    expect(await ana.verifyVideo(mediaId)).toEqual({ isReady: true });
  });

  test.each([
    ["is too long", { duration: 75 }, "up to 60 seconds"],
    ["has no length", { duration: undefined }, "can’t be used"],
    ["is too large", { bytes: 101 * MB }, "smaller than 100 MB"],
  ])(
    "one that %s after all is refused and deleted, whatever the phone said",
    async (_, details, problem) => {
      const { ana, video, files, rows, pass } = await setup();
      Object.assign(video, details);
      const mediaId = await ana.authorizeVideo(10);
      await expect(ana.verifyVideo(mediaId)).rejects.toThrow(problem);
      expect(await rows("media")).toEqual([]);
      expect(await rows("videos")).toEqual([]);
      expect(await rows("uploads")).toEqual([]);
      await pass(11 * MINUTE);
      expect([...files]).toEqual([]);
      expect(await rows("mediaDeletions")).toHaveLength(1);
      await pass(65 * MINUTE);
      expect(await rows("mediaDeletions")).toEqual([]);
    },
  );

  test("one that never converts is given up", async () => {
    const { ana, video, files, rows, pass } = await setup();
    video.converted = false;
    const mediaId = await ana.authorizeVideo();
    await ana.verifyVideo(mediaId);
    vi.advanceTimersByTime(16 * MINUTE);
    await expect(ana.verifyVideo(mediaId)).rejects.toThrow("can’t be used");
    await pass(11 * MINUTE);
    expect(await rows("media")).toEqual([]);
    expect([...files]).toEqual([]);
  });

  test("an upload that didn't finish can be tried again", async () => {
    const { ana, files } = await setup();
    const mediaId = await ana.authorizeVideo();
    files.clear();
    await expect(ana.verifyVideo(mediaId)).rejects.toThrow(
      "didn’t finish uploading",
    );
    await expect(ana.verifyVideo(mediaId)).rejects.toThrow("Try again in");
    files.add(fileOf(mediaId));
    vi.advanceTimersByTime(3000);
    expect(await ana.verifyVideo(mediaId)).toEqual({ isReady: true });
  });

  test("nobody else can check it, and a photo isn't one", async () => {
    const { ana, ben } = await setup();
    const mediaId = await ana.authorizeVideo();
    await expect(ben.verifyVideo(mediaId)).rejects.toThrow("can’t be used");
    const photo = await ana.authorize();
    await expect(ana.verifyVideo(photo)).rejects.toThrow("can’t be used");
  });

  test("given up during the check, it leaves nothing", async () => {
    const { ana, rules, files, rows, pass } = await setup();
    const mediaId = await ana.authorizeVideo();
    rules.push((method) => {
      if (method !== "deliver") return undefined;
      rules.length = 0;
      return ana.as
        .mutation(api.media.abandon, { mediaIds: [mediaId] })
        .then(() => new Response("", { status: 423 }));
    });
    await expect(ana.verifyVideo(mediaId)).rejects.toThrow("uploaded again");
    expect(await rows("media")).toEqual([]);
    await pass(11 * MINUTE);
    expect([...files]).toEqual([]);
  });
});

describe("a video post", () => {
  test("is in every list, with its path, length and ratio", async () => {
    const { ana, ben, post } = await setup();
    const { id, mediaId } = await post(ana, "Waves");
    const expected = {
      id,
      photo: `/photos/${mediaId}/full`,
      ratio: 720 / 1280,
      measured: true,
      video: { path: `/videos/${mediaId}`, duration: 12.5 },
    };
    const authorId = ana.id;
    for (const list of [
      await ben.as.query(api.posts.feed, page()),
      await ben.as.query(api.posts.explore, page()),
      await ben.as.query(api.posts.byAuthor, { authorId, ...page() }),
      await ben.as.query(api.videos.byAuthor, { authorId, ...page() }),
    ])
      expect(list.page).toMatchObject([expected]);
    expect(await ben.as.query(api.posts.get, { id })).toMatchObject(expected);
  });

  test("the Videos tab has a member's videos only, in pages", async () => {
    const { ana, ben, post } = await setup();
    const made: Id<"posts">[] = [];
    for (let i = 0; i < 5; i++) {
      made.unshift((await post(ana)).id);
      await ana.post("photo");
    }
    await post(ben);
    const { rows, pages } = await all(
      (opts) =>
        ben.as.query(api.videos.byAuthor, { authorId: ana.id, ...opts }),
      2,
    );
    expect(rows.map(({ id }) => id)).toEqual(made);
    expect(pages).toBeGreaterThan(2);
    const photos = await ben.as.query(api.posts.explore, page());
    expect(photos.page.filter(({ video }) => video)).toHaveLength(6);
  });

  test("the Videos tab is empty for guests and unknown members", async () => {
    const { t, ana, post } = await setup();
    await post(ana);
    for (const [who, authorId] of [
      [t, ana.id],
      [ana.as, "nobody"],
    ] as const)
      expect(
        (await who.query(api.videos.byAuthor, { authorId, ...page() })).page,
      ).toEqual([]);
  });

  test("publishing it twice makes one post", async () => {
    const { ana, rows } = await setup();
    const mediaId = await ana.uploadVideo();
    const ids = [];
    for (let i = 0; i < 2; i++)
      ids.push(
        await ana.as.mutation(api.posts.create, { mediaId, caption: "" }),
      );
    expect(ids[0]).toBe(ids[1]);
    expect(await rows("videoPosts")).toHaveLength(1);
    expect((await ana.as.query(api.profiles.me))?.posts).toBe(1);
  });

  test("deleting it deletes everything about it", async () => {
    const { ana, ben, post, files, rows, pass } = await setup();
    const { id, mediaId } = await post(ana);
    await expect(ben.as.mutation(api.posts.remove, { id })).rejects.toThrow();
    await ana.as.mutation(api.posts.remove, { id });
    expect((await ben.as.fetch(`/videos/${mediaId}`)).status).toBe(404);
    await pass(1);
    expect([...files]).toEqual([]);
    for (const table of [
      "media",
      "videos",
      "uploads",
      "videoPosts",
      "mediaDeletions",
    ] as const)
      expect(await rows(table), table).toEqual([]);
  });

  test("a failed deletion is tried again", async () => {
    const { ana, post, files, rules, rows, pass } = await setup();
    const { id } = await post(ana);
    rules.push((method) =>
      method === "destroy" ? new Response("", { status: 500 }) : undefined,
    );
    await ana.as.mutation(api.posts.remove, { id });
    await pass(1);
    expect(files.size).toBe(1);
    rules.length = 0;
    await pass(2 * MINUTE);
    expect(files.size).toBe(0);
    expect(await rows("mediaDeletions")).toEqual([]);
  });
});

describe("the video's address", () => {
  test("gives members the whole video or the part they ask for", async () => {
    const { ben, ana, post } = await setup();
    const { mediaId } = await post(ana);
    const get = async (range?: string) => {
      const response = await ben.as.fetch(`/videos/${mediaId}`, {
        headers: range ? { Range: range } : {},
      });
      const { status, headers } = response;
      return [status, headers.get("Content-Range"), await response.text()];
    };
    expect(await get()).toEqual([200, null, "0123456789"]);
    expect(await get("bytes=0-1")).toEqual([206, "bytes 0-1/10", "01"]);
    expect(await get("bytes=7-")).toEqual([206, "bytes 7-9/10", "789"]);
    expect(await get("bytes=-3")).toEqual([206, "bytes 7-9/10", "789"]);
    expect(await get("bytes=50-")).toEqual([416, "bytes */10", ""]);
    expect(await get("bytes=0-1,4-5")).toEqual([200, null, "0123456789"]);
    const { headers } = await ben.as.fetch(`/videos/${mediaId}`);
    expect(headers.get("Content-Type")).toBe("video/mp4");
    expect(headers.get("Accept-Ranges")).toBe("bytes");
    expect(headers.get("Cache-Control")).toBe("private, no-store");
  });

  test("gives nothing to guests, or for what isn't a posted video", async () => {
    const { t, ana, ben, post, story } = await setup();
    const { mediaId } = await post(ana);
    const status = async (
      path: string,
      who: typeof ben.as | typeof t = ben.as,
    ) => (await who.fetch(path)).status;
    expect(await status(`/videos/${mediaId}`, t)).toBe(401);
    expect(await status("/videos/nothing")).toBe(404);
    expect(await status(`/videos/${mediaId}/original`)).toBe(404);
    // Not published yet, not even for its owner.
    const draft = await ana.uploadVideo();
    expect(await status(`/videos/${draft}`, ana.as)).toBe(404);
    // A story has its own address, with its own rules.
    const { mediaId: hidden } = await story(ana);
    expect(await status(`/videos/${hidden}`)).toBe(404);
    expect(await status(`/photos/${hidden}/full`)).toBe(404);
    const photo = await ana.upload();
    await ana.as.mutation(api.posts.create, { mediaId: photo, caption: "" });
    expect(await status(`/videos/${photo}`)).toBe(404);
  });

  test("its first frame is where photos are", async () => {
    const { ben, ana, post } = await setup();
    const { mediaId } = await post(ana);
    for (const size of ["full", "thumbnail"]) {
      const response = await ben.as.fetch(`/photos/${mediaId}/${size}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("image/jpeg");
    }
  });

  test("a failure doesn't put the private link in the logs", async () => {
    const { ben, ana, post, rules } = await setup();
    const { mediaId } = await post(ana);
    rules.push(() => new Response("", { status: 500 }));
    expect((await ben.as.fetch(`/videos/${mediaId}`)).status).toBe(502);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "cloudinary.com",
    );
  });
});

describe("a video story", () => {
  test("only followers can play it, until it's a day old", async () => {
    const { ana, ben, cat, story, files, rows, pass, t } = await setup();
    const { id, video, mediaId, expiresAt } = await story(ana);
    expect(video).toEqual({ path: `/story-videos/${id}`, duration: 12.5 });
    const status = async (who: typeof ben.as | typeof t) => [
      (await who.fetch(`/story-videos/${id}`)).status,
      (await who.fetch(`/story-photos/${id}/full`)).status,
    ];
    expect(await status(ana.as)).toEqual([200, 200]);
    expect(await status(ben.as)).toEqual([200, 200]);
    expect(await status(cat.as)).toEqual([404, 404]);
    expect(await status(t)).toEqual([401, 401]);
    expect(files.has(fileOf(mediaId))).toBe(true);
    // Before anything cleaned up.
    vi.setSystemTime(expiresAt);
    expect(await status(ben.as)).toEqual([404, 404]);
    await pass(24 * HOUR);
    expect(await rows("media")).toEqual([]);
    expect(await rows("videos")).toEqual([]);
    expect([...files]).toEqual([]);
  });

  test("goes along with photos, and is shared once", async () => {
    const { ana, ben, story } = await setup();
    const photo = await ana.upload();
    await ana.as.mutation(api.stories.publish, {
      mediaId: photo,
      clientId: "photo",
    });
    vi.advanceTimersByTime(5);
    await story(ana, "video");
    const again = await ana.uploadVideo();
    await ana.as.mutation(api.stories.publish, {
      mediaId: again,
      clientId: "video",
    });
    const shown = await ben.as.query(api.stories.byAuthor, {
      authorId: ana.id,
    });
    expect(shown?.stories.map(({ video }) => !!video)).toEqual([false, true]);
  });

  test("deleting it deletes its video", async () => {
    const { ana, story, files, rows, pass } = await setup();
    const { id } = await story(ana);
    await ana.as.mutation(api.stories.remove, { id });
    await pass(1);
    expect([...files]).toEqual([]);
    expect(await rows("videos")).toEqual([]);
  });

  test("a photo story has no video", async () => {
    const { ana, ben } = await setup();
    const mediaId = await ana.upload();
    await ana.as.mutation(api.stories.publish, { mediaId, clientId: "a" });
    const shown = await ben.as.query(api.stories.byAuthor, {
      authorId: ana.id,
    });
    const [{ id, video }] = shown!.stories;
    expect(video).toBeUndefined();
    expect((await ben.as.fetch(`/story-videos/${id}`)).status).toBe(404);
  });
});

describe("a video that's given up", () => {
  test("removes an early file and checks again after the signature expires", async () => {
    const { ana, ben, files, rows, pass } = await setup();
    const mediaId = await ana.authorizeVideo();
    await ben.as.mutation(api.media.abandon, { mediaIds: [mediaId] });
    expect(await rows("media")).toHaveLength(1);
    await ana.as.mutation(api.media.abandon, { mediaIds: [mediaId] });
    expect(await rows("media")).toEqual([]);
    expect(await rows("videos")).toEqual([]);
    await pass(11 * MINUTE);
    expect([...files]).toEqual([]);
    expect(await rows("mediaDeletions")).toHaveLength(1);
    files.add(fileOf(mediaId));
    await pass(65 * MINUTE);
    expect([...files]).toEqual([]);
    expect(await rows("mediaDeletions")).toEqual([]);
  });

  test("a missing file can arrive in the last minute, and a failed final check retries", async () => {
    const { ana, pass, files, rows, rules, calls } = await setup();
    const { mediaId } = await ana.as.mutation(api.videos.authorize, {
      duration: 45,
      size: 90 * MB,
    });
    await ana.as.mutation(api.media.abandon, { mediaIds: [mediaId] });
    await pass(11 * MINUTE);
    expect(calls.filter((c) => c.method === "destroy")).toHaveLength(1);
    await pass(48 * MINUTE);
    expect(await rows("mediaDeletions")).toHaveLength(1);
    files.add(fileOf(mediaId));
    rules.push(() => new Response("", { status: 503 }));
    await pass(17 * MINUTE);
    expect(files.has(fileOf(mediaId))).toBe(true);
    expect(await rows("mediaDeletions")).toHaveLength(1);
    rules.length = 0;
    await pass(2 * MINUTE);
    expect(files.size).toBe(0);
    expect(await rows("mediaDeletions")).toEqual([]);
  });

  test.each([false, true])(
    "cleanup protects published posts and stories even with missing media rows (%s)",
    async (missing) => {
      const { t, ana, post, story, pass, files, rows } = await setup();
      const published = [await post(ana), await story(ana)];
      for (const { mediaId } of published) {
        if (missing) await t.run((ctx) => ctx.db.delete("media", mediaId));
        const id = await t.run((ctx) =>
          ctx.db.insert("mediaDeletions", {
            publicId: fileOf(mediaId),
            attempts: 1,
            overdueAt: Date.now(),
          }),
        );
        await t.action(internal.media.runDeletion, { id });
      }
      await pass(80 * MINUTE);
      expect(files).toEqual(
        new Set(published.map(({ mediaId }) => fileOf(mediaId))),
      );
      expect(await rows("mediaDeletions")).toEqual([]);
    },
  );

  test("stays if it was posted after all", async () => {
    const { ana, post, files, pass } = await setup();
    const { id, mediaId } = await post(ana);
    await ana.as.mutation(api.media.abandon, { mediaIds: [mediaId] });
    await pass(11 * MINUTE);
    expect(files.size).toBe(1);
    expect(await ana.as.query(api.posts.get, { id })).toBeTruthy();
  });

  test("goes after a day if the phone never came back", async () => {
    const { ana, files, rows, pass } = await setup();
    await ana.authorizeVideo();
    await ana.uploadVideo();
    await pass(24 * HOUR);
    await pass(11 * MINUTE);
    expect(await rows("media")).toEqual([]);
    expect([...files]).toEqual([]);
  });
});

test("moving old photos leaves videos where they are", async () => {
  const { t, ana, post, files } = await setup();
  const { mediaId } = await post(ana);
  const result = await t.action(internal.media.moveOldPhotos, {
    before: Date.now() + 1,
  });
  expect(result).toEqual({ moved: 0, failed: 0 });
  expect([...files]).toEqual([fileOf(mediaId)]);
});

describe("reading a JPEG's size", () => {
  test("from its header", () => {
    expect(jpegSize(jpeg(1280, 720))).toEqual({ width: 1280, height: 720 });
  });
  test("not from something else, or from too little of it", () => {
    expect(jpegSize(new Uint8Array())).toBeNull();
    expect(jpegSize(new TextEncoder().encode("<html>"))).toBeNull();
    expect(jpegSize(jpeg(1280, 720).slice(0, 12))).toBeNull();
  });
});
