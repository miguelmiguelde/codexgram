/** The rules for a profile's interests. The app uses the same ones. */
export const maxInterests = 5;
const maxLength = 24;

/**
 * The same for any two that differ only in capitals, also for "Straße" and
 * "STRASSE". It equates what Unicode's full case folding does, apart from nine
 * medieval Cyrillic letterforms. Letter by letter, because a whole word's
 * lowercase depends on where a Greek sigma is, and phones and the backend
 * needn't agree on that.
 */
export const interestKey = (interest: string) =>
  [...interest.normalize("NFKD")]
    .map((letter) => letter.toLowerCase())
    .join("")
    .replaceAll("ß", "ss")
    .replaceAll("ς", "σ")
    // The small iota below a Greek vowel, which capitals write beside it.
    .replaceAll("\u0345", "ι")
    .normalize("NFKC");

/** One word without its #, as it's stored. */
export const cleanInterest = (value: string) =>
  value.trim().replace(/^#+/, "").normalize("NFC");

/** Why a clean interest can't be added to these others, if it can't. */
export function interestProblem(interest: string, others: readonly string[]) {
  if (/[^\p{L}\p{M}\p{N}_]/u.test(interest) || !/[\p{L}\p{N}]/u.test(interest))
    return "Interests use letters, numbers or underscores.";
  // Counts letters outside the basic plane once, unlike `length`.
  if ([...interest].length > maxLength)
    return `Keep each interest to ${maxLength} characters.`;
  const key = interestKey(interest);
  if (others.some((other) => interestKey(other) === key))
    return `#${interest} is already on your list.`;
  if (others.length >= maxInterests)
    return `You can add up to ${maxInterests} interests.`;
  return undefined;
}
