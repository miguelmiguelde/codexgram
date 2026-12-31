import { useLoadUntil } from "@/use-load-until";
import { usePaginatedQuery } from "convex/react";
import { api } from "../../convex/_generated/api";

/** Everyone the member can message, by name. Undefined while they load. */
export function useContacts() {
  const contacts = usePaginatedQuery(
    api.messages.contacts,
    {},
    { initialNumItems: 100 },
  );
  // All of them, because they're sorted by name and few may be on each page.
  useLoadUntil(contacts, true, 100);
  if (contacts.status !== "Exhausted") return undefined;
  return [...contacts.results].sort((a, b) =>
    a.username.localeCompare(b.username),
  );
}
