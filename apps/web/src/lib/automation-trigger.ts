import { idempotencyKeys, tasks } from "@trigger.dev/sdk";

import type { GithubAutomationEvent } from "#/lib/automation-events";
import { AUTOMATION_TASK_ID } from "#/lib/trigger-agent-contract";
import type { automationTask } from "#/trigger/automations";

const GITHUB_ATTEMPTS = 3;

export interface AutomationRunOwner {
  readonly runId: string;
  readonly authorId: string;
  readonly organizationId?: string | undefined;
}

export interface GithubAutomationMatch {
  readonly automationId: string;
  readonly authorId: string;
  readonly organizationId?: string | undefined;
  readonly ownThread: boolean;
}

export interface GithubAutomations {
  readonly event: GithubAutomationEvent;
  readonly automations: ReadonlyArray<GithubAutomationMatch>;
  readonly deliveryId: string;
}

export type AutomationTaskPayload = ({ type: "run" } & AutomationRunOwner) | ({ type: "github" } & GithubAutomations);

export const triggerAutomationRun = ({ runId, authorId, organizationId }: AutomationRunOwner) =>
  tasks.trigger<typeof automationTask>(AUTOMATION_TASK_ID, { type: "run", runId, authorId, ...(organizationId ? { organizationId } : {}) });

export const triggerGithubAutomations = async (delivery: GithubAutomations) =>
  tasks.trigger<typeof automationTask>(AUTOMATION_TASK_ID, { type: "github", ...delivery }, {
    idempotencyKey: await idempotencyKeys.create(["automation-delivery", delivery.deliveryId], { scope: "global" }),
    maxAttempts: GITHUB_ATTEMPTS,
  });
