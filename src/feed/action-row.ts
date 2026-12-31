import { useWindowDimensions } from "react-native";

/** 1234 as "1.2K". At most four characters, for where a count has little room. */
export function compactCount(count: number) {
  let value = count;
  for (const unit of ["", "K", "M"]) {
    if (value < 1000)
      return unit && value < 10
        ? // Rounded down, like the others, so 1999 isn't 2K yet.
          String(Math.floor(value * 10) / 10) + unit
        : Math.floor(value) + unit;
    value /= 1000;
  }
  return Math.floor(value) + "B";
}

/** About how wide a bold character is, for its size. Rather too much. */
const characterWidth = 0.68;

type Row = {
  /** What there is between the edges of the row. */
  width: number;
  /** The icons, and the space that's always around them. */
  fixed: number;
  /** Between the four buttons: usually, and at least. */
  gap: number;
  smallestGap: number;
  fontSize: number;
  fontScale: number;
  counts: readonly number[];
};

/**
 * How the buttons below a post fit in one row. Counts are written in full, in
 * the size the phone asks for, as long as that leaves room for every button.
 * Otherwise they're shortened, and only then smaller than asked for.
 */
export function fitActions({
  width,
  fixed,
  gap,
  smallestGap,
  fontSize,
  fontScale,
  counts,
}: Row) {
  const room = width - fixed;
  const widthOf = (labels: string[]) =>
    labels.join("").length * characterWidth * fontSize;
  const gapFor = (text: number) => Math.min(gap, (room - text) / 3);
  const asked = widthOf(counts.map(String)) * fontScale;
  if (gapFor(asked) >= smallestGap)
    return { gap: gapFor(asked), label: String, textScale: undefined };
  const labels = counts.map(compactCount);
  const textScale = Math.max(
    Math.min(fontScale, (room - 3 * smallestGap) / widthOf(labels)),
    0.7,
  );
  return {
    gap: Math.max(gapFor(widthOf(labels) * textScale), 4),
    label: compactCount,
    textScale,
  };
}

/** For the screen as it is now, and the size of text that goes with it. */
export function useActionRow(row: (window: number) => Omit<Row, "fontScale">) {
  const { width, fontScale } = useWindowDimensions();
  const sizes = row(width);
  const { gap, label, textScale } = fitActions({ ...sizes, fontScale });
  return {
    gap,
    label,
    /** For the counts. The phone sizes them itself unless that's too large. */
    text: {
      numberOfLines: 1,
      allowFontScaling: textScale === undefined,
      style: {
        fontSize: sizes.fontSize * (textScale ?? 1),
        flexShrink: 1,
      },
    },
  };
}
