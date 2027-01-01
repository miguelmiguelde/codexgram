import { env } from "../_generated/server";

const maxAge = 5 * 60;

const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

/** Whether Clerk signed this request, just now. Never without a secret set. */
export async function isFromClerk(headers: Headers, body: string) {
  const secret = env.CLERK_WEBHOOK_SECRET;
  const id = headers.get("svix-id");
  const sentAt = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!secret || !id || !sentAt || !signatures) return false;
  // An old one could be a copy. This is also false for anything but a number.
  if (!(Math.abs(Date.now() / 1000 - Number(sentAt)) <= maxAge)) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    fromBase64(secret.replace(/^whsec_/, "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const signed = new TextEncoder().encode(`${id}.${sentAt}.${body}`);
  // Several while the secret is being replaced, like "v1,abc= v1,def=".
  for (const signature of signatures.split(" ")) {
    const [version, value] = signature.split(",");
    if (version !== "v1" || !value) continue;
    try {
      if (await crypto.subtle.verify("HMAC", key, fromBase64(value), signed))
        return true;
    } catch {
      // Not base64.
    }
  }
  return false;
}
