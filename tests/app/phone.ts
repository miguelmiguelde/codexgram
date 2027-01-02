import type { Photo } from "@/photos/picker";
import { vi } from "vitest";

const newPhone = () => ({
  secure: new Map<string, string>(),
  files: new Map<string, { text: string; modifiedAt: number }>(),
  /** What Android kept of an interrupted choice. */
  pending: null as { assets: Photo[]; canceled?: boolean } | null,
  gallery: vi.fn(),
  download: vi.fn(),
  camera: vi.fn(),
  /** Holds back changes to the secure store. */
  storing: undefined as ((key: string) => Promise<void> | undefined) | undefined,
  /** Holds back what's read from it. */
  reading: undefined as ((key: string) => Promise<void> | undefined) | undefined,
  /** Holds back what's written to a file. */
  writing: undefined as ((name: string) => Promise<void> | undefined) | undefined,
  /**
   * Whether the phone says it wrote a file, or a key in the store, but didn't.
   * The store even reads it back until the app closes, and a file is cut short.
   */
  pretends: undefined as ((name: string) => boolean) | undefined,
  /** What the store really has on the disk, where that's different. */
  onDisk: new Map<string, string | undefined>(),
  /** Android has something the member chose, but it can't be read. */
  unreadable: undefined as "thrown" | "returned" | undefined,
  /** Whether the phone fails to do this with a file, or a key in the store. */
  fails: undefined as ((what: Step, name: string) => boolean) | undefined,
});
type Step = "read" | "write" | "delete";
function attempt(what: Step, name: string) {
  if (phone.fails?.(what, name.split("/").at(-1)!))
    throw new Error(`Couldn't ${what} ${name}`);
}
const kept = globalThis as { phone?: ReturnType<typeof newPhone> };
/**
 * A phone whose store and files outlive the app, for the module mocks below.
 * Loading every module again stands for a restart, so it's kept elsewhere.
 */
export const phone = (kept.phone ??= newPhone());

const never = () => new Promise<never>(() => {});
export function resetPhone() {
  phone.secure.clear();
  phone.files.clear();
  phone.pending = null;
  phone.storing = undefined;
  phone.reading = undefined;
  phone.writing = undefined;
  phone.pretends = undefined;
  phone.onDisk.clear();
  phone.unreadable = undefined;
  phone.fails = undefined;
  phone.download.mockReset();
  phone.gallery.mockReset().mockImplementation(never);
  phone.camera.mockReset().mockImplementation(never);
}

/** The app's process ends, and with it what never reached the disk. */
export function endProcess() {
  for (const [key, value] of phone.onDisk)
    if (value === undefined) phone.secure.delete(key);
    else phone.secure.set(key, value);
  phone.onDisk.clear();
}

/** A photo the picker copied into the app's cache. */
export function photo(name: string) {
  const uri = `file:///cache/ImagePicker/${name}.jpg`;
  phone.files.set(uri, { text: name, modifiedAt: Date.now() });
  // As Expo's always have, unlike one that the app found by itself.
  return { uri, width: 3, height: 2, type: "image" } as Photo;
}

export const secureStore = {
  setItemAsync: async (key: string, value: string) => {
    await phone.storing?.(key);
    attempt("write", key);
    if (!phone.pretends?.(key)) phone.onDisk.delete(key);
    else if (!phone.onDisk.has(key))
      phone.onDisk.set(key, phone.secure.get(key));
    phone.secure.set(key, value);
  },
  getItemAsync: async (key: string) => {
    await phone.reading?.(key);
    attempt("read", key);
    return phone.secure.get(key) ?? null;
  },
  deleteItemAsync: async (key: string) => {
    await phone.storing?.(key);
    attempt("delete", key);
    phone.onDisk.delete(key);
    phone.secure.delete(key);
  },
};

class File {
  uri: string;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = parts
      .map((part) => (typeof part === "string" ? part : part.uri))
      .join("/");
  }
  static downloadFileAsync = (url: string, to: File, options: object) =>
    phone.download(url, to, options);
  get exists() {
    return phone.files.has(this.uri);
  }
  get size() {
    return phone.files.get(this.uri)!.text.length;
  }
  get lastModified() {
    return phone.files.get(this.uri)!.modifiedAt;
  }
  async write(text: string) {
    const name = this.uri.split("/").at(-1)!;
    await phone.writing?.(name);
    if (phone.pretends?.(name)) text = text.slice(0, text.length / 2);
    // As on a phone, which empties the file first.
    if (phone.fails) phone.files.set(this.uri, { text: "", modifiedAt: 0 });
    attempt("write", this.uri);
    phone.files.set(this.uri, { text, modifiedAt: Date.now() });
  }
  async text() {
    if (!this.exists) throw new Error("No such file");
    attempt("read", this.uri);
    return phone.files.get(this.uri)!.text;
  }
  /** Photos start like a JPEG, unless their text says they're broken. */
  open() {
    attempt("read", this.uri);
    const { text } = phone.files.get(this.uri)!;
    const start = text.startsWith("broken") ? [1, 2, 3] : [0xff, 0xd8, 0xff];
    return { readBytes: async () => new Uint8Array(start), close() {} };
  }
  async copy(to: File) {
    if (!this.exists) throw new Error("No such file");
    const { text } = phone.files.get(this.uri)!;
    attempt("write", to.uri);
    phone.files.set(to.uri, { text, modifiedAt: Date.now() });
  }
  delete() {
    attempt("delete", this.uri);
    if (!phone.files.delete(this.uri)) throw new Error("No such file");
  }
}
class Directory {
  uri: string;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = parts
      .map((part) => (typeof part === "string" ? part : part.uri))
      .join("/");
  }
  list() {
    return [...phone.files.keys()]
      .filter((uri) => uri.startsWith(`${this.uri}/`))
      .map((uri) => new File(uri));
  }
  get exists() {
    return this.list().length > 0;
  }
  create() {
    attempt("write", this.uri);
  }
  delete() {
    for (const file of this.list()) file.delete();
  }
}
export const fileSystem = {
  File,
  FileMode: { ReadOnly: "r" },
  Directory,
  Paths: { cache: { uri: "file:///cache" } },
};

export const imagePicker = {
  launchImageLibraryAsync: () => phone.gallery(),
  launchCameraAsync: () => phone.camera(),
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  getPendingResultAsync: async () => {
    const how = phone.unreadable;
    if (!how) return phone.pending;
    // Android forgets it before it's read.
    phone.unreadable = undefined;
    phone.pending = null;
    if (how === "thrown") throw new Error("Failed to read a file");
    return { code: "ERR_FAILED_TO_READ_FILE", message: "Failed to read a file" };
  },
};
