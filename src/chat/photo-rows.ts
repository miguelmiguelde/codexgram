/** Between photos of the same message. */
export const photoGap = 2;

/**
 * How a message shows its photos: one by itself keeps its shape. Two or more
 * fill rows of two, or of three from five photos on, as squares. Any left over
 * come first, larger.
 */
export function photoRows(count: number, width: number) {
  if (count === 1) return [{ start: 0, end: 1, width, height: undefined }];
  const columns = count > 4 ? 3 : 2;
  const rows = [];
  for (let start = 0; start < count; ) {
    const size = (start ? 0 : count % columns) || columns;
    const side = (width - (size - 1) * photoGap) / size;
    rows.push({
      start,
      end: start + size,
      width: side,
      // A single one across the whole width would be too tall as a square.
      height: size > 1 ? side : side / 1.8,
    });
    start += size;
  }
  return rows;
}
