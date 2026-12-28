import { PhotoViewer } from "@/feed/PhotoViewer";
import { useMemberPhoto } from "@/photos/MemberPhoto";
import { routeId } from "@/route-id";
import { useQuery } from "convex/react";
import { useLocalSearchParams } from "expo-router";
import { api } from "../../convex/_generated/api";

export default function MediaViewer() {
  const id = routeId(useLocalSearchParams().id);
  const post = useQuery(api.posts.get, id ? { id } : "skip");
  const photo = useMemberPhoto(post?.photo);
  return (
    <PhotoViewer
      key={id}
      fallback="/home"
      photo={{
        key: id ?? "",
        source: !id || post === null || photo.failed ? null : photo.source,
        label: post?.caption ?? "",
        ratio: post?.ratio ?? 1,
        cachePolicy: "disk",
        onError: photo.onError,
      }}
    />
  );
}
