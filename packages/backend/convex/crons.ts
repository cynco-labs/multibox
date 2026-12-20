import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("delete idle thread machines", { hours: 1 }, internal.threadMachineActions.deleteIdleThreadMachines);

crons.interval("purge Drive history older than 24 hours", { hours: 1 }, internal.drive.purgeExpiredVersionsInternal);

crons.interval("remove uploads that were never kept or grew past their limit", { minutes: 30 }, internal.uploads.collectInternal);

export default crons;
