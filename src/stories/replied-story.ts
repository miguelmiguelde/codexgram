import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

/** A story in a reply to it. It shows the story's own photo, not a copy. */
export type RepliedStory = NonNullable<
  FunctionReturnType<typeof api.messages.list>["page"][number]["story"]
>;

type Story = NonNullable<
  FunctionReturnType<typeof api.stories.byAuthor>
>["stories"][number];

/** The same as the backend makes of it, for while the reply is being sent. */
export const repliedStory = ({
  id,
  photo,
  video,
  expiresAt,
}: Story): RepliedStory => ({ id, photo, isVideo: !!video, expiresAt });
