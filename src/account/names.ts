/** Shared by first-time setup and Edit Profile. The server checks again. */
export function usernameProblem(username: string, available?: boolean) {
  if (!username) return "Enter a username.";
  if (!/^[\w.]+$/.test(username))
    return "Use letters, numbers, dots or underscores.";
  return available === false ? "Username already taken" : "";
}

/** A starting point for a new member to change, never saved by itself. */
export function suggestUsername(name: string | null | undefined) {
  return (name ?? "")
    .normalize("NFKD")
    .replace(/[^\w.]/g, "")
    .slice(0, 32)
    .toLowerCase();
}
