import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "restart lost photo deletions",
  // Looking again is at most a day after the last time, so this leaves half an
  // hour for a long queue before 25 hours have passed.
  { minutes: 30 },
  internal.media.sweepDeletions,
  {},
);

crons.interval(
  "remove expired stories",
  { minutes: 30 },
  internal.stories.sweep,
  {},
);

crons.interval(
  "forget phones that stopped using the app",
  { hours: 24 },
  internal.push.forgetUnused,
  {},
);

export default crons;
