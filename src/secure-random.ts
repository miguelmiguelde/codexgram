import { getRandomValues } from "expo-crypto";

// React Native has no Web Crypto. Convex uses this for its session IDs.
const scope = globalThis as { crypto?: Partial<Crypto> };
scope.crypto ??= {};
scope.crypto.getRandomValues ??= getRandomValues as Crypto["getRandomValues"];
