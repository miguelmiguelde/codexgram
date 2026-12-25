import { samplePosts } from "./posts";

export type Profile = {
  id: string;
  username: string;
  avatar?: string | number;
  displayName?: string;
  bio?: string;
  posts?: Pick<
    (typeof samplePosts)[number],
    "id" | "photo" | "caption" | "ratio"
  >[];
};

export const sampleProfiles: Profile[] = [
  {
    id: "alex",
    username: "alex.rivera",
    displayName: "Alex Rivera",
    avatar: require("../../assets/images/home/alex.png"),
  },
  {
    id: "maya",
    username: "maya.chen",
    displayName: "Maya Chen",
    avatar: require("../../assets/images/profiles/maya.png"),
    bio: "Traveler, photographer, and coffee lover. ☕",
  },
  {
    id: "jordan",
    username: "jordan.k",
    avatar: require("../../assets/images/profiles/jordan.png"),
  },
  {
    id: "sofia",
    username: "sofia.m",
    avatar: require("../../assets/images/profiles/sofia.png"),
  },
  {
    id: "casey",
    username: "casey.dev",
    avatar: require("../../assets/images/profiles/casey.png"),
  },
  {
    id: "nico",
    username: "nico",
    avatar: require("../../assets/images/profiles/nico.png"),
  },
  {
    id: "liv",
    username: "liv.photos",
    avatar: require("../../assets/images/profiles/liv.png"),
  },
  {
    id: "kai",
    username: "kai",
    avatar: require("../../assets/images/profiles/kai.png"),
  },
].map((profile) => ({
  ...profile,
  posts: samplePosts.filter((post) => post.author === profile.username),
}));

// The sample feed has no follow graph. An explicit empty follow list stays empty.
export function followedProfiles(following: unknown): Profile[] {
  if (following === undefined) return sampleProfiles;
  if (!Array.isArray(following)) return [];

  const profiles = new Map<string, Profile>();
  for (const account of following) {
    if (
      !account ||
      typeof account.id !== "string" ||
      !account.id ||
      typeof account.username !== "string" ||
      !account.username.trim()
    )
      continue;
    profiles.set(account.id, {
      id: account.id,
      username: account.username,
      avatar:
        typeof account.imageUrl === "string" ? account.imageUrl : undefined,
      displayName:
        typeof account.displayName === "string"
          ? account.displayName
          : undefined,
      bio: typeof account.bio === "string" ? account.bio : undefined,
    });
  }
  return [...profiles.values()];
}
