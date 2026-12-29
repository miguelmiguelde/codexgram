/// <reference types="vite/client" />
import presence from "@convex-dev/presence/test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

export const page = (numItems = 20, cursor: string | null = null) => ({
  paginationOpts: { numItems, cursor },
});

/** A stand-in for Cloudinary that remembers which files exist. */
export function fakeCloudinary() {
  const files = new Set<string>();
  const calls: { method: string; id: string }[] = [];
  /** Return a response to override the usual answer. */
  const rules: ((
    method: string,
    id: string,
  ) => Response | Promise<Response> | undefined)[] = [];
  const details = { width: 1200, height: 800, version: 7 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: { body?: URLSearchParams }) => {
      const method =
        /\/image\/(rename|destroy)$/.exec(input)?.[1] ??
        (input.includes("/resources/") ? "lookup" : "deliver");
      const id =
        init?.body?.get("from_public_id") ??
        init?.body?.get("public_id") ??
        input.slice(input.indexOf("codexgram/"));
      calls.push({ method, id });
      for (const rule of rules) {
        const response = rule(method, id);
        if (response) return response;
      }
      if (method === "destroy")
        return Response.json({ result: files.delete(id) ? "ok" : "not found" });
      if (!files.has(id)) return new Response("", { status: 404 });
      if (method === "rename") {
        files.delete(id);
        files.add(init!.body!.get("to_public_id")!);
      }
      return method === "deliver"
        ? new Response("pixels", { headers: { "Content-Type": "image/webp" } })
        : Response.json(details);
    }),
  );
  return { files, calls, rules };
}

export function backend({
  transactionLimits = false,
  /** Replaces files of the backend. Loaded anew for every function call. */
  replaced = {} as typeof modules,
} = {}) {
  const cloudinary = fakeCloudinary();
  const t = convexTest({
    schema,
    modules: { ...modules, ...replaced },
    transactionLimits,
  });
  rateLimiter.register(t);
  presence.register(t);
  let sent = 0;
  async function join(name: string) {
    const as = t.withIdentity({
      subject: name,
      tokenIdentifier: `test|${name}`,
    });
    await as.mutation(api.profiles.create, {
      username: name,
      displayName: name,
      usePicture: false,
    });
    const { id } = (await as.query(api.profiles.me))!;
    async function authorize(
      purpose: "post" | "avatar" | "message" = "post",
      to?: Id<"profiles">,
    ) {
      const { mediaId, fields } = await as.mutation(api.media.authorizeUpload, {
        purpose,
        to,
      });
      cloudinary.files.add(fields.public_id);
      return mediaId;
    }
    async function upload(...args: Parameters<typeof authorize>) {
      const mediaId = await authorize(...args);
      await as.action(api.media.verify, { mediaId });
      return mediaId;
    }
    return {
      as,
      id,
      authorize,
      upload,
      verify: (mediaId: Id<"media">) =>
        as.action(api.media.verify, { mediaId }),
      async post(caption = "") {
        const mediaId = await upload();
        vi.advanceTimersByTime(5);
        return await as.mutation(api.posts.create, { mediaId, caption });
      },
      follow: (profileId: Id<"profiles">, following = true) =>
        as.mutation(api.follows.set, { profileId, following }),
      send(
        to: Id<"profiles">,
        text: string,
        extra: {
          mediaId?: Id<"media">;
          mediaIds?: Id<"media">[];
          clientId?: string;
        } = {},
      ) {
        vi.advanceTimersByTime(5);
        return as.mutation(api.messages.send, {
          to,
          text,
          clientId: `c${sent++}`,
          ...extra,
        });
      },
    };
  }
  /** Members added straight to the database, without rate limits. */
  const seedProfiles = (count: number, prefix = "p") =>
    t.run(async (ctx) => {
      const ids: Id<"profiles">[] = [];
      for (let i = 0; i < count; i++)
        ids.push(
          await ctx.db.insert("profiles", {
            tokenIdentifier: `seed|${prefix}${i}`,
            username: prefix + i,
            usernameKey: prefix + i,
            displayName: prefix + i,
            bio: "",
            searchText: prefix + i,
            followerCount: 0,
            followingCount: 0,
            postCount: 0,
          }),
        );
      return ids;
    });
  const seedFollows = (pairs: [Id<"profiles">, Id<"profiles">][]) =>
    t.run(async (ctx) => {
      for (const [followerId, followingId] of pairs)
        await ctx.db.insert("follows", { followerId, followingId });
    });
  async function friends(...names: [string, string]) {
    const [a, b] = [await join(names[0]), await join(names[1])];
    await a.follow(b.id);
    await b.follow(a.id);
    return [a, b] as const;
  }
  return { t, join, friends, seedProfiles, seedFollows, ...cloudinary };
}

/** Reads every page of a paginated query. */
export async function all<T>(
  load: (
    opts: ReturnType<typeof page>,
  ) => Promise<{ page: T[]; isDone: boolean; continueCursor: string }>,
  size = 20,
) {
  const rows: T[] = [];
  let pages = 0;
  let cursor: string | null = null;
  for (;;) {
    const result = await load(page(size, cursor));
    rows.push(...result.page);
    pages++;
    if (result.isDone) return { rows, pages };
    if (pages > 200) throw new Error("Pagination never ended");
    cursor = result.continueCursor;
  }
}
