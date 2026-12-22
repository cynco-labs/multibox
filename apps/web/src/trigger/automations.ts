import { schedules, task } from "@trigger.dev/sdk";

import { runAutomation, runGithubAutomations, sweepAutomations } from "#/lib/automation-server";
import type { AutomationTaskPayload } from "#/lib/automation-trigger";
import { ServerRuntime } from "#/lib/server-runtime";
import { AUTOMATION_SWEEP_TASK_ID, AUTOMATION_TASK_ID } from "#/lib/trigger-agent-contract";

export const automationTask = task<typeof AUTOMATION_TASK_ID, AutomationTaskPayload, { ok: true }>({
  id: AUTOMATION_TASK_ID,
  machine: "small-1x",
  maxDuration: 600,
  retry: { maxAttempts: 1 },
  run: async (payload, { signal }) => {
    await (payload.type === "run"
      ? ServerRuntime.runPromise(runAutomation(payload), { signal })
      : ServerRuntime.runPromise(runGithubAutomations(payload), { signal }));
    return { ok: true };
  },
});

export const automationSweepTask = schedules.task({
  id: AUTOMATION_SWEEP_TASK_ID,
  cron: { pattern: "* * * * *", environments: ["PRODUCTION"] },
  machine: "small-1x",
  maxDuration: 120,
  run: (_payload, { signal }) => ServerRuntime.runPromise(sweepAutomations(), { signal }),
});
