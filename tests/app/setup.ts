import { afterEach, vi } from "vitest";
import { players } from "./expo-video";

// Neither runs without a phone.
vi.mock("expo-video", () => import("./expo-video"));
vi.mock("expo", () => import("./expo-video"));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
// Most tests have no files. Those that do replace this.
vi.mock("expo-file-system", () => ({
  File: class {
    exists = false;
  },
  Paths: { cache: { uri: "file:///cache/" } },
}));

afterEach(() => void (players.length = 0));
