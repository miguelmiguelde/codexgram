import { cleanInterest, interestProblem } from "../../convex/model/interests";

/** Interests while they're being edited. */
export type InterestsDraft = {
  interests: readonly string[];
  /** What's in the field, not on the list yet. */
  text: string;
  /** The one the field changes, by its place on the list. */
  editing?: number;
};

/**
 * The list with what's in the field on it too, or why that can't be. That may be
 * several, with spaces, commas or # between them. They're only split here, not
 * while typing: changing the field then mixes up what's typed fast. A field that
 * was emptied while changing an interest removes it.
 */
export function withTyped({ interests, text, editing }: InterestsDraft): {
  interests: readonly string[];
  problem?: string;
} {
  const words = text
    .split(/[\s,#]+/)
    .filter(Boolean)
    .map(cleanInterest);
  if (!words.length)
    return { interests: interests.filter((_, index) => index !== editing) };
  const list = [...interests];
  let place = editing;
  for (const word of words) {
    const problem = interestProblem(
      word,
      list.filter((_, index) => index !== place),
    );
    if (problem) return { interests, problem };
    if (place === undefined) list.push(word);
    else list[place] = word;
    // Any words after the first are new ones.
    place = undefined;
  }
  return { interests: list };
}

/**
 * What the member changed. Missing until they do, so that the editor shows the
 * latest list and saving something else leaves it alone.
 */
export type InterestsEdit = {
  /** The list they started from. */
  from: readonly string[];
  draft: InterestsDraft;
};

const isSame = (one: readonly string[], other: readonly string[]) =>
  one.length === other.length &&
  one.every((interest, index) => interest === other[index]);

/** Applies a change to what's being edited, or to the latest list. */
export function change(
  edited: InterestsEdit | undefined,
  latest: readonly string[],
  apply: (draft: InterestsDraft) => InterestsDraft,
): InterestsEdit | undefined {
  const { from, draft } = edited ?? {
    from: latest,
    draft: { interests: latest, text: "" },
  };
  const next = apply(draft);
  // Nothing is left of it, for example after only leaving the field.
  return !next.text &&
    next.editing === undefined &&
    isSame(next.interests, from)
    ? undefined
    : { from, draft: next };
}

/** The list to save, or nothing if it's what they started from. */
export function changed(edited: InterestsEdit | undefined) {
  if (!edited) return undefined;
  const { interests } = withTyped(edited.draft);
  return isSame(interests, edited.from) ? undefined : interests;
}

/** Puts what's in the field on the list, unless there's a problem with it. */
export function commit(draft: InterestsDraft): InterestsDraft {
  const { interests, problem } = withTyped(draft);
  return problem ? draft : { interests, text: "" };
}

export function edit(draft: InterestsDraft, index: number): InterestsDraft {
  const { interests, text, editing } = commit(draft);
  // What's in the field needs correcting first.
  if (text || editing !== undefined) return draft;
  // Finishing the last one may have removed it from the list.
  const place = interests.indexOf(draft.interests[index]);
  return place < 0
    ? { interests, text: "" }
    : { interests, text: interests[place], editing: place };
}

export function remove(draft: InterestsDraft, index: number): InterestsDraft {
  const interests = draft.interests.filter((_, other) => other !== index);
  const { editing, text } = draft;
  if (editing === index) return { interests, text: "" };
  return {
    interests,
    text,
    editing: editing && editing > index ? editing - 1 : editing,
  };
}
