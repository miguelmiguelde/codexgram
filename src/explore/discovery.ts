import { samplePosts, type Post } from "@/feed/posts";
import {
  followedProfiles,
  sampleProfiles,
  type Profile,
} from "@/feed/profiles";

type Photo = Pick<
  Post,
  "id" | "photo" | "caption" | "ratio" | "author" | "likes"
> & { liked?: boolean };
export const topics = [
  "All",
  "Travel",
  "Nature",
  "Cities",
  "Food",
  "Design",
  "Lifestyle",
] as const;
export type Topic = (typeof topics)[number];
const tags: Record<string, Topic[]> = {
  mountains: ["Travel", "Nature"],
  coast: ["Nature", "Travel"],
  street: ["Cities", "Travel"],
  friends: ["Lifestyle"],
  beach: ["Nature", "Travel"],
  cathedral: ["Cities", "Design"],
  forest: ["Nature"],
  coffee: ["Food", "Lifestyle"],
  bridge: ["Design", "Cities"],
  lake: ["Nature"],
  cafe: ["Lifestyle", "Food"],
  dusk: ["Travel", "Cities"],
};
export type Preview = Omit<Photo, "author"> & {
  author: Profile;
  topics: Topic[];
};

const photos: Photo[] = [
  ...samplePosts,
  {
    id: "street",
    likes: 214,
    author: "nico",
    photo: require("../../assets/images/explore/street.png"),
    ratio: 268 / 281,
    caption: "A walk through Paris.",
  },
  {
    id: "friends",
    likes: 342,
    author: "jordan.k",
    photo: require("../../assets/images/explore/friends.png"),
    ratio: 278 / 274,
    caption: "Sunshine with friends.",
  },
  {
    id: "beach",
    likes: 231,
    author: "alex.rivera",
    photo: require("../../assets/images/explore/beach.png"),
    ratio: 257 / 201,
    caption: "An afternoon by the sea.",
  },
  {
    id: "cathedral",
    likes: 184,
    author: "nico",
    photo: require("../../assets/images/explore/cathedral.png"),
    ratio: 268 / 274,
    caption: "Looking up at St Paul’s.",
  },
  {
    id: "forest",
    likes: 157,
    author: "casey.dev",
    photo: require("../../assets/images/explore/forest.png"),
    ratio: 278 / 280,
    caption: "First light on the trail.",
  },
  {
    id: "coffee",
    likes: 93,
    author: "liv.photos",
    photo: require("../../assets/images/explore/coffee.png"),
    ratio: 263 / 280,
    caption: "Morning ritual.",
  },
  {
    id: "bridge",
    likes: 276,
    author: "sofia.m",
    photo: require("../../assets/images/explore/bridge.png"),
    ratio: 268 / 280,
    caption: "Golden Gate views.",
  },
  {
    id: "lake",
    likes: 318,
    author: "casey.dev",
    photo: require("../../assets/images/account/lake.png"),
    ratio: 274 / 206,
    caption: "Still waters.",
  },
  {
    id: "cafe",
    likes: 109,
    author: "maya.chen",
    photo: require("../../assets/images/explore/cafe.png"),
    ratio: 263 / 288,
    caption: "A quiet breakfast spot.",
  },
  {
    id: "dusk",
    likes: 251,
    author: "kai",
    photo: require("../../assets/images/explore/dusk.png"),
    ratio: 268 / 288,
    caption: "The city just after sunset.",
  },
];

export const authors: Profile[] = sampleProfiles.map((profile) => ({
  ...profile,
  posts: photos.filter((photo) => photo.author === profile.username),
}));

export const previews: Preview[] = photos.map((photo) => ({
  ...photo,
  topics: tags[photo.id] ?? [],
  author: authors.find((profile) => profile.username === photo.author)!,
}));

export function searchPeople(following: unknown, query: string) {
  const people = new Map(
    authors.map((profile) => [profile.username.toLowerCase(), profile]),
  );
  if (following !== undefined) {
    for (const profile of followedProfiles(following)) {
      const key = profile.username.toLowerCase();
      const author = people.get(key);
      people.set(key, {
        ...profile,
        avatar: profile.avatar ?? author?.avatar,
        displayName: profile.displayName ?? author?.displayName,
        bio: profile.bio ?? author?.bio,
        posts: author?.posts,
      });
    }
  }
  const term = query.trim().replace(/^@/, "").toLowerCase();
  return [...people.values()].filter(
    ({ username, displayName }) =>
      username.toLowerCase().includes(term) ||
      displayName?.toLowerCase().includes(term),
  );
}
