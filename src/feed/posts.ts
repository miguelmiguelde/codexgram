import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

export type Post = NonNullable<FunctionReturnType<typeof api.posts.get>>;
