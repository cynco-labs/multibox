import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import { lastRunValidator, messageRoleValidator, threadRunValidator } from "./lib/agentRun";
import { threadAlertValidator } from "./lib/alerts";
import { automationRunValidator, automationValidator } from "./lib/automation";
import { autopilotStateValidator, runOutcomeValidator } from "./lib/autopilot";
import { pilotStateValidator } from "./lib/pilot";
import { driveVersionActionValidator, repoSkillValidator } from "./lib/driveValidators";
import { gitStatusInvalidationReasonValidator, threadGitStatusValidator } from "./lib/gitStatus";
import { agentRunMetricValidator, pullRequestCiOutcomeValidator } from "./lib/modelScorecard";
import { threadPullRequestValidator } from "./lib/githubPullRequest";
import { inputRequestValidator } from "./lib/inputRequest";
import { threadWaitingValidator } from "./lib/threadWait";
import {
  gitLeaseValidator,
  gitWorkflowActionValidator,
  gitWorkflowFailureValidator,
  gitWorkflowPhaseResultValidator,
  gitWorkflowPhaseValidator,
  gitWorkflowPushResultValidator,
} from "./lib/gitWorkflow";
import { agentHarnessValidator, agentProviderValidator, projectSettingsValidator, reasoningEffortValidator } from "./lib/projectSettings";
import {
  sandboxEnvironmentVariableValidator,
  sandboxRuntimeStatusValidator,
  sandboxStatusValidator,
} from "./lib/sandboxStatus";
import { apiKeyBackendValidator, sandboxBackendValidator } from "./lib/sandboxBackends";
import { queuedPromptValidator } from "./lib/promptQueue";
import { subagentStateValidator } from "./lib/subagent";
import { setupSnapshotValidator } from "./lib/threadMachine";
import { morePullRequestsValidator, threadPullRequestRowFields } from "./lib/threadPullRequests";
import { threadForkValidator, worktreeStatusValidator } from "./lib/threadWorktree";
import { userPreferencesPatchFields } from "./lib/userPreferences";

