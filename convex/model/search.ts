const maxTerms = 8;
const maxLength = 80;

/**
 * Makes typed text safe for the search index, which accepts 16 words of up to
 * 32 characters. Punctuation separates words there, so "a.b.c" counts as three.
 */
export function searchTerm(input: string) {
  return (
    input
      .slice(0, maxLength * 2)
      .normalize("NFC")
      .match(/[\p{L}\p{M}\p{N}_]+/gu)
      ?.slice(0, maxTerms)
      .map((word) => [...word].slice(0, 32).join(""))
      .join(" ")
      .slice(0, maxLength) ?? ""
  );
}
