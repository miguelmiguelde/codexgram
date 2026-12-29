/**
 * Who may use what's kept for a photo choice: its entry in the secure store and
 * the draft next to it. There's one of each, so launches, recoveries and
 * sign-outs take turns, and each clears only what it owns.
 */

/** A launch of the gallery or camera. Null stands for none. */
export type Choice = symbol | null;

/** The choice under way. No other can start until it ends. */
let current: Choice = null;
/** Whose record is kept. Null if there's none, or it's from before a restart. */
let owner: Choice = null;
let turns: Promise<unknown> = Promise.resolve();

export const currentChoice = () => current;
export const recordOwner = () => owner;
export const setRecordOwner = (choice: Choice) => void (owner = choice);

/**
 * Whether the last recovery has to be tried again, because what's kept couldn't
 * be read or stored just then.
 */
let isPutOff = false;
export const isRecoveryPutOff = () => isPutOff;
export const setRecoveryPutOff = (value: boolean) => void (isPutOff = value);

/** Null while another one is under way. */
export function startChoice(): Choice {
  if (current) return null;
  return (current = Symbol("photo choice"));
}

/** Does nothing if another choice has taken its place. */
export function endChoice(choice: Choice) {
  if (current === choice) current = null;
}

/** Runs `work` once everything before it is done, whether or not that worked. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = turns.then(work);
  turns = turn.catch(() => {});
  return turn;
}
