/** Differ only in capitals. The app and the backend have to agree on these. */
export const sameInterests = [
  ["Straße", "STRASSE"],
  ["straße", "STRAẞE"],
  ["ΟΔΟΣ", "οδος"],
  ["οδος", "οδοσ"],
  ["σοφος", "ΣΟΦΟΣ"],
  ["ᾳδω", "ΑΙΔΩ"],
  ["КИНО", "кино"],
  ["café", "CAFE\u0301"],
  ["ﬁlm", "FILM"],
  ["𐐀𐐁", "𐐨𐐩"],
];

/** Look alike, but are different words. */
export const differentInterests = [
  ["strase", "straße"],
  ["kır", "kir"],
  ["cafe", "café"],
  ["σοφος", "σοφοι"],
];
