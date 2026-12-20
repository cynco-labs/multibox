import { schedules } from "@trigger.dev/sdk";

import { checkHealth } from "#/lib/health-server";
import { ServerRuntime } from "#/lib/server-runtime";

export const healthTask = schedules.task({
  id: "health",
  cron: { pattern: "*/15 * * * *", environments: ["PRODUCTION"] },
  maxDuration: 120,
  retry: { maxAttempts: 2, minTimeoutInMs: 30_000, maxTimeoutInMs: 30_000 },
  run: (_payload, { signal }) => ServerRuntime.runPromise(checkHealth(), { signal }),
});
