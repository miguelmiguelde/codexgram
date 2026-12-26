import { PhotoViewer } from "@/feed/PhotoViewer";
import { useQuery } from "convex/react";
import { useLocalSearchParams } from "expo-router";
import { api } from "../../convex/_generated/api";

export default function MediaViewer() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const post = useQuery(api.posts.get, { id });
  return (
    <PhotoViewer
      key={id}
      fallback="/home"
      photo={
        post && { source: post.photo, label: post.caption, ratio: post.ratio }
      }
    />
  );
}
