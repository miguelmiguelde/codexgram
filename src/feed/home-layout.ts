/** Phones are up to this wide. Text and icons grow with them, but no further. */
const widestPhone = 450;
/** The posts' column on wider screens, such as an unfolded one. */
export const widestColumn = 480;

/** Sizes on Home. They change at once when the phone is folded or turned. */
export function homeLayout(windowWidth: number) {
  const scale = Math.min(windowWidth, widestPhone) / 426;
  const margin = 6.5 * scale;
  const column = Math.min(windowWidth, widestColumn);
  return {
    scale,
    margin,
    /** The empty space on each side of the posts, for what's in line with them. */
    side: (windowWidth - column) / 2,
    photoWidth: column - 2 * margin,
  };
}

/** Above a photo in its card on Home, for its author. Not scaled yet. */
export const cardHeader = 71;

/** With the height the feed really has, between the header and the tab bar. */
export type HomeLayout = ReturnType<typeof homeLayout> & { viewport: number };

type Shape = {
  ratio: number;
  /** Whether the ratio is real. Missing from a backend that doesn't say. */
  measured?: boolean;
};

/**
 * Whether a ratio could be made from one side only. The backend puts 1 in place
 * of a missing side, so the ratio is then a whole number of pixels, or 1 over
 * it. Only for a backend that doesn't say: a real 64 by 2048 looks the same.
 */
function maybeOneSided(ratio: number) {
  const pixels = Math.max(ratio, 1 / ratio);
  return pixels >= 16 && Math.abs(pixels - Math.round(pixels)) < 1e-6;
}

/** A photo's own shape, however long or tall, or a square if it isn't known. */
export function photoRatio({ ratio, measured }: Shape) {
  const known = measured ?? !maybeOneSided(ratio);
  return known && ratio > 0 && ratio < Infinity ? ratio : 1;
}

/**
 * A photo and its frame on Home. All frames are equally wide. A frame has the
 * photo's shape, unless that would be taller than the feed. Then it's as tall as
 * fits, and the photo has space at its sides.
 */
export function photoFrame(
  shape: Shape,
  { photoWidth, viewport, margin, scale }: HomeLayout,
) {
  const ratio = photoRatio(shape);
  const tallest = Math.max(viewport - 2 * margin, 1);
  const frame = Math.max(ratio, photoWidth / tallest);
  const height = photoWidth / frame;
  // Rounder corners would cut the ends off a very thin one.
  const corner = (side: number) => Math.min(14 * scale, side / 6);
  return {
    frame: { aspectRatio: frame, borderRadius: corner(height) },
    photo: {
      aspectRatio: ratio,
      borderRadius: corner(Math.min(height, height * ratio)),
    },
  };
}

/** The empty space at each side of the Post screen. */
export const postPadding = 10;

/**
 * The size of a video on the Post screen: as wide as the page, unless not all of
 * it would be in view then. In numbers, as Android gets the height wrong if it
 * has to combine a shape with a greatest width.
 */
export function videoSize(
  shape: Shape,
  window: { width: number; height: number },
) {
  const ratio = photoRatio(shape);
  const width = Math.min(
    window.width - 2 * postPadding,
    window.height * 0.78 * ratio,
  );
  return { width, height: width / ratio };
}
