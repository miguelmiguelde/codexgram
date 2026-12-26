import { errorMessage } from "@/errors";
import { useMutation } from "convex/react";
import { randomUUID } from "expo-crypto";
import { createContext, useContext, useState, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

export type Outgoing = {
  clientId: string;
  to: Id<"profiles">;
  text: string;
  createdAt: number;
  error?: string;
};

/** Messages on their way out. They outlive the chat screen, not a restart. */
function useOutboxState() {
  const deliver = useMutation(api.messages.send);
  const [items, setItems] = useState<Outgoing[]>([]);

  const discard = (clientId: string) =>
    setItems((current) => current.filter((item) => item.clientId !== clientId));

  // Convex holds a send until the phone is back online, so an error here
  // means the server refused it.
  function run({ clientId, to, text }: Outgoing) {
    deliver({ clientId, to, text }).then(
      () => discard(clientId),
      (failure) =>
        setItems((current) =>
          current.map((item) =>
            item.clientId === clientId
              ? { ...item, error: errorMessage(failure) }
              : item,
          ),
        ),
    );
  }

  function send(to: Id<"profiles">, text: string) {
    const item = { clientId: randomUUID(), to, text, createdAt: Date.now() };
    setItems((current) => [item, ...current]);
    run(item);
  }

  function retry(item: Outgoing) {
    // The same clientId, so it can't be delivered twice.
    setItems((current) =>
      current.map((other) =>
        other.clientId === item.clientId
          ? { ...other, error: undefined }
          : other,
      ),
    );
    run(item);
  }

  return { items, send, retry, discard };
}

const OutboxContext = createContext<ReturnType<typeof useOutboxState> | null>(
  null,
);

export function OutboxProvider({ children }: { children: ReactNode }) {
  const value = useOutboxState();
  return (
    <OutboxContext.Provider value={value}>{children}</OutboxContext.Provider>
  );
}

export function useOutbox() {
  const value = useContext(OutboxContext);
  if (!value) throw new Error("Missing OutboxProvider");
  return value;
}
