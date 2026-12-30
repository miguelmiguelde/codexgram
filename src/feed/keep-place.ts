type Frame = { y: number; width: number; height: number };
/** The part of a FlatList that's needed. */
type List = {
  scrollToOffset: (to: { offset: number; animated?: boolean }) => void;
};
type Size = { width: number; height: number };

/** How long it takes without any change for the new heights to be final. */
const settling = 1000;
/** This far down still counts as the top, which stays the top. */
const top = 100;

/**
 * Keeps the same part of the same post in the middle of the feed when its size
 * changes, as when the phone is folded. The list itself only holds on to the top
 * of the first post in view, so it drifts by whatever that post grows or shrinks.
 */
export class KeepPlace {
  private frames = new Map<string, Frame>();
  private size?: Size;
  private cellWidth?: number;
  private offset = 0;
  /** Where the list last was while its size was changing. */
  private seen?: number;
  /** What's in the middle: a post, and how far down it. */
  private middle?: { id: string; part: number };
  private restoring?: ReturnType<typeof setTimeout>;

  private list: List | null = null;

  /** For the list's `ref`. */
  attach(list: List | null) {
    this.list = list;
  }

  toTop() {
    this.touched();
    this.offset = 0;
    this.remember();
    // At once. An upload shown above the posts would stop it halfway.
    this.list?.scrollToOffset({ offset: 0, animated: false });
  }

  /** The list's own size, as laid out. */
  resized({ width, height }: Size) {
    const before = this.size;
    if (before?.width === width && before.height === height) return;
    this.size = { width, height };
    if (before) this.restore();
    else this.remember();
  }

  /** A post's place in the list. It can arrive before the list's new size. */
  moved(id: string, frame: Frame) {
    if (this.cellWidth !== undefined && this.cellWidth !== frame.width)
      this.restore();
    this.cellWidth = frame.width;
    this.frames.set(id, frame);
    if (!this.restoring) this.remember();
    else if (id === this.middle?.id) this.restore();
  }

  removed(id: string) {
    this.frames.delete(id);
  }

  scrolled(offset: number, { width, height }: Size) {
    // One at a new size is the list moving by itself.
    if (this.size && (this.size.width !== width || this.size.height !== height))
      return;
    if (this.restoring) {
      // So is this. It may correct its place too, after this already did. If it
      // stays where it is, as at the end of the list, that's as far as it goes.
      const stuck = offset === this.seen;
      this.seen = offset;
      if (!stuck && Math.abs(offset - this.offset) > 1) this.restore();
      return;
    }
    this.offset = offset;
    this.remember();
  }

  /** The member decides where to go from here. */
  touched() {
    clearTimeout(this.restoring);
    this.restoring = undefined;
    this.seen = undefined;
  }

  private remember() {
    this.middle = undefined;
    if (!this.size || this.offset <= top) return;
    const line = this.offset + this.size.height / 2;
    for (const [id, { y, height }] of this.frames)
      if (height > 0 && y <= line && line < y + height)
        this.middle = { id, part: (line - y) / height };
  }

  private restore() {
    clearTimeout(this.restoring);
    this.restoring = setTimeout(() => {
      this.apply();
      this.touched();
    }, settling);
    this.apply();
  }

  private apply() {
    const frame = this.middle && this.frames.get(this.middle.id);
    if (!this.middle || !frame || !this.size) return;
    this.offset = Math.max(
      0,
      frame.y + this.middle.part * frame.height - this.size.height / 2,
    );
    this.list?.scrollToOffset({ offset: this.offset, animated: false });
  }
}
