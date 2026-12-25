import { createContext, useContext, useState, type ReactNode } from "react";
import type { Profile } from "@/feed/profiles";

export const maya: Profile = {
  id: "maya",
  username: "maya.chen",
  avatar: require("../../assets/images/home/maya.png"),
};

export type Message = {
  id: string;
  outgoing: boolean;
  text: string;
  time: string;
};

const initialMessages: Message[] = [
  {
    id: "1",
    outgoing: false,
    text: "Hey! How was your hike?",
    time: "9:15 AM",
  },
  {
    id: "2",
    outgoing: true,
    text: "It was amazing! The views were incredible.",
    time: "9:20 AM",
  },
  {
    id: "3",
    outgoing: false,
    text: "So good! Do you have any recommendations for the trail?",
    time: "9:22 AM",
  },
  {
    id: "4",
    outgoing: true,
    text: "Yes! Try the Eagle Peak trail. About 6 miles round trip.",
    time: "9:27 AM",
  },
  {
    id: "5",
    outgoing: true,
    text: "Can’t wait to go back! 🏔️",
    time: "9:29 AM",
  },
];

type Conversation = {
  messages: Message[];
  send: (text: string) => void;
};

const ChatContext = createContext<Conversation | null>(null);

export function ChatProvider({ children }: { children: ReactNode }) {
  // Newest first keeps the last bubble anchored above the keyboard.
  const [messages, setMessages] = useState(() =>
    [...initialMessages].reverse(),
  );
  function send(value: string) {
    const text = value.trim();
    if (!text) return;
    const time = new Date().toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
    setMessages((current) => [
      { id: String(current.length + 1), outgoing: true, text, time },
      ...current,
    ]);
  }
  return (
    <ChatContext.Provider value={{ messages, send }}>
      {children}
    </ChatContext.Provider>
  );
}

export function useConversation() {
  const chat = useContext(ChatContext);
  if (!chat) throw new Error("Missing ChatProvider");
  return chat;
}
