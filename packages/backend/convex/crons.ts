import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("delete idle thread machines", { hours: 1 }, internal.threadMachineActions.deleteIdleThreadMachines);

crons.interval("pause idle Bruny machines before their deadline", { minutes: 2 }, internal.sandboxKeyActions.pauseIdleBrunyMachines);

crons.interval("purge Drive history older than 24 hours", { hours: 1 }, internal.drive.purgeExpiredVersionsInternal);

crons.interval("remove uploads that were never kept or grew past their limit", { minutes: 30 }, internal.uploads.collectInternal);

crons.daily("delete run outcomes older than 7 days", { hourUTC: 3 }, internal.runOutcomes.pruneInternal);

crons.interval("resume account deletions that stopped", { minutes: 10 }, internal.accountDeletion.resumeStalledInternal);

export default crons;
