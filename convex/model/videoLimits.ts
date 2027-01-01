// The app uses the same numbers.

/** How long a video can be. */
export const maxVideoSeconds = 60;

/** A camera that's told to stop after a minute goes on for a few frames. */
const spare = 0.5;

/** Whether a video of this many seconds can be shared. */
export const isShortEnough = (seconds: number) =>
  seconds > 0 && seconds <= maxVideoSeconds + spare;

/** The largest file that Cloudinary's free plan accepts. */
export const maxVideoBytes = 100 * 1024 * 1024;

export const tooLong = `Videos can be up to ${maxVideoSeconds} seconds long. Choose a shorter one, or trim it first.`;
export const tooLarge = `Choose a video smaller than ${maxVideoBytes / 1024 / 1024} MB.`;
