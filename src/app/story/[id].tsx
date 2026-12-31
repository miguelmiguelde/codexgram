import { routeId } from "@/route-id";
import { useStories } from "@/stories/Stories";
import { StoryViewer } from "@/stories/StoryViewer";
import { useLocalSearchParams } from "expo-router";

/** A member's stories, and then those of the ones after them in the row. */
export default function StoryScreen() {
  const id = routeId(useLocalSearchParams().id) ?? "";
  const { order } = useStories();
  return (
    <StoryViewer
      key={id}
      first={id}
      // The member's own, or a link, stand alone.
      people={order.includes(id) ? order : [id]}
    />
  );
}