export default defineSchema({
  projects: defineTable({
    agentSettings: v.optional(projectSettingsValidator),
    projectId: v.string(),
    authorId: v.string(),
    githubUrl: v.string(),
    cloneUrl: v.string(),
    repoFullName: v.string(),
    repoOwner: v.string(),
    repoName: v.string(),
    repoBranch: v.optional(v.string()),
    githubProvider: v.optional(v.union(v.literal("oauth"))),
    githubRepositoryId: v.optional(v.number()),
    defaultBranch: v.optional(v.string()),
    currentBranch: v.optional(v.string()),
    sandboxCacheKey: v.string(),
    sandboxId: v.optional(v.string()),
    sandboxName: v.optional(v.string()),
    sandboxWorkDir: v.optional(v.string()),
    sandboxStatus: v.optional(sandboxStatusValidator),
    sandboxRuntimeStatus: v.optional(sandboxRuntimeStatusValidator),
    sandboxEnvironmentVariables: v.optional(v.array(sandboxEnvironmentVariableValidator)),
    sandboxEnvironmentRevision: v.optional(v.number()),
    setupSnapshot: v.optional(v.object({
      ...setupSnapshotValidator.fields,
      baseBranch: v.optional(v.string()),
      baseSha: v.optional(v.string()),
    })),
    setupSnapshots: v.optional(v.array(setupSnapshotValidator)),
    repoSkills: v.optional(v.array(repoSkillValidator)),
    createdAt: v.number(),
    updatedAt: v.number(),
    lastOpenedAt: v.optional(v.number()),
  })
    .index("by_author", ["authorId"])
    .index("by_author_repo", ["authorId", "repoFullName"])
    .index("by_repo", ["repoFullName"])
    .index("by_project_id", ["projectId"]),

  projectEnvironments: defineTable({
    projectId: v.string(),
    ciphertext: v.string(),
  }).index("by_project_id", ["projectId"]),

  threadEnvironments: defineTable({
    threadId: v.string(),
    projectId: v.string(),
    ciphertext: v.string(),
  })
    .index("by_thread_id", ["threadId"])
    .index("by_project_id", ["projectId"]),

  agentRunMetrics: defineTable({
    ...agentRunMetricValidator.fields,
    userId: v.string(),
    projectId: v.string(),
    threadId: v.string(),
    assistantMessageId: v.string(),
    createdAt: v.number(),
  })
    .index("by_user_role_created", ["userId", "role", "createdAt"])
    .index("by_assistant_message", ["assistantMessageId"]),

  sailAccounts: defineTable({
    authorId: v.string(),
    sealedKey: v.string(),
    keyHint: v.string(),
    orgId: v.string(),
    updatedAt: v.number(),
  }).index("by_author", ["authorId"]),

  sandboxKeys: defineTable({
    authorId: v.string(),
    backend: apiKeyBackendValidator,
    sealedKey: v.string(),
    keyHint: v.string(),
    account: v.string(),
    updatedAt: v.number(),
  })
    .index("by_author_backend", ["authorId", "backend"])
    .index("by_backend", ["backend"]),

  boatAccounts: defineTable({
    authorId: v.string(),
    tokens: v.optional(v.object({
      accessToken: v.string(),
      refreshToken: v.string(),
      expiresAt: v.number(),
      scope: v.string(),
    })),
    login: v.optional(v.string()),
    email: v.optional(v.string()),
    refreshLease: v.optional(v.object({
      id: v.string(),
      expiresAt: v.number(),
      contested: v.optional(v.boolean()),
      settled: v.optional(v.boolean()),
    })),
    updatedAt: v.number(),
  }).index("by_author", ["authorId"]),

  boatConnectCodes: defineTable({
    codeHash: v.string(),
    claimedAt: v.number(),
  }).index("by_code_hash", ["codeHash"]).index("by_claimed_at", ["claimedAt"]),

  userSettings: defineTable({
    authorId: v.string(),
    favoriteModelKeys: v.optional(v.array(v.string())),
    ...userPreferencesPatchFields,
    wallpaperKeys: v.optional(v.array(v.string())),
    activeWallpaperKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_author", ["authorId"])
    .index("by_sandbox_retention", ["sandboxRetentionDays"]),

  threads: defineTable({
    threadId: v.string(),
    projectId: v.string(),
    authorId: v.string(),
    title: v.string(),
    sandboxEnvironmentVariables: v.optional(v.array(sandboxEnvironmentVariableValidator)),
    sandboxEnvironmentRevision: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    pinnedAt: v.optional(v.number()),
    unreadAt: v.optional(v.number()),
    alert: v.optional(threadAlertValidator),
    inputRequest: v.optional(inputRequestValidator),
    waiting: v.optional(threadWaitingValidator),
    waitTurns: v.optional(v.number()),
    snoozedUntil: v.optional(v.number()),
    settledOverride: v.optional(v.union(v.literal("settled"), v.literal("active"))),
    settledAt: v.optional(v.number()),
    run: v.optional(threadRunValidator),
    lastRun: v.optional(lastRunValidator),
    agentProvider: v.optional(agentProviderValidator),
    agentModel: v.optional(v.string()),
    agentReasoningEffort: v.optional(reasoningEffortValidator),
    agentHarness: v.optional(agentHarnessValidator),
    agentSettings: v.optional(projectSettingsValidator),
    baseBranch: v.optional(v.string()),
    featureBranch: v.optional(v.string()),
    worktreePath: v.optional(v.string()),
    headSha: v.optional(v.string()),
    upstreamBranch: v.optional(v.string()),
    worktreeStatus: v.optional(worktreeStatusValidator),
    worktreeError: v.optional(v.string()),
    worktreeUpdatedAt: v.optional(v.number()),
    worktreeProvisionAttemptId: v.optional(v.string()),
    sandboxId: v.optional(v.string()),
    sandboxBackend: v.optional(sandboxBackendValidator),
    sandboxRuntimeStatus: v.optional(sandboxRuntimeStatusValidator),
    sandboxLastActiveAt: v.optional(v.number()),
    sandboxDeletionClaim: v.optional(v.object({
      attemptId: v.string(),
      expiresAt: v.number(),
    })),
    pullRequest: v.optional(threadPullRequestValidator),
    morePullRequests: v.optional(morePullRequestsValidator),
    pullRequestCiOutcome: v.optional(pullRequestCiOutcomeValidator),
    committedAt: v.optional(v.number()),
    gitLease: v.optional(gitLeaseValidator),
    gitStatus: v.optional(threadGitStatusValidator),
    gitStatusInvalidatedAt: v.optional(v.number()),
    gitStatusInvalidationReason: v.optional(gitStatusInvalidationReasonValidator),
    autopilot: v.optional(autopilotStateValidator),
    parentThreadId: v.optional(v.string()),
    forkedFrom: v.optional(threadForkValidator),
    driveFullAt: v.optional(v.number()),
    pilot: v.optional(pilotStateValidator),
    pilotThreadId: v.optional(v.string()),
    crewReportAt: v.optional(v.number()),
    subagent: v.optional(subagentStateValidator),
    subagentReportTurns: v.optional(v.number()),
    automationId: v.optional(v.string()),
  })
    .index("by_thread_id", ["threadId"])
    .index("by_parent", ["parentThreadId"])
    .index("by_pilot", ["pilotThreadId"])
    .index("by_subagent_parent", ["subagent.parentThreadId"])
    .index("by_project", ["projectId"])
    .index("by_author", ["authorId"])
    .index("by_author_top_level_updated", ["authorId", "parentThreadId", "subagent.parentThreadId", "updatedAt"])
    .index("by_author_snoozed", ["authorId", "snoozedUntil"])
    .index("by_author_input_request", ["authorId", "inputRequest.askedAt"])
    .index("by_author_wake_at", ["authorId", "waiting.wakeAt"])
    .index("by_wake_at", ["waiting.wakeAt"])
    .index("by_author_settled_override", ["authorId", "settledOverride"])
    .index("by_author_pilot", ["authorId", "pilot.face"])
    .index("by_author_project", ["authorId", "projectId"])
    .index("by_author_project_pull_request", ["authorId", "projectId", "pullRequest.number"])
    .index("by_author_project_git_status_pull_request", ["authorId", "projectId", "gitStatus.pullRequest.number"])
    .index("by_author_project_feature_branch", ["authorId", "projectId", "featureBranch"])
    .index("by_sandbox_last_active", ["sandboxLastActiveAt"])
    .index("by_author_sandbox_last_active", ["authorId", "sandboxLastActiveAt"])
    .index("by_autopilot_pull_request", ["autopilot.pullRequestKey"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["authorId", "parentThreadId", "subagent.parentThreadId"] }),

  threadPullRequests: defineTable(threadPullRequestRowFields)
    .index("by_thread", ["threadId"])
    .index("by_project", ["projectId"])
    .index("by_author_project_number", ["authorId", "projectId", "number"])
    .index("by_pull_request", ["autopilot.pullRequestKey"]),

  gitOperations: defineTable({
    operationId: v.string(),
    threadId: v.string(),
    projectId: v.string(),
    authorId: v.string(),
    requestedAction: gitWorkflowActionValidator,
    status: v.union(v.literal("running"), v.literal("succeeded"), v.literal("failed")),
    currentPhase: v.optional(gitWorkflowPhaseValidator),
    phaseResults: v.array(gitWorkflowPhaseResultValidator),
    commitMessage: v.optional(v.string()),
    pullRequestTitle: v.optional(v.string()),
    pullRequestBody: v.optional(v.string()),
    pullRequestDraft: v.optional(v.boolean()),
    commitSha: v.optional(v.string()),
    branch: v.optional(v.string()),
    baseBranch: v.optional(v.string()),
    pushResult: v.optional(gitWorkflowPushResultValidator),
    pullRequestNumber: v.optional(v.number()),
    pullRequestUrl: v.optional(v.string()),
    failure: v.optional(gitWorkflowFailureValidator),
    attempt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_operation_id", ["operationId"])
    .index("by_thread_created", ["threadId", "createdAt"])
    .index("by_author", ["authorId"]),

  messages: defineTable({
    threadId: v.string(),
    projectId: v.string(),
    authorId: v.string(),
    messageId: v.string(),
    role: messageRoleValidator,
    parts: v.array(v.any()),
    partsPieces: v.optional(v.array(v.string())),
    partsOpenPiece: v.optional(v.string()),
    partsOwner: v.optional(v.object({ threadId: v.string(), messageId: v.string() })),
    agentPersistenceTokenHash: v.optional(v.string()),
    metadata: v.optional(v.any()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_thread", ["threadId"])
    .index("by_thread_created", ["threadId", "createdAt"])
    .index("by_thread_message_id", ["threadId", "messageId"])
    .index("by_thread_role_created", ["threadId", "role", "createdAt"])
    .index("by_message_id", ["messageId"])
    .index("by_parts_owner", ["partsOwner.threadId", "partsOwner.messageId"])
    .index("by_project", ["projectId"])
    .index("by_author", ["authorId"]),

  messageTexts: defineTable({
    threadId: v.string(),
    projectId: v.string(),
    authorId: v.string(),
    messageId: v.string(),
    text: v.string(),
  })
    .index("by_thread_message", ["threadId", "messageId"])
    .index("by_project", ["projectId"])
    .index("by_author", ["authorId"])
    .searchIndex("search_text", { searchField: "text", filterFields: ["authorId"] }),

  queuedPrompts: defineTable(queuedPromptValidator)
    .index("by_prompt_id", ["promptId"])
    .index("by_thread_position", ["threadId", "position"])
    .index("by_project", ["projectId"])
    .index("by_author", ["authorId"]),

  automations: defineTable(automationValidator)
    .index("by_automation_id", ["automationId"])
    .index("by_author", ["authorId"])
    .index("by_project", ["projectId"])
    .index("by_next_run", ["nextRunAt"])
    .index("by_github_key", ["githubKey"]),

  automationRuns: defineTable(automationRunValidator)
    .index("by_run_id", ["runId"])
    .index("by_firing", ["automationId", "firingKey"])
    .index("by_automation_created", ["automationId", "createdAt"])
    .index("by_retry", ["retryAt"])
    .index("by_author", ["authorId"])
    .index("by_project", ["projectId"]),

  pushDevices: defineTable({
    authorId: v.string(),
    token: v.string(),
    updatedAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_author", ["authorId"]),

  issuedUploads: defineTable({
    authorId: v.string(),
    kind: v.union(v.literal("drive"), v.literal("image")),
    key: v.string(),
    createdAt: v.number(),
  })
    .index("by_author_created", ["authorId", "createdAt"])
    .index("by_created", ["createdAt"]),

  uploadedImages: defineTable({
    authorId: v.string(),
    key: v.string(),
    bucket: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_author", ["authorId"]),

  recordingArtifacts: defineTable({
    authorId: v.string(),
    projectId: v.string(),
    threadId: v.string(),
    recordingId: v.string(),
    r2Key: v.optional(v.string()),
    sourceFileName: v.optional(v.string()),
    contentType: v.optional(v.string()),
    sizeBytes: v.optional(v.number()),
    durationSeconds: v.optional(v.number()),
    status: v.union(v.literal("uploading"), v.literal("uploaded"), v.literal("failed")),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    uploadedAt: v.optional(v.number()),
    uploadAttemptId: v.optional(v.string()),
  })
    .index("by_thread_recording", ["threadId", "recordingId"])
    .index("by_project", ["projectId"])
    .index("by_author", ["authorId"]),

  driveFiles: defineTable({
    authorId: v.string(),
    drive: v.string(),
    path: v.string(),
    r2Key: v.string(),
    sizeBytes: v.number(),
    contentType: v.optional(v.string()),
    skillName: v.optional(v.string()),
    skillDescription: v.optional(v.string()),
    updatedByThreadId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_author_drive_path", ["authorId", "drive", "path"])
    .index("by_r2_key", ["r2Key"]),

  driveVersions: defineTable({
    authorId: v.string(),
    drive: v.string(),
    path: v.string(),
    action: driveVersionActionValidator,
    r2Key: v.string(),
    sizeBytes: v.number(),
    threadId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_author_drive_created", ["authorId", "drive", "createdAt"])
    .index("by_author_created", ["authorId", "createdAt"])
    .index("by_created", ["createdAt"])
    .index("by_r2_key", ["r2Key"]),

  runOutcomes: defineTable({
    outcome: runOutcomeValidator,
    threadId: v.string(),
    at: v.number(),
  }).index("by_at", ["at"]),

  accountDeletions: defineTable({
    authorId: v.string(),
    chainId: v.string(),
    batchSize: v.number(),
    requestedAt: v.number(),
    nextRunAt: v.number(),
    sweepAt: v.optional(v.number()),
  })
    .index("by_author", ["authorId"])
    .index("by_next_run", ["nextRunAt"]),
});
