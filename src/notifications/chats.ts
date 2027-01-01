import type { Notification } from "expo-notifications";
import { AppState } from "react-native";
import { routeId } from "@/route-id";
import { notifications } from "./native";

/** Who is signed in, and the chat on their screen, by the other member. */
const now = { member: null as string | null, chat: null as string | null };

export const setMember = (id: string | null) => void (now.member = id);
export const setOpenChat = (id: string | null) => void (now.chat = id);

/** Whose chat a notification is about, and which member it's for. */
export function chatOf({ request }: Notification) {
  const { chat, to } = request.content.data ?? {};
  return { chat: routeId(chat), to: routeId(to) };
}

/** Android only asks this while the app is in front. */
export function isWorthShowing(notification: Notification) {
  const { chat, to } = chatOf(notification);
  // From before someone else signed in, or it isn't known yet who did.
  if (!now.member || to !== now.member) return false;
  return !chat || chat !== now.chat || AppState.currentState !== "active";
}

notifications?.setNotificationHandler({
  handleNotification: async (notification) => {
    const show = isWorthShowing(notification);
    return {
      shouldShowBanner: show,
      shouldShowList: show,
      shouldPlaySound: show,
      shouldSetBadge: false,
    };
  },
});

/** Removes what's in the tray about a chat that's being looked at. */
export async function dismissChat(id: string) {
  if (!notifications) return;
  const shown = await notifications.getPresentedNotificationsAsync();
  for (const notification of shown) {
    const { identifier } = notification.request;
    // One that arrived while the app was closed is only known by its tag.
    if (chatOf(notification).chat === id || identifier.includes(`chat-${id}`))
      await notifications.dismissNotificationAsync(identifier);
  }
}
