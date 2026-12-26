import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";

const http = httpRouter();

const sizes = { full: "chat", thumbnail: "chatThumbnail" } as const;

const refuse = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/**
 * `/chat-photos/<message>/<full|thumbnail>`, for members of the conversation.
 * Every request needs the member's sign-in token, so a copied link is useless.
 * Anyone else gets the same answer as for a photo that doesn't exist.
 */
http.route({
  pathPrefix: "/chat-photos/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    // Throws for a forged or expired token.
    const identity = await ctx.auth.getUserIdentity().catch(() => null);
    if (!identity) return refuse(401);
    const [, , messageId, size] = new URL(request.url).pathname.split("/");
    if (size !== "full" && size !== "thumbnail") return refuse(404);
    const url: string | null = await ctx.runQuery(internal.messages.photoUrl, {
      messageId,
      size: sizes[size],
    });
    if (!url) return refuse(404);
    const image = await fetch(url);
    if (!image.ok) {
      // Not the URL, which would open the photo for anyone reading the logs.
      console.error(`Chat photo ${messageId} failed: ${image.status}`);
      return refuse(502);
    }
    return new Response(image.body, {
      headers: {
        "Content-Type": image.headers.get("Content-Type") ?? "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }),
});

export default http;
