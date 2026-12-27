import type { Likeable } from "./Likes";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { router } from "expo-router";
import { PhotoGestures } from "./PhotoGestures";
import type { Post } from "./posts";

type Props = {
  post: Likeable & Pick<Post, "caption" | "photo" | "ratio">;
  scale?: number;
};

export function PostPhoto({ post, scale }: Props) {
  return (
    <PhotoGestures
      post={post}
      accessibilityLabel={post.caption || "View photo"}
      accessibilityHint="Opens the full-screen photo"
      testID={`photo-${post.id}`}
      onOpen={() =>
        router.push({ pathname: "/media", params: { id: post.id } })
      }
      style={{
        marginHorizontal: scale ? 6.5 * scale : 0,
        aspectRatio: post.ratio,
      }}
    >
      <MemberPhoto
        source={post.photo}
        style={{ flex: 1, borderRadius: 14 * (scale ?? 1) }}
      />
    </PhotoGestures>
  );
}
