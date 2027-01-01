import { openChat } from "@/chat/open-chat";
import { useFeedSession } from "@/feed/FeedSession";
import type { Profile } from "@/feed/profiles";
import { routeId } from "@/route-id";
import { useSessionState } from "@/session/ConvexSession";
import { useMutation } from "convex/react";
import { usePathname } from "expo-router";
import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { api } from "../../convex/_generated/api";
import { chatOf, dismissChat, setMember, setOpenChat } from "./chats";
import { requestOnce, setCurrent, update, type Member } from "./device";
import { notifications } from "./native";

/** Notifies the member of messages, and opens the chat of a tapped one. */
export function PushNotifications() {
  const { me } = useFeedSession();
  const { userId } = useSessionState();
  // A backend from before notifications doesn't say that it has them.
  return notifications && me?.hasPush && userId ? (
    <Notified id={me.id} userId={userId} />
  ) : null;
}

function Notified({ id, userId }: { id: string; userId: string }) {
  const { signal } = useSessionState();
  const register = useMutation(api.push.register);
  const member = useMemo<Member>(
    () => ({ userId, signal, register }),
    [userId, signal, register],
  );

  useEffect(() => {
    setMember(id);
    return () => setMember(null);
  }, [id]);

  // Settings are changed while the app is in the background.
  useEffect(() => {
    setCurrent(member);
    update(member);
    const states = AppState.addEventListener("change", (state) => {
      if (state === "active") update(member);
    });
    const tokens = notifications!.addPushTokenListener((token) =>
      update(member, token),
    );
    return () => {
      states.remove();
      tokens.remove();
      setCurrent(undefined);
    };
  }, [member]);

  const path = usePathname();
  const chat = path.startsWith("/chat/") ? routeId(path.slice(6)) : null;
  useEffect(() => {
    if (!chat) return;
    setOpenChat(chat);
    const dismiss = () => dismissChat(chat).catch(() => {});
    dismiss();
    const states = AppState.addEventListener("change", (state) => {
      if (state === "active") dismiss();
    });
    return () => {
      setOpenChat(null);
      states.remove();
    };
  }, [chat]);

  // Where it's clear what they're for.
  const isAboutMessages = !!chat || path === "/messages";
  useEffect(() => {
    if (isAboutMessages) requestOnce().catch(() => {});
  }, [isAboutMessages]);

  // Also has the one that opened the app. It's kept until the member is known.
  const response = notifications!.useLastNotificationResponse();
  useEffect(() => {
    if (!response) return;
    const { chat, to } = chatOf(response.notification);
    notifications!.clearLastNotificationResponse();
    // It could be from before someone else signed in.
    if (chat && to === id) openChat({ id: chat as Profile["id"] });
  }, [response, id]);

  return null;
}
