import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "restart lost photo deletions",
  { hours: 1 },
  internal.media.sweepDeletions,
  {},
);

export default crons;
