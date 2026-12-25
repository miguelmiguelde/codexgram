export type Post = {
  id: string;
  author: string;
  avatar: number | string;
  time: string;
  photo: number | string;
  ratio: number;
  caption: string;
  likes: number;
  liked: boolean;
};

export const samplePosts: Post[] = [
  {
    id: "mountains",
    author: "maya.chen",
    avatar: require("../../assets/images/home/maya.png"),
    time: "12m ago",
    photo: require("../../assets/images/home/mountains.png"),
    ratio: 826 / 594,
    caption: "A perfect day in the mountains.",
    likes: 128,
    liked: true,
  },
  {
    id: "coast",
    author: "alex.rivera",
    avatar: require("../../assets/images/home/alex.png"),
    time: "48m ago",
    photo: require("../../assets/images/home/coast.png"),
    ratio: 826 / 322,
    caption: "Last light on the coast.",
    likes: 86,
    liked: false,
  },
];
