import type { Likeable } from "./Likes";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { router } from "expo-router";
import { useWindowDimensions } from "react-native";
import {
  photoFrame,
  photoRatio,
  videoSize,
  type HomeLayout,
} from "./home-layout";
import { PhotoGestures } from "./PhotoGestures";
import type { Post } from "./posts";
import { PostVideo } from "./PostVideo";

type Props = {
  post: Likeable &
    Pick<Post, "caption" | "photo" | "ratio" | "video"> &
    // An older backend doesn't send it.
    Partial<Pick<Post, "measured">>;
  /** On Home. The Post screen shows it as wide as the page, at any height. */
  layout?: HomeLayout;
  /** For a video. See `PostVideo`. */
  isActive?: boolean;
  onActivate?: () => void;
};

/** What a post shows, which can also be a video. */
export function PostPhoto({
  post,
  layout,
  isActive = false,
  onActivate,
}: Props) {
  const window = useWindowDimensions();
  const home = layout && photoFrame(post, layout);
  const ratio = photoRatio(post);
  const { video } = post;
  const frameStyle = home && {
    ...home.frame,
    marginHorizontal: layout.margin,
    overflow: "hidden" as const,
    // Seen while it loads, and beside a photo that's narrower.
    backgroundColor: "#f3f2ff",
  };
  const photoStyle = home && {
    ...home.photo,
    height: "100%" as const,
    alignSelf: "center" as const,
  };
  if (video)
    return (
      <PostVideo
        post={post}
        video={video}
        isActive={isActive}
        onActivate={onActivate}
        frameStyle={
          frameStyle ?? {
            ...videoSize(post, window),
            alignSelf: "center",
            borderRadius: 14,
            overflow: "hidden",
            backgroundColor: "#f3f2ff",
          }
        }
        videoStyle={photoStyle ?? { width: "100%", height: "100%" }}
      />
    );
  return (
    <PhotoGestures
      post={post}
      accessibilityLabel={post.caption || "View photo"}
      accessibilityHint="Opens the full-screen photo"
      testID={`photo-${post.id}`}
      onOpen={() =>
        router.push({ pathname: "/media", params: { id: post.id } })
      }
      style={frameStyle ?? { aspectRatio: ratio }}
    >
      <MemberPhoto
        source={post.photo}
        // Whole even if its stored size is missing.
        contentFit="contain"
        style={photoStyle ?? { flex: 1, borderRadius: 14 }}
      />
    </PhotoGestures>
  );
}
