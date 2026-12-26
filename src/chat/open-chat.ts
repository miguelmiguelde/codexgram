import type { Profile } from "@/feed/profiles";
import { router } from "expo-router";

/** A chat is addressed by the other member, so it can open before it exists. */
export function openChat({ id }: Pick<Profile, "id">) {
  // `navigate`, so a double tap doesn't stack the same chat twice.
  router.navigate({ pathname: "/chat/[id]", params: { id } });
}
