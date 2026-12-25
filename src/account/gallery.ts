import { useState } from "react";
import type { Details } from "./EditProfile";
import type { Likeable } from "@/feed/Likes";
import { samplePosts } from "@/feed/posts";

export type Tile = Likeable & {
  photo: number | string;
  caption: string;
  ratio: number;
  thumbnail?: number;
};

export const sampleBio =
  "Traveler, photographer, and coffee lover. ☕ Sharing life’s moments.";

export function useGallery() {
  const [profile, setProfile] = useState<Details>({
    name: "Maya Chen",
    username: "maya.chen",
    bio: sampleBio,
  });
  const [tiles, setTiles] = useState(gallery);
  return { profile, setProfile, tiles, setTiles };
}

const mountains = samplePosts.find((post) => post.id === "mountains")!;

export const gallery: Tile[] = [
  {
    ...mountains,
    thumbnail: require("../../assets/images/account/mountains.png"),
    caption: "Hiking in the mountains",
  },
  {
    id: "profile-sunset",
    ratio: 264 / 225,
    likes: 0,
    photo: require("../../assets/images/account/sunset.png"),
    caption: "Coastal sunset, 24-second video preview",
  },
  {
    id: "profile-street",
    ratio: 274 / 225,
    likes: 0,
    photo: require("../../assets/images/account/street.png"),
    caption: "A sunlit street",
  },
  {
    id: "profile-bridge",
    ratio: 276 / 206,
    likes: 0,
    photo: require("../../assets/images/account/bridge.png"),
    caption: "Golden Gate Bridge",
  },
  {
    id: "profile-coffee",
    ratio: 264 / 206,
    likes: 0,
    photo: require("../../assets/images/account/coffee.png"),
    caption: "Morning coffee",
  },
  {
    id: "profile-forest",
    ratio: 274 / 206,
    likes: 0,
    photo: require("../../assets/images/account/forest.png"),
    caption: "Forest trail",
  },
  {
    id: "profile-friends",
    ratio: 276 / 206,
    likes: 0,
    photo: require("../../assets/images/account/friends.png"),
    caption: "Friends in the park",
  },
  {
    id: "profile-beach",
    ratio: 264 / 206,
    likes: 0,
    photo: require("../../assets/images/account/beach.png"),
    caption: "Beach, 36-second video preview",
  },
  {
    id: "profile-lake",
    ratio: 274 / 206,
    likes: 0,
    photo: require("../../assets/images/account/lake.png"),
    caption: "Alpine lake",
  },
  {
    id: "profile-village",
    ratio: 276 / 199,
    likes: 0,
    photo: require("../../assets/images/account/village.png"),
    caption: "Lakeside village",
  },
  {
    id: "profile-dome",
    ratio: 264 / 199,
    likes: 0,
    photo: require("../../assets/images/account/dome.png"),
    caption: "Basilica dome",
  },
  {
    id: "profile-dusk",
    ratio: 274 / 199,
    likes: 0,
    photo: require("../../assets/images/account/dusk.png"),
    caption: "Mountain sunset",
  },
];
