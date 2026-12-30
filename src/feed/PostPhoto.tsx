import type { Likeable } from "./Likes";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { router } from "expo-router";
import { photoFrame, photoRatio, type HomeLayout } from "./home-layout";
import { PhotoGestures } from "./PhotoGestures";
import type { Post } from "./posts";

type Props = {
  post: Likeable &
    Pick<Post, "caption" | "photo" | "ratio"> &
    // An older backend doesn't send it.
    Partial<Pick<Post, "measured">>;
  /** On Home. The Post screen shows it as wide as the page, at any height. */
  layout?: HomeLayout;
};

export function PostPhoto({ post, layout }: Props) {
  const home = layout && photoFrame(post, layout);
  return (
    <PhotoGestures
      post={post}
      accessibilityLabel={post.caption || "View photo"}
      accessibilityHint="Opens the full-screen photo"
      testID={`photo-${post.id}`}
      onOpen={() =>
        router.push({ pathname: "/media", params: { id: post.id } })
      }
      style={
        home
          ? {
              ...home.frame,
              marginHorizontal: layout.margin,
              overflow: "hidden",
              // Seen while it loads, and beside a photo that's narrower.
              backgroundColor: "#f3f2ff",
            }
          : { aspectRatio: photoRatio(post) }
      }
    >
      <MemberPhoto
        source={post.photo}
        // Whole even if its stored size is missing.
        contentFit="contain"
        style={
          home
            ? { ...home.photo, height: "100%", alignSelf: "center" }
            : { flex: 1, borderRadius: 14 }
        }
      />
    </PhotoGestures>
  );
}
