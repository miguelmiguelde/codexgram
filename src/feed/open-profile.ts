import { router } from "expo-router";
import { Keyboard } from "react-native";
import type { Profile } from "./profiles";

/**
 * Opens a member's profile over the current screen. `navigate` rather than
 * `push`, so a double tap doesn't stack the same profile twice.
 */
export function openProfile({ id }: Pick<Profile, "id">) {
  Keyboard.dismiss();
  router.navigate({ pathname: "/profile/[id]", params: { id } });
}
