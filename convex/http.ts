import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";

const http = httpRouter();

const refuse = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Answers `/<kind>/<id>/<size>` with a photo, if `find` says the caller may see
 * it. Every request needs the member's sign-in token, so a copied link is
 * useless. Anyone else gets the same answer as for a photo that doesn't exist.
 *
 * There are no CORS headers on purpose. Web is outside v1 (see PLAN.md), and
 * the phone apps don't need them.
 */
const photos = (
  find: (ctx: ActionCtx, id: string, size: string) => Promise<string | null>,
) =>
  httpAction(async (ctx, request) => {
    // Throws for a forged or expired token.
    const identity = await ctx.auth.getUserIdentity().catch(() => null);
    if (!identity) return refuse(401);
    const [, kind, id, size] = new URL(request.url).pathname.split("/");
    const url = await find(ctx, id, size);
    if (!url) return refuse(404);
    const image = await fetch(url);
    if (!image.ok) {
      // Not the URL, which would open the photo for anyone reading the logs.
      console.error(`Photo ${kind}/${id} failed: ${image.status}`);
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

/** Chat photos, for members of the conversation. */
http.route({
  pathPrefix: "/chat-photos/",
  method: "GET",
  handler: photos(async (ctx, messageId, size) =>
    size === "full" || size === "thumbnail"
      ? await ctx.runQuery(internal.messages.photoUrl, {
          messageId,
          size: size === "full" ? "chat" : "chatThumbnail",
        })
      : null,
  ),
});

/** Posts and profile pictures, for signed-in members. */
http.route({
  pathPrefix: "/photos/",
  method: "GET",
  handler: photos(async (ctx, mediaId, size) =>
    size === "full" || size === "thumbnail" || size === "avatar"
      ? await ctx.runQuery(internal.media.photoUrl, { mediaId, size })
      : null,
  ),
});

export default http;
