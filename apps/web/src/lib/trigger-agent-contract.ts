import { AGENT_HARNESSES, type AgentHarness } from "@kael/shared/agent-harnesses";
import type { PilotRole } from "@kael/shared/pilot";
import { MAX_SUBAGENT_DEPTH, subagentDepth, type SubagentPlacement } from "@kael/shared/subagent";
import { Schema } from "effect";
import { AGENT_PROVIDERS, type AgentProvider, type ReasoningEffort } from "@kael/backend/convex/lib/projectSettings";
import type { Doc } from "@kael/backend/convex/_generated/dataModel";
import type { ProjectRecord } from "@kael/backend/convex/lib/projectListRow";

import type { ThreadPullRequestCiContext } from "#/lib/pull-request-ci";

export const AGENT_TASK_ID = "multibox-agent";
export const AUTOPILOT_TASK_ID = "multibox-autopilot";
export const PILOT_TASK_ID = "multibox-pilot";
export const SUBAGENT_WAKE_TASK_ID = "multibox-subagent-wake";
export const PROMPT_QUEUE_TASK_ID = "multibox-prompt-queue";
export const WAIT_TASK_ID = "multibox-wait";
export const WAIT_SWEEP_TASK_ID = "multibox-wait-sweep";
export const AUTOMATION_TASK_ID = "multibox-automation";
export const AUTOMATION_SWEEP_TASK_ID = "multibox-automation-sweep";
export const PR_REVIEW_TASK_ID = "multibox-pr-review";
export const SETUP_SNAPSHOT_TASK_ID = "multibox-setup-snapshot";
export const AGENT_STREAM_ID = "assistant-ui";
export const AGENT_IDEMPOTENCY_KEY_TTL = "2h";

export const projectRunTag = (projectId: string) => `project:${projectId}`;

export function agentRunTags(thread: { projectId: string; threadId: string }) {
  return [projectRunTag(thread.projectId), `thread:${thread.threadId}`];
}

export interface PilotRunContext {
  role: PilotRole;
  threadId: string;
  name: string;
  organizationId?: string;
  roster?: string;
}

export interface ThreadRunContext {
  projectId: string;
  threadId: string;
  sandboxId?: string;
  sandboxWorkDir: string;
  machineContext?: string;
  repoBranch?: string;
  repoBaseBranch?: string;
  canStartSubagents: boolean;
  pullRequestCi?: ThreadPullRequestCiContext;
  pilot?: PilotRunContext;
  subagent?: { path: string; placement: SubagentPlacement };
}

export function buildThreadRunContext(options: {
  project: ProjectRecord;
  thread: Doc<"threads">;
  workspace: { worktreePath: string; featureBranch: string; baseBranch?: string };
  sandbox: { sandboxId: string };
  machineContext: string;
  pullRequestCi?: ThreadPullRequestCiContext;
  pilot?: PilotRunContext;
  sideThread?: boolean;
}): ThreadRunContext {
  const { project, thread } = options;
  const { subagent } = thread;
  return {
    projectId: project.projectId,
    threadId: thread.threadId,
    sandboxId: options.sandbox.sandboxId,
    sandboxWorkDir: options.workspace.worktreePath,
    machineContext: options.machineContext,
    repoBranch: options.workspace.featureBranch,
    repoBaseBranch: options.workspace.baseBranch,
    canStartSubagents: (thread.agentSettings?.subAgentsEnabled ?? true)
      && !thread.pilot
      && !options.sideThread
      && subagentDepth(subagent?.path) < MAX_SUBAGENT_DEPTH,
    ...(options.pullRequestCi ? { pullRequestCi: options.pullRequestCi } : {}),
    ...(options.pilot ? { pilot: options.pilot } : {}),
    ...(subagent?.placement ? { subagent: { path: subagent.path, placement: subagent.placement } } : {}),
  };
}

export interface TurnModel {
  chatGPTSessionId?: string;
  provider: AgentProvider;
  modelId: string;
  reasoningEffort?: ReasoningEffort;
  harness?: AgentHarness;
}

export interface AgentTaskOptions extends ThreadRunContext {
  userMessageId: string;
  assistantMessageId: string;
  persistenceToken: string;
  userId: string;
  organizationId?: string;
  startedAt: number;
  model: TurnModel;
  modelProxyUrl?: string;
  repository?: string;
  sideThread?: boolean;
  mainThreadNote?: string;
  gitConventionsNote?: string;
}

export interface AgentPromptFile {
  url: string;
  mediaType: string;
  filename?: string;
}

export interface AgentTaskPayload {
  options: AgentTaskOptions;
  prompt: { text: string; files: AgentPromptFile[] };
  resume?: { from: string; handovers: number; recoveries: number };
}

export const AgentModelRequest = Schema.Struct({
  provider: Schema.optional(Schema.Literals(AGENT_PROVIDERS)),
  model: Schema.optional(Schema.String),
  reasoningEffort: Schema.optional(Schema.String),
  harness: Schema.optional(Schema.Literals(AGENT_HARNESSES)),
});

export type AgentChatClientInput = typeof AgentModelRequest.Type;
