/**
 * An ID from a link, or null if it can't be one. Links can leave it out, repeat
 * it or contain anything, whatever the route's type says.
 */
export function routeId(value: unknown) {
  return typeof value === "string" && /^[a-z0-9]{16,64}$/.test(value)
    ? value
    : null;
}
