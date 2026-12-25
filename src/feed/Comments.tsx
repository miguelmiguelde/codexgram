import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { sampleProfiles } from "./profiles";

export type Comment = {
  id: string;
  authorId: string;
  text: string;
  createdAt: number;
  parentId?: string;
};

type Threads = Record<string, Comment[]>;
const empty: Comment[] = [];
export const viewerId = "viewer";

function samples(): Threads {
  const now = Date.now();
  function entry(
    id: string,
    authorId: string,
    minutes: number,
    text: string,
    parentId?: string,
  ): Comment {
    return { id, authorId, text, parentId, createdAt: now - minutes * 60000 };
  }
  return {
    mountains: [
      entry("view", "alex", 10, "Incredible view! 😍"),
      entry("trail", viewerId, 9, "Which trail is this?"),
      entry("ridge", "maya", 8, "The ridge above the lake!", "trail"),
      entry("thanks", viewerId, 7, "Thanks! Adding it to my list. 🏔️", "trail"),
      entry("hike", "jordan", 6, "Need to go here soon. 🙌"),
      entry("recommend", "maya", 5, "It was unreal! Highly recommend.", "hike"),
      entry("light", "sofia", 4, "Love this light."),
      entry("peak", "kai", 4, "I miss these mountains."),
      entry("photo", "liv", 3, "The sky is so clear!"),
      entry("trip", "casey", 2, "Take me next time!"),
      entry("shot", "nico", 1, "Great shot."),
      entry("weekend", "alex", 1, "Saturday hike, anyone?"),
    ],
    coast: [entry("sunset", "maya", 22, "Beautiful sunset!")],
  };
}

function useThreads() {
  const [threads, setThreads] = useState(samples);
  const nextId = useRef(0);
  function change(postId: string, update: (rows: Comment[]) => Comment[]) {
    setThreads((current) => ({
      ...current,
      [postId]: update(current[postId] ?? empty),
    }));
  }
  function add(postId: string, text: string, target?: Comment) {
    const parentId = target?.parentId ?? target?.id;
    const row = {
      id: String(++nextId.current),
      authorId: viewerId,
      createdAt: Date.now(),
      text,
      parentId,
    };
    change(postId, (rows) => {
      if (!parentId) return [...rows, row];
      const index = rows.findIndex((item) => item.id === parentId);
      if (index < 0) return rows;
      let end = index + 1;
      while (rows[end]?.parentId === parentId) end++;
      return [...rows.slice(0, end), row, ...rows.slice(end)];
    });
    return row.id;
  }
  function edit(postId: string, id: string, text: string) {
    change(postId, (rows) =>
      rows.map((row) =>
        row.id === id && row.authorId === viewerId ? { ...row, text } : row,
      ),
    );
  }
  function remove(postId: string, id: string) {
    change(postId, (rows) => {
      if (!rows.some((row) => row.id === id && row.authorId === viewerId))
        return rows;
      // Keep replies when their parent is removed. An empty body marks a deleted parent.
      const remaining = rows.map((row) =>
        row.id === id ? { ...row, text: "" } : row,
      );
      return remaining.filter(
        (row) =>
          row.text ||
          remaining.some((reply) => reply.parentId === row.id && reply.text),
      );
    });
  }
  return { threads, add, edit, remove };
}

const Comments = createContext<ReturnType<typeof useThreads> | null>(null);

export function CommentsProvider({ children }: { children: ReactNode }) {
  const state = useThreads();
  return <Comments.Provider value={state}>{children}</Comments.Provider>;
}

export function useComments(postId: string) {
  const state = useContext(Comments);
  if (!state) throw new Error("Missing CommentsProvider");
  const rows = Object.hasOwn(state.threads, postId)
    ? state.threads[postId]
    : empty;
  return {
    rows,
    count: rows.filter((row) => row.text).length,
    add: (text: string, target?: Comment) => state.add(postId, text, target),
    edit: (id: string, text: string) => state.edit(postId, id, text),
    remove: (id: string) => state.remove(postId, id),
  };
}

export const commenters = new Map(
  sampleProfiles.map((profile) => [profile.id, profile]),
);
