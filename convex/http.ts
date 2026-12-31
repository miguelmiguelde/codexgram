import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";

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

export default http;
