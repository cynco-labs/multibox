import { schedules, task, wait } from "@trigger.dev/sdk";

import { ServerRuntime } from "#/lib/server-runtime";
import { WAIT_SWEEP_TASK_ID, WAIT_TASK_ID } from "#/lib/trigger-agent-contract";
import { checkProcessWait, runWaitWake, sweepWaits, watchProcessWait } from "#/lib/wait-server";
import type { WaitWake } from "#/lib/wait-trigger";

const CHECK_SECONDS = 30;

export const waitTask = task<typeof WAIT_TASK_ID, WaitWake, { ok: true }>({
  id: WAIT_TASK_ID,
  machine: "small-1x",
  maxDuration: 3_600,
  retry: { maxAttempts: 1 },
  run: async (payload, { signal }) => {
    const { watch, ...owner } = payload;
    if (watch) {
      await watchProcessWait(
        (giveUp) => ServerRuntime.runPromise(checkProcessWait(owner, watch, giveUp), { signal }),
        () => wait.for({ seconds: CHECK_SECONDS }),
      );
    }
    await ServerRuntime.runPromise(runWaitWake(payload), { signal });
    return { ok: true };
  },
});

export const waitSweepTask = schedules.task({
  id: WAIT_SWEEP_TASK_ID,
  cron: { pattern: "*/5 * * * *", environments: ["PRODUCTION"] },
  machine: "small-1x",
  maxDuration: 240,
  run: (_payload, { signal }) => ServerRuntime.runPromise(sweepWaits(), { signal }),
});
