import type { Photo } from "@/photos/picker";
import { vi } from "vitest";

const newPhone = () => ({
  secure: new Map<string, string>(),
  files: new Map<string, { text: string; modifiedAt: number }>(),
  /** What Android kept of an interrupted choice. */
  pending: null as { assets: Photo[] } | null,
  gallery: vi.fn(),
  camera: vi.fn(),
  /** Holds back changes to the secure store. */
  storing: undefined as ((key: string) => Promise<void> | undefined) | undefined,
});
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
  phone.gallery.mockReset().mockImplementation(never);
  phone.camera.mockReset().mockImplementation(never);
}

/** A photo the picker copied into the app's cache. */
export function photo(name: string) {
  const uri = `file:///cache/ImagePicker/${name}.jpg`;
  phone.files.set(uri, { text: name, modifiedAt: Date.now() });
  return { uri, width: 3, height: 2 } as Photo;
}

export const secureStore = {
  setItemAsync: async (key: string, value: string) => {
    await phone.storing?.(key);
    phone.secure.set(key, value);
  },
  getItemAsync: async (key: string) => phone.secure.get(key) ?? null,
  deleteItemAsync: async (key: string) => {
    await phone.storing?.(key);
    phone.secure.delete(key);
  },
};

class File {
  uri: string;
  constructor(...parts: string[]) {
    this.uri = parts.join("/");
  }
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
    phone.files.set(this.uri, { text, modifiedAt: Date.now() });
  }
  async text() {
    if (!this.exists) throw new Error("No such file");
    return phone.files.get(this.uri)!.text;
  }
  delete() {
    if (!phone.files.delete(this.uri)) throw new Error("No such file");
  }
}
class Directory {
  uri: string;
  constructor(...parts: string[]) {
    this.uri = parts.join("/");
  }
  list() {
    return [...phone.files.keys()]
      .filter((uri) => uri.startsWith(`${this.uri}/`))
      .map((uri) => new File(uri));
  }
  get exists() {
    return this.list().length > 0;
  }
  delete() {
    for (const file of this.list()) file.delete();
  }
}
export const fileSystem = { File, Directory, Paths: { cache: "file:///cache" } };

export const imagePicker = {
  launchImageLibraryAsync: () => phone.gallery(),
  launchCameraAsync: () => phone.camera(),
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  getPendingResultAsync: async () => phone.pending,
};
