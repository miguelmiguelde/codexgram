import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { env, httpAction, type ActionCtx } from "./_generated/server";
import { isFromClerk } from "./model/clerk";

const http = httpRouter();

const refuse = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Answers `/<kind>/<id>/<size>` with a photo, from the first address `find`
 * returns that has it. None means the caller may not see it. Every request
 * needs the member's sign-in token, so a copied link is useless. Anyone else
 * gets the same answer as for a photo that doesn't exist.
 *
 * There are no CORS headers on purpose. Web is outside v1 (see PLAN.md), and
 * the phone apps don't need them.
 */
const photos = (
  find: (
    ctx: ActionCtx,
    id: string,
    size: string,
    position?: string,
  ) => Promise<string[]>,
) =>
  httpAction(async (ctx, request) => {
    // Throws for a forged or expired token.
    const identity = await ctx.auth.getUserIdentity().catch(() => null);
    if (!identity) return refuse(401);
    const [, kind, id, size, position] = new URL(request.url).pathname.split("/");
    const urls = await find(ctx, id, size, position);
    if (!urls.length) return refuse(404);
    let image: Response | undefined;
    for (const url of urls) {
      // A lost connection to one address says nothing about the next.
      image = await fetch(url).catch(() => undefined);
      if (image?.ok) break;
    }
    if (!image?.ok) {
      // Not the URL, which would open the photo for anyone reading the logs.
      // An error could contain it too.
      console.error(
        `Photo ${kind}/${id} failed: ${image?.status ?? "no connection"}`,
      );
      return refuse(502);
    }
    return new Response(image.body, {
      headers: {
        "Content-Type": image.headers.get("Content-Type") ?? "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

/**
 * Answers `/<kind>/<id>` with a video, or the part of it that's asked for, by
 * the same rules as for photos. Players ask for a video in parts, and an iPhone
 * can't play it otherwise.
 */
const videos = (
  find: (ctx: ActionCtx, id: string) => Promise<string | null>,
) =>
  httpAction(async (ctx, request) => {
    const identity = await ctx.auth.getUserIdentity().catch(() => null);
    if (!identity) return refuse(401);
    const [, kind, id, rest] = new URL(request.url).pathname.split("/");
    const url = rest === undefined ? await find(ctx, id) : null;
    if (!url) return refuse(404);
    // One part, which is all that players ask for. Anything else gets it whole,
    // which is allowed.
    const range = request.headers.get("Range")?.trim();
    const isPart = !!range && /^bytes=(\d+-\d*|-\d+)$/.test(range);
    const video = await fetch(url, {
      headers: isPart ? { Range: range } : {},
    }).catch(() => undefined);
    if (!video || ![200, 206, 416].includes(video.status)) {
      // Not the URL, for the same reason as above.
      console.error(
        `Video ${kind}/${id} failed: ${video?.status ?? "no connection"}`,
      );
      return refuse(502);
    }
    const headers = new Headers({
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    for (const name of ["Content-Length", "Content-Range"]) {
      const value = video.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (video.status === 416) {
      headers.delete("Content-Length");
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Type", "video/mp4");
    return new Response(video.body, { status: video.status, headers });
  });

/**
 * Chat photos, for members of the conversation. A message with several has them
 * at `/chat-photos/<id>/<size>/<position>`. Without one it's the first that
 * the member can still see.
 */
http.route({
  pathPrefix: "/chat-photos/",
  method: "GET",
  handler: photos(async (ctx, messageId, size, position) =>
    (size === "full" || size === "thumbnail") &&
    (position === undefined || /^\d$/.test(position))
      ? await ctx.runQuery(internal.messages.photoUrl, {
          messageId,
          position: position === undefined ? undefined : Number(position),
          size: size === "full" ? "chat" : "chatThumbnail",
        })
      : [],
  ),
});

/** Stories, for their owner and followers, until they expire. */
http.route({
  pathPrefix: "/story-photos/",
  method: "GET",
  handler: photos(async (ctx, id, size) =>
    size === "full"
      ? await ctx.runQuery(internal.stories.photoUrl, { id, now: Date.now() })
      : [],
  ),
});

/** Videos in stories, for the same members and as long. */
http.route({
  pathPrefix: "/story-videos/",
  method: "GET",
  handler: videos((ctx, id) =>
    ctx.runQuery(internal.stories.videoUrl, { id, now: Date.now() }),
  ),
});

/** Videos in posts, for signed-in members. */
http.route({
  pathPrefix: "/videos/",
  method: "GET",
  handler: videos((ctx, mediaId) =>
    ctx.runQuery(internal.videos.url, { mediaId }),
  ),
});

/** Posts and profile pictures, for signed-in members. */
http.route({
  pathPrefix: "/photos/",
  method: "GET",
  handler: photos(async (ctx, mediaId, size) =>
    size === "full" || size === "thumbnail" || size === "avatar"
      ? await ctx.runQuery(internal.media.photoUrl, { mediaId, size })
      : [],
  ),
});

/**
 * Clerk reports deleted accounts here, so their phones get no more
 * notifications. Anything that Clerk didn't sign is refused.
 */
http.route({
  path: "/clerk-webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await request.text();
    if (!(await isFromClerk(request.headers, body))) return refuse(401);
    const { type, data } = JSON.parse(body);
    if (type === "user.deleted" && typeof data?.id === "string")
      await ctx.runMutation(internal.push.forgetMember, {
        tokenIdentifier: `${env.CLERK_JWT_ISSUER_DOMAIN}|${data.id}`,
      });
    return refuse(204);
  }),
});

export default http;
