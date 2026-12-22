import {
  ASK_USER_TOOL,
  type AgentTurn,
  buildConversation,
  cliInstructions,
  type CliTurnError,
  contextLimit,
  harnessSystemPrompt,
  historyTranscript,
  installCli,
  type LoopError,
  machineTools,
  ModelError,
  pilotInstructions,
  prepareTurnMachine,
  replayChunks,
  resumableParts,
  startAgentLoop,
  startCliTurn,
  type SteerMessage,
  type Steering,
  subagentInstructions,
  type HarnessModel,
  type LoopUsage,
} from "@kael/agent";
import { BoatCredentials, keepSandboxAwake, SANDBOX_HOME, runSandboxCommand, SandboxApiKeys, type SandboxError, Sandboxes, writeSandboxFile, type SandboxSession } from "@kael/agent/sandbox";
import { api } from "@kael/backend/convex/_generated/api";
import { MAX_RUN_RECOVERIES } from "@kael/backend/convex/lib/agentRun";
import type { RunOutcome } from "@kael/backend/convex/lib/autopilot";
import { MAX_CREW_THREADS } from "@kael/backend/convex/lib/pilot";
import { isModelProvider } from "@kael/backend/convex/lib/projectSettings";
import { sandboxCommandStdout } from "@kael/backend/convex/lib/sandboxCommandOutput";
import { type CliHarness, HARNESS_LABELS, signsInFromSandbox } from "@kael/shared/agent-harnesses";
import { getAssistantRunCost, getAssistantRunUsage } from "@kael/shared/assistant-message-metadata";
import { deferMachineToolContent } from "@kael/shared/deferred-tool-content";
import { searchableText } from "@kael/shared/message-text";
import { r2KeyOf } from "@kael/shared/prompt-file-part";
import { threadArtifactsDir } from "@kael/shared/workspace-artifacts";
import { idempotencyKeys, runs, task, tasks } from "@trigger.dev/sdk";
import type { FunctionReturnType } from "convex/server";
import type { ToolSet, UIMessage } from "ai";
import { Cause, Clock, Duration, Effect, Exit, Fiber, Predicate, Ref, Schedule, Schema, type Scope, Semaphore, Stream } from "effect";

import { makeAgentTurnDrive } from "#/lib/agent-drive";
import { type ResolvedModel, userModel } from "#/lib/agent-model-server";
import { displayAgentError } from "#/lib/agent-run-issue";
import { agentRunIssueFromError } from "#/lib/agent-run-issue-server";
import { turnTools } from "#/lib/agent-tools-server";
import { type AutopilotRunFinished, releaseAutopilotPublishAs } from "#/lib/autopilot-server";
import { triggerAutopilotAfterRun } from "#/lib/autopilot-trigger";
import { linkPushedPullRequestsAs, readBranchPushes } from "#/lib/pushed-pull-requests-server";
import { sanitizeStoppedAssistantParts, toUIMessage } from "#/lib/chat-messages";
import { readHarnessKeys, requireHarnessKey } from "#/lib/harness-keys-server";
import { turnRunMetrics } from "#/lib/harness-metrics";
import { requestText, turnContext, workspacePreamble } from "#/lib/harness-prompt";
import { type TurnMcpTools, turnMcpTools } from "#/lib/mcp-client-server";
import { modelListing, type ModelPrice, stepCost } from "#/lib/model-price-server";
import { signModelGrant } from "#/lib/model-proxy-grant";
import { pilotBaseNote } from "#/lib/pilot-server";
import { triggerPilotWake } from "#/lib/pilot-trigger";
import { triggerPromptQueue } from "#/lib/prompt-queue-trigger";
import { triggerSubagentWake } from "#/lib/subagent-trigger";
import { triggerWaitWake } from "#/lib/wait-trigger";
import { formatPullRequestCiContext } from "#/lib/pull-request-ci";
import { type SandboxGithubLogin, githubTurnContext, holdGithubLogin, signInSandboxToGithub, signOutSandboxFromGithub } from "#/lib/sandbox-github-signin-server";
import { ServerRuntime, type ServerServices } from "#/lib/server-runtime";
import {
  AGENT_IDEMPOTENCY_KEY_TTL,
  AGENT_TASK_ID,
  agentRunTags,
  type AgentPromptFile,
  type AgentTaskOptions,
  type AgentTaskPayload,
} from "#/lib/trigger-agent-contract";
import { AgentConvex, type AgentConvexError, PersistenceGrantInvalid, withAgentSandboxes } from "#/trigger/convex";
import { WorkerRuntime } from "#/trigger/runtime";
import { replySaves } from "#/trigger/reply-saves";
import { AgentStreamError, AgentUIStream, deferToolOutputs } from "#/trigger/streams";

const AMP_URL = "https://ampcode.com";

export class AgentTurnFailed extends Schema.TaggedError<AgentTurnFailed>()("AgentTurnFailed", {
  message: Schema.String,
}) {}

export type TurnOutcome = { readonly status: "finished" } | { readonly status: "failed"; readonly error: unknown };

export interface AgentRunAttempt {
  readonly runId: string;
  readonly attempt: number;
}

const grantArgs = ({ persistenceToken, threadId, assistantMessageId }: AgentTaskOptions) =>
  ({ persistenceToken, threadId, assistantMessageId });

const isAbortError = (error: unknown, depth = 0): boolean =>
  Predicate.isError(error) && (error.name === "AbortError" || (depth < 5 && isAbortError(error.cause, depth + 1)));

const isCancellation = (cause: Cause.Cause<unknown>) => Cause.hasInterrupts(cause) || isAbortError(Cause.squash(cause));

const wakePilot = ({ pilot, userId }: AgentTaskOptions) =>
  pilot
    ? Effect.tryPromise(() => triggerPilotWake({
        pilotThreadId: pilot.threadId,
        authorId: userId,
        organizationId: pilot.organizationId,
      })).pipe(
        Effect.retry({ times: 3, schedule: Schedule.exponential("1 second") }),
        Effect.catch((error) => Effect.logError("Failed to wake the Pilot after the run", error)),
      )
    : Effect.void;

const wakeSubagentThreads = ({ userId, organizationId }: AgentTaskOptions, threadIds: ReadonlyArray<string>) =>
  Effect.forEach(threadIds, (threadId) => Effect.tryPromise(() => triggerSubagentWake({
    threadId,
    authorId: userId,
    ...(organizationId ? { organizationId } : {}),
  })).pipe(
    Effect.retry({ times: 3, schedule: Schedule.exponential("1 second") }),
    Effect.catch((error) => Effect.logError("Failed to wake a thread for its subagent reports", error)),
  ), { discard: true });

const wakeWaitingThread = ({ threadId, userId, organizationId }: AgentTaskOptions) =>
  Effect.tryPromise(() => triggerWaitWake({ threadId, authorId: userId, ...(organizationId ? { organizationId } : {}) })).pipe(
    Effect.retry({ times: 3, schedule: Schedule.exponential("1 second") }),
    Effect.catch((error) => Effect.logError("Failed to resume a thread whose wait ended during the run", error)),
  );

type RunFinishedFromAgent = FunctionReturnType<typeof api.threads.markRunFinishedFromAgent>;

const sendNextQueuedPrompt = (queue: RunFinishedFromAgent["queue"]) =>
  queue
    ? Effect.tryPromise(() => triggerPromptQueue(queue)).pipe(
        Effect.retry({ times: 3, schedule: Schedule.exponential("1 second") }),
        Effect.catch((error) => Effect.logError("Failed to send the next queued message after the run", error)),
      )
    : Effect.void;

const afterRun = (options: AgentTaskOptions, outcome: RunOutcome) => (finished: RunFinishedFromAgent) =>
  sendNextQueuedPrompt(finished.queue).pipe(
    Effect.andThen(continueAutopilot(finished.autopilot)),
    Effect.andThen(outcome === "cancelled" && options.pilot?.role === "pilot" ? Effect.void : wakePilot(options)),
    Effect.andThen(wakeSubagentThreads(options, finished.wake)),
    Effect.andThen(finished.waitDue ? wakeWaitingThread(options) : Effect.void),
  );

const continueAutopilot = (followUp: AutopilotRunFinished | null) =>
  followUp
    ? Effect.tryPromise(() => triggerAutopilotAfterRun(followUp)).pipe(
        Effect.retry({ times: 3, schedule: Schedule.exponential("1 second") }),
        Effect.catch((error) => Effect.logError("Failed to continue autopilot after the run", error).pipe(
          Effect.andThen(followUp.automatic
            ? Effect.tryPromise(() => ServerRuntime.runPromise(releaseAutopilotPublishAs(followUp))).pipe(
                Effect.catch((releaseError) => Effect.logError("Failed to release the autopilot publish lease", releaseError)),
              )
            : Effect.void),
        )),
      )
    : Effect.void;

const markRunFinished = (options: AgentTaskOptions, runId: string, outcome: RunOutcome) =>
  AgentConvex.use((convex) => convex.action(api.threads.markRunFinishedFromAgent, { ...grantArgs(options), runId, outcome })).pipe(
    Effect.flatMap(afterRun(options, outcome)),
    Effect.catchTag("PersistenceGrantInvalid", () => Effect.void),
  );

function describedFailure(error: unknown): unknown {
  if (error instanceof AgentStreamError) return describedFailure(error.cause);
  return error instanceof ModelError ? describedFailure(error.reason.cause) : error;
}

const recordRunIssue = Effect.fn("recordRunIssue")(function* (options: AgentTaskOptions, error: unknown, run: AgentRunAttempt) {
  const issue = yield* agentRunIssueFromError(describedFailure(error), run.runId, run.attempt);
  return yield* AgentConvex.use((convex) => convex.action(api.threads.recordAgentRunIssueFromAgent, { ...grantArgs(options), issue })).pipe(
    Effect.flatMap(afterRun(options, "failed")),
    Effect.as(true),
    Effect.catchTag("PersistenceGrantInvalid", () => Effect.succeed(false)),
  );
}, Effect.catchCause((cause) => Cause.hasInterruptsOnly(cause)
  ? Effect.failCause(cause)
  : Effect.as(Effect.logError("Failed to record agent run issue", Cause.squash(cause)), false)));

const closeStream = (failureMessage: string) =>
  AgentUIStream.use((stream) => stream.append({ type: "finish" })).pipe(
    Effect.catch((error) => Effect.logError(failureMessage, error)),
  );

export const settleAgentRun = Effect.fn("settleAgentRun")(
  function* <E, R>(options: AgentTaskOptions, run: AgentRunAttempt, turn: Effect.Effect<TurnOutcome | "handed-over", E, R>) {
    yield* AgentUIStream.use((stream) => stream.append({ type: "start", messageId: options.assistantMessageId }));
    return yield* Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
      let streamed = false;
      const finished = yield* Effect.exit(restore(Effect.gen(function* () {
        const outcome = yield* turn;
        streamed = true;
        if (outcome === "handed-over") return;
        if (outcome.status === "finished") return yield* markRunFinished(options, run.runId, "succeeded");
        const recorded = yield* recordRunIssue(options, outcome.error, run);
        if (!recorded) yield* markRunFinished(options, run.runId, "failed");
      })));
      if (Exit.isSuccess(finished)) return;

      const cancelled = isCancellation(finished.cause);
      const settled = cancelled ? false : yield* recordRunIssue(options, Cause.squash(finished.cause), run);
      if (!streamed && !cancelled) yield* closeStream("Failed to close assistant stream");
      if (!settled) {
        yield* markRunFinished(options, run.runId, cancelled ? "cancelled" : "failed").pipe(
          Effect.catchIf(() => cancelled, () => Effect.void),
        );
      }
      return yield* finished;
    }));
  },
);

const SAFE_FILE_NAME = /[^A-Za-z0-9._-]+/g;
const MAX_INLINE_IMAGE_BYTES = 4 * 1_024 * 1_024;

interface Attachment {
  readonly path: string;
  readonly mediaType: string;
  readonly image?: { readonly mediaType: string; readonly data: Uint8Array } | undefined;
}

const writeAttachment = Effect.fnUntraced(function* (session: SandboxSession, path: string, file: AgentPromptFile) {
  const downloaded = yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(file.url, { signal });
      if (!response.ok) throw new Error(`Could not download ${file.filename ?? "an attachment"} (${response.status}).`);
      return new Uint8Array(await response.arrayBuffer());
    },
    catch: (cause) => new AgentTurnFailed({ message: cause instanceof Error ? cause.message : "Could not download an attachment." }),
  });
  yield* writeSandboxFile(session, path, downloaded);
  const inline = file.mediaType.startsWith("image/") && downloaded.byteLength <= MAX_INLINE_IMAGE_BYTES;
  return { path, mediaType: file.mediaType, ...(inline ? { image: { mediaType: file.mediaType, data: downloaded } } : {}) } satisfies Attachment;
});

const attachmentsDir = (threadId: string) => `${SANDBOX_HOME}/attachments/${threadId}`;

const writeAttachments = Effect.fn("writeAttachments")(function* (session: SandboxSession, prefix: string, files: readonly AgentPromptFile[], resumed: boolean) {
  return yield* Effect.forEach(files, (file, index): Effect.Effect<Attachment, AgentTurnFailed | SandboxError> => {
    const name = (file.filename ?? `attachment-${index + 1}`).replace(SAFE_FILE_NAME, "-").slice(-120) || `attachment-${index + 1}`;
    const path = `${prefix}-${index + 1}-${name}`;
    return writeAttachment(session, path, file).pipe(
      Effect.catchIf(() => resumed, (error) => Effect.as(
        Effect.logWarning("Could not fetch an attachment again for the resumed turn", error),
        { path, mediaType: file.mediaType } satisfies Attachment,
      )),
    );
  }, { concurrency: 4 });
});

const inlineImages = (attachments: readonly Attachment[]) =>
  attachments.flatMap(({ image }) => image ? [{ type: "file" as const, mediaType: image.mediaType, data: image.data }] : []);

const STEER_CHECK_TIMEOUT = Duration.seconds(10);

const waitingSteers = Effect.fn("waitingSteers")(function* (session: SandboxSession, options: AgentTaskOptions) {
  const steers = yield* AgentConvex.use((convex) => convex.action(api.promptQueue.waitingSteersFromAgent, grantArgs(options))).pipe(
    Effect.timeout(STEER_CHECK_TIMEOUT),
  );
  return yield* Effect.forEach(steers, Effect.fnUntraced(function* ({ id, text, files: parts }) {
    const files = parts.flatMap((part) => part.type === "file" && r2KeyOf(part) ? [part] : []);
    const attachments = yield* writeAttachments(session, `${attachmentsDir(options.threadId)}/${id}`, files, false);
    const prompt = requestText(text, attachments);
    return {
      data: { id, text, files, ...(prompt === text ? {} : { prompt }) },
      files: inlineImages(attachments),
    } satisfies SteerMessage;
  }));
});

const GITHUB_TOKEN_SYNC = Duration.minutes(2);

const onServer = <A, E>(effect: Effect.Effect<A, E, ServerServices>) =>
  Effect.flatMap(Effect.all([Effect.service(BoatCredentials), Effect.service(SandboxApiKeys)]), ([boat, apiKeys]) =>
    Effect.tryPromise(() => ServerRuntime.runPromise(effect.pipe(
      Effect.provideService(BoatCredentials, boat),
      Effect.provideService(SandboxApiKeys, apiKeys),
    ))));

const signInForTurn = (login: SandboxGithubLogin) => holdGithubLogin({
  signIn: onServer(signInSandboxToGithub(login)),
  signOut: onServer(signOutSandboxFromGithub(login)),
  every: GITHUB_TOKEN_SYNC,
});

const PERSIST_EVERY = Duration.seconds(5);
const HAND_OVER_AFTER = Duration.minutes(45);
const MAX_HANDOVERS = 8;
const HISTORY_MESSAGES = 50;
const RUN_STOP_GRACE = Duration.seconds(15);
const LOOP_STOP_GRACE = Duration.seconds(3);

type Resume = NonNullable<AgentTaskPayload["resume"]>;

const handOverTurn = Effect.fn("handOverTurn")(function* (
  payload: AgentTaskPayload,
  runId: string,
  recovery: boolean,
): Effect.fn.Return<"handed-over", AgentTurnFailed | AgentConvexError | PersistenceGrantInvalid, AgentConvex> {
  const { options } = payload;
  const resume: Resume = {
    from: runId,
    handovers: (payload.resume?.handovers ?? 0) + (recovery ? 0 : 1),
    recoveries: (payload.resume?.recoveries ?? 0) + (recovery ? 1 : 0),
  };
  if (resume.recoveries > MAX_RUN_RECOVERIES) {
    return yield* new AgentTurnFailed({ message: "The agent's worker kept failing, so the turn stopped. Send a message to continue." });
  }
  if (resume.handovers > MAX_HANDOVERS) {
    return yield* new AgentTurnFailed({ message: "The turn ran for six hours without finishing, so it stopped. Send a message to continue." });
  }
  const next = yield* Effect.tryPromise({
    try: async (): Promise<{ id: string }> => tasks.trigger<typeof agentTask>(AGENT_TASK_ID, { ...payload, resume }, {
      idempotencyKey: await idempotencyKeys.create(["agent-handover", runId], { scope: "global" }),
      idempotencyKeyTTL: AGENT_IDEMPOTENCY_KEY_TTL,
      tags: agentRunTags(options),
      metadata: { projectId: options.projectId, threadId: options.threadId, assistantMessageId: options.assistantMessageId },
    }),
    catch: (cause) => new AgentTurnFailed({ message: `Could not move the running turn to a new worker: ${cause instanceof Error ? cause.message : String(cause)}` }),
  });
  const moved = yield* AgentConvex.use((convex) =>
    convex.action(api.threads.handOverRunFromAgent, { ...grantArgs(options), fromRunId: runId, toRunId: next.id })).pipe(
    Effect.catchTag("PersistenceGrantInvalid", () => Effect.succeed(true)),
  );
  if (!moved) {
    yield* Effect.tryPromise(() => runs.cancel(next.id)).pipe(Effect.ignore);
    return yield* new AgentTurnFailed({ message: "The turn could not move to a new worker because the thread moved on." });
  }
  yield* Effect.logInfo("Moved the running turn to a new worker").pipe(Effect.annotateLogs({ from: runId, to: next.id, recovery }));
  return "handed-over" as const;
});

const loadConversation = Effect.fn("loadConversation")(function* (options: AgentTaskOptions) {
  const found = yield* AgentConvex.use((convex) =>
    convex.action(api.messages.listThreadFromAgent, { ...grantArgs(options), limit: HISTORY_MESSAGES, replay: true }));
  if (!found) return yield* new AgentTurnFailed({ message: "The thread moved on before this turn could load its conversation." });
  const rows = found.messages.map(toUIMessage);
  const current = rows.findIndex((row) => row.id === options.userMessageId);
  const history = (current >= 0 ? rows.slice(0, current) : rows)
    .filter((row) => row.id !== options.userMessageId && row.id !== options.assistantMessageId);
  const assistant = rows.find((row) => row.id === options.assistantMessageId);
  return {
    history,
    older: found.older,
    deferOutputs: found.supportsLiveToolContent === true,
    partial: resumableParts(assistant?.parts ?? []),
    metadata: assistant?.metadata,
  };
});

const today = Effect.map(Clock.currentTimeMillis, (now) => new Date(now).toISOString().slice(0, 10));

const otherBranchNote = (session: SandboxSession, threadBranch: string | undefined) =>
  runSandboxCommand(session, "git branch --show-current", { timeoutSeconds: 10 }).pipe(
    Effect.map((result) => {
      const branch = result.exitCode === 0 ? sandboxCommandStdout(result)?.trim() : undefined;
      return branch && threadBranch && branch !== threadBranch
        ? `The checkout is on the branch ${branch}, where it was left. This thread's own branch is ${threadBranch}.`
        : undefined;
    }),
    Effect.catch((error) => Effect.as(Effect.logWarning("Could not read the checkout's branch", error), undefined)),
  );

interface PreparedTurn {
  readonly session: SandboxSession;
  readonly start: (stopAt: number, claim: Steering["claim"]) => Effect.Effect<AgentTurn<LoopError | CliTurnError>, never, Scope.Scope>;
  readonly saveDrive: Effect.Effect<boolean>;
  readonly spent: Ref.Ref<number | undefined>;
  readonly partial: UIMessage["parts"];
  readonly storedUsage: ReturnType<typeof getAssistantRunUsage>;
  readonly deferOutputs: boolean;
  readonly contextLimit: number;
}

const prepareWorkspace = Effect.fn("prepareWorkspace")(function* (payload: AgentTaskPayload, runId: string, sandboxId: string) {
  const { options, prompt } = payload;
  const convex = yield* AgentConvex;
  const resumed = payload.resume !== undefined;
  const { harness = "kael" } = options.model;
  const prepareMachine = Effect.gen(function* () {
    const session = yield* Sandboxes.use((sandboxes) => sandboxes.session({ sandboxId, workDir: options.sandboxWorkDir }));
    yield* keepSandboxAwake(session.sandbox);
    const [login, pilotNote, drive] = yield* Effect.all([
      signInForTurn({ sandboxId, holder: runId, userId: options.userId }),
      options.pilot?.role === "pilot" && !resumed
        ? pilotBaseNote(
            { authorId: options.userId, organizationId: options.pilot.organizationId },
            { projectId: options.projectId, threadId: options.threadId, name: options.pilot.name },
          )
        : Effect.succeed(undefined),
      makeAgentTurnDrive(grantArgs(options)),
    ], { concurrency: "unbounded" });
    const [machine, attachments, checkoutNote] = yield* Effect.all([
      prepareTurnMachine(session, resumed ? "resumed" : { threadId: options.threadId, label: prompt.text }, drive.load),
      writeAttachments(session, `${attachmentsDir(options.threadId)}/${options.startedAt}`, prompt.files, resumed),
      otherBranchNote(session, options.repoBranch),
      convex.action(api.threads.markSandboxAwakeFromAgent, grantArgs(options)).pipe(
        Effect.catch((error) => Effect.logWarning("Could not record that the sandbox is awake", error)),
      ),
      harness === "kael" ? Effect.void : Effect.ignore(installCli(session, harness), { log: "Warn" }),
    ], { concurrency: "unbounded" });
    return { session, github: githubTurnContext(login), pilotNote, drive, machine, attachments, checkoutNote };
  });
  const [{ session, github, pilotNote, drive, machine, attachments, checkoutNote }, stored] = yield* Effect.all([
    prepareMachine,
    loadConversation(options),
  ], { concurrency: "unbounded" });
  yield* Effect.forkScoped(drive.recordSkills(machine.skills));
  const savingDrive = yield* Semaphore.make(1);
  const saveDrive = (machine.drive ? drive.save(machine.drive) : Effect.succeed(true)).pipe(savingDrive.withPermits(1));
  return {
    session,
    machine,
    stored,
    attachments,
    saveDrive,
    notes: [
      options.mainThreadNote,
      options.machineContext,
      checkoutNote,
      options.gitConventionsNote,
      github,
      options.pullRequestCi ? formatPullRequestCiContext(options.pullRequestCi) : undefined,
      pilotNote,
      options.pilot?.roster,
    ],
    request: requestText(prompt.text, attachments),
    today: yield* today,
    rules: [
      options.pilot
        ? pilotInstructions({ role: options.pilot.role, name: options.pilot.name, threadId: options.threadId, maxCrewThreads: MAX_CREW_THREADS })
        : undefined,
      options.subagent
        ? subagentInstructions({ path: options.subagent.path, placement: options.subagent.placement, canSpawn: options.canStartSubagents })
        : undefined,
    ].filter(Boolean).join("\n\n") || undefined,
  };
});

type Workspace = Effect.Success<ReturnType<typeof prepareWorkspace>>;

const workspaceText = (options: AgentTaskOptions, machine: Parameters<typeof workspacePreamble>[0]["machine"]) => workspacePreamble({
  workDir: options.sandboxWorkDir,
  repository: options.repository,
  branch: options.repoBranch,
  baseBranch: options.repoBaseBranch,
  machine,
  artifactsDir: `${options.sandboxWorkDir}/${threadArtifactsDir(options.threadId)}`,
  attachmentsDir: attachmentsDir(options.threadId),
});

const addStepCost = (spent: Ref.Ref<number | undefined>, price: ModelPrice): NonNullable<HarnessModel["onUsage"]> => (usage) =>
  Ref.update(spent, (cost) => cost === undefined ? undefined : cost + stepCost(price, usage));

const prepareKaelTurn = Effect.fn("prepareKaelTurn")(function* (payload: AgentTaskPayload, sandboxId: string, workspace: Workspace, selected: ResolvedModel, mcp: TurnMcpTools) {
  const { options } = payload;
  const { session, machine, stored, attachments, saveDrive } = workspace;
  const { price } = selected;
  const storedUsage = getAssistantRunUsage(stored.metadata);
  const storedCost = storedUsage ? getAssistantRunCost(stored.metadata)?.total : 0;
  const spent = yield* Ref.make(price ? storedCost : undefined);
  const model: HarnessModel = { ...selected.model, ...(price ? { onUsage: addStepCost(spent, price) } : {}) };
  const reportsToUser = !options.subagent && options.pilot?.role !== "crew";
  const tools: ToolSet = {
    ...(yield* machineTools(session, options.subagent?.placement === "shared" ? "read" : "write", model)),
    ...(yield* turnTools({
      grant: grantArgs(options),
      projectId: options.projectId,
      userId: options.userId,
      organizationId: options.organizationId,
      sandboxId,
      asksUser: reportsToUser,
      waitsOn: reportsToUser ? session : undefined,
      subagents: options.canStartSubagents ? { path: options.subagent?.path } : undefined,
      pilot: options.pilot?.role === "pilot" ? options.pilot : undefined,
      saveDrive,
    })),
    ...mcp.tools,
  };
  const context = turnContext({
    sideThread: options.sideThread,
    notes: [...workspace.notes, mcp.note],
    machine,
    olderMessages: stored.older,
    today: workspace.today,
  });
  const conversation = buildConversation({
    preamble: workspaceText(options, machine),
    history: stored.history,
    request: {
      text: workspace.request,
      context,
      files: inlineImages(attachments),
    },
    partial: stored.partial,
    historyOptions: model.historyOptions,
  });
  const instructions = harnessSystemPrompt({ toolNames: Object.keys(tools), family: model.family, rules: workspace.rules });
  const services = yield* Effect.context<AgentConvex>();
  const waiting = waitingSteers(session, options).pipe(
    Effect.catch((error) => Effect.as(Effect.logWarning("Could not read the messages sent during the turn", error), [])),
    Effect.provide(services),
  );
  return {
    session,
    start: (stopAt, claim) => startAgentLoop({
      model,
      instructions,
      conversation,
      context,
      tools,
      finishAfter: [ASK_USER_TOOL],
      partial: stored.partial,
      steering: { waiting, claim },
      stopAt,
      describeError: displayAgentError,
    }),
    saveDrive,
    spent,
    partial: stored.partial,
    storedUsage,
    deferOutputs: stored.deferOutputs,
    contextLimit: contextLimit(model),
  } satisfies PreparedTurn;
});

const cliEndpoint = Effect.fnUntraced(function* (options: AgentTaskOptions, harness: CliHarness) {
  const { provider, chatGPTSessionId } = options.model;
  if (signsInFromSandbox(harness)) {
    return { url: AMP_URL, token: yield* Effect.flatMap(readHarnessKeys(options.userId), (keys) => requireHarnessKey(keys, "amp")) };
  }
  const url = options.modelProxyUrl;
  if (!url || !isModelProvider(provider)) {
    return yield* new AgentTurnFailed({ message: `${HARNESS_LABELS[harness]} has no address to reach the model through. Send the message again.` });
  }
  const token = yield* signModelGrant({
    sub: options.userId,
    ...(options.organizationId ? { org_id: options.organizationId } : {}),
    provider,
    thread: options.threadId,
    message: options.assistantMessageId,
    ...(chatGPTSessionId ? { chatgpt: chatGPTSessionId } : {}),
  });
  return { url, token };
});

const prepareCliTurn = Effect.fn("prepareCliTurn")(function* (options: AgentTaskOptions, harness: CliHarness, workspace: Workspace) {
  const { session, machine, stored, saveDrive } = workspace;
  const { provider, modelId, reasoningEffort, chatGPTSessionId } = options.model;
  const [listing, endpoint] = yield* Effect.all([
    modelListing(provider, modelId),
    cliEndpoint(options, harness),
  ], { concurrency: "unbounded" });
  const price = chatGPTSessionId ? undefined : listing.price;
  const spent = yield* Ref.make(price ? 0 : undefined);
  const context = turnContext({ notes: workspace.notes, machine, olderMessages: false, today: workspace.today });
  return {
    session,
    start: (stopAt) => startCliTurn({
      session,
      harness,
      model: { provider, modelId, reasoning: reasoningEffort },
      endpoint,
      instructions: cliInstructions({ workspace: workspaceText(options, { ...machine, projectInstructions: [] }), rules: workspace.rules }),
      request: `${context}\n\n${workspace.request}`,
      history: historyTranscript(stored.history),
      threadId: options.threadId,
      messageId: options.assistantMessageId,
      previousMessageId: stored.history.findLast((message) => message.role === "assistant")?.id,
      stopAt,
      ...(price ? { onUsage: addStepCost(spent, price), onCost: (total) => Ref.set(spent, total) } : {}),
    }),
    saveDrive,
    spent,
    partial: [],
    storedUsage: null,
    deferOutputs: stored.deferOutputs,
    contextLimit: contextLimit(listing),
  } satisfies PreparedTurn;
});

const prepareTurn = Effect.fn("prepareAgentTurn")(function* (payload: AgentTaskPayload, runId: string, sandboxId: string) {
  const { options } = payload;
  const { harness = "kael" } = options.model;
  const workspace = prepareWorkspace(payload, runId, sandboxId);
  if (harness !== "kael") return yield* prepareCliTurn(options, harness, yield* workspace);
  const { provider } = options.model;
  if (!isModelProvider(provider)) return yield* new AgentTurnFailed({ message: "Kael's own agent cannot run this model. Choose another model." });
  const [ready, selected, mcp] = yield* Effect.all([
    workspace,
    userModel(options.userId, {
      provider,
      chatGPTSessionId: options.model.chatGPTSessionId,
      model: options.model.modelId,
      reasoningEffort: options.model.reasoningEffort,
      cacheKey: options.threadId,
    }),
    options.subagent?.placement === "shared" ? Effect.succeed<TurnMcpTools>({ tools: {} }) : turnMcpTools(options.userId, options.projectId),
  ], { concurrency: "unbounded" });
  return yield* prepareKaelTurn(payload, sandboxId, ready, selected, mcp);
});

const tokenTotals = Effect.fnUntraced(function* (prepared: PreparedTurn, usage: LoopUsage) {
  const stored = prepared.storedUsage;
  const cost = yield* Ref.get(prepared.spent);
  const inputTokens = (stored?.inputTokens ?? 0) + usage.inputTokens;
  const outputTokens = (stored?.outputTokens ?? 0) + usage.outputTokens;
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    cachedInputTokens: (stored?.cachedInputTokens ?? 0) + usage.cachedInputTokens,
    cacheWriteTokens: (stored?.cacheWriteTokens ?? 0) + usage.cacheWriteTokens,
    ...(cost === undefined ? {} : { cost: { total: cost } }),
  };
});

const contextUsage = (prepared: PreparedTurn, usage: LoopUsage) =>
  usage.contextTokens > 0 ? { contextUsage: { totalTokens: usage.contextTokens, limit: prepared.contextLimit } } : {};

const finishedRun = (options: AgentTaskOptions, completedAt: number) => ({
  startedAt: options.startedAt,
  completedAt,
  durationSeconds: Math.max(0, Math.round((completedAt - options.startedAt) / 1_000)),
});

const runTurn = Effect.fn("runAgentTurn")(function* (options: AgentTaskOptions, prepared: PreparedTurn, stopAt: number) {
  const convex = yield* AgentConvex;
  const stream = yield* AgentUIStream;
  const saveReply = replySaves();
  const oneSave = yield* Semaphore.make(1);
  const write = (
    parts: UIMessage["parts"],
    metadata: unknown,
    extra: { metrics?: ReturnType<typeof turnRunMetrics>; text?: string; claims?: string[] } = {},
  ) => saveReply(parts, (slice) => convex.action(api.messages.patchAssistantFromAgent, { ...grantArgs(options), ...slice, metadata, ...extra }));
  const save = (...args: Parameters<typeof write>) => write(...args).pipe(oneSave.withPermits(1), Effect.uninterruptible);
  const claimSteers: Steering["claim"] = ({ ids, parts, usage, record }) => tokenTotals(prepared, usage).pipe(
    Effect.flatMap((usage) => write(parts, { usage, run: { startedAt: options.startedAt } }, { claims: [...ids] })),
    Effect.map((result) => result.status === "saved"),
    Effect.catchTag("PersistenceGrantInvalid", () => Effect.succeed(false)),
    Effect.catch((error) => Effect.as(Effect.logWarning("Could not confirm that a message sent during the turn was saved", error), true)),
    Effect.tap((claimed) => claimed ? record : Effect.void),
    oneSave.withPermits(1),
  );
  const turn = yield* prepared.start(stopAt, claimSteers);
  const { recorder } = turn;
  const tokens = Effect.flatMap(turn.usage, (usage) => tokenTotals(prepared, usage));

  let saved: string | undefined;
  const saveProgress = Effect.gen(function* () {
    const usage = yield* tokens;
    const current = `${recorder.version}:${usage.cost?.total ?? 0}`;
    if (current === saved) return;
    yield* save(recorder.parts, { usage, run: { startedAt: options.startedAt } });
    saved = current;
  }).pipe(Effect.catch((error) => Effect.logWarning("Could not save the turn's progress", error)));
  const saving = yield* Effect.forkScoped(Effect.repeat(Effect.andThen(Effect.sleep(PERSIST_EVERY), saveProgress), Schedule.forever));

  const saveStopped = Effect.gen(function* () {
    yield* turn.stop.pipe(Effect.interruptible, Effect.timeout(LOOP_STOP_GRACE), Effect.ignore);
    yield* Fiber.interrupt(saving);
    const parts = sanitizeStoppedAssistantParts(recorder.parts);
    yield* save(parts, {
      usage: yield* tokens,
      ...contextUsage(prepared, yield* turn.usage),
      run: finishedRun(options, yield* Clock.currentTimeMillis),
    }, { text: searchableText(parts) });
  }).pipe(Effect.timeout("10 seconds"), Effect.ignore);

  const deferredSource = { threadId: options.threadId, messageId: options.assistantMessageId };
  const replayed = replayChunks(prepared.deferOutputs
    ? prepared.partial.map((part) => deferMachineToolContent(part, deferredSource))
    : prepared.partial);
  const live = Stream.toReadableStream(turn.stream);
  const lost = yield* Effect.forEach(replayed, (chunk) => stream.append(chunk), { discard: true }).pipe(
    Effect.andThen(stream.pipe(prepared.deferOutputs ? live.pipeThrough(deferToolOutputs(deferredSource)) : live)),
    Effect.as(undefined),
    Effect.catchIf((error) => !isAbortError(error), (error) => Effect.succeed(error)),
    Effect.onInterrupt(() => saveStopped),
  );
  if (lost) yield* turn.detach;
  yield* Fiber.interrupt(saving);
  const end = lost
    ? { status: "lost" as const, error: lost }
    : yield* turn.end.pipe(Effect.catchCause((cause) => Effect.succeed({ status: "failed" as const, error: Cause.squash(cause) })));
  return { end, recorder, usage: yield* turn.usage, save };
});

const linkPullRequests = Effect.fn("linkPullRequests")(function* (options: AgentTaskOptions, session: SandboxSession) {
  const pushes = yield* readBranchPushes(session);
  if (pushes.length === 0) return;
  const { userId: authorId, organizationId, projectId, threadId } = options;
  const owner = { authorId, ...(organizationId ? { organizationId } : {}) };
  yield* onServer(linkPushedPullRequestsAs(owner, { projectId, threadId }, pushes));
}, Effect.timeout("20 seconds"), Effect.catch((error) => Effect.logWarning("Could not link the pull requests this thread pushed", error)));

export const streamAgentTurn = Effect.fn("streamAgentTurn")(function* (payload: AgentTaskPayload, runId: string) {
  const { options } = payload;
  const convex = yield* AgentConvex;
  const sandboxId = options.sandboxId;
  if (!sandboxId) return yield* new AgentTurnFailed({ message: "This thread has no machine to run on." });
  const stopAt = (yield* Clock.currentTimeMillis) + Duration.toMillis(HAND_OVER_AFTER);
  if (payload.resume) {
    const claimed = yield* convex.action(api.threads.handOverRunFromAgent, { ...grantArgs(options), fromRunId: payload.resume.from, toRunId: runId });
    if (!claimed) {
      yield* Effect.logInfo("The turn ended before this worker could continue it").pipe(Effect.annotateLogs({ from: payload.resume.from, runId }));
      return "handed-over" as const;
    }
  } else {
    const owned = yield* convex.action(api.threads.markTaskTurnStartedFromAgent, { ...grantArgs(options), runId, sandboxId });
    if (owned === false) {
      yield* Effect.logInfo("Another turn took the thread before this worker started").pipe(Effect.annotateLogs({ runId }));
      return "handed-over" as const;
    }
  }
  const prepared = yield* prepareTurn(payload, runId, sandboxId);
  const { end, recorder, usage, save } = yield* runTurn(options, prepared, stopAt);
  const completedAt = yield* Clock.currentTimeMillis;
  const tokens = yield* tokenTotals(prepared, usage);
  if (end.status === "out-of-time" || end.status === "lost") {
    const lost = end.status === "lost";
    if (lost) yield* Effect.logWarning("The worker lost the turn's stream; moving the turn to a new worker", end.error);
    yield* save(lost ? resumableParts(recorder.parts) : recorder.parts, { usage: tokens, run: { startedAt: options.startedAt } });
    return yield* handOverTurn(payload, runId, lost);
  }
  const metadata = { usage: tokens, ...contextUsage(prepared, usage), run: finishedRun(options, completedAt) };
  const parts = sanitizeStoppedAssistantParts(recorder.parts);
  yield* save(parts, metadata, {
    text: searchableText(parts),
    metrics: turnRunMetrics(options, parts, { durationMs: completedAt - options.startedAt, ...tokens }),
  });
  yield* prepared.saveDrive;
  yield* AgentUIStream.use((stream) => stream.append({ type: "message-metadata", messageMetadata: metadata }));
  yield* AgentUIStream.use((stream) => stream.append({ type: "finish" }));
  yield* linkPullRequests(options, prepared.session);
  return end.status === "failed" ? { status: "failed", error: end.error } satisfies TurnOutcome : { status: "finished" } satisfies TurnOutcome;
}, Effect.scoped);

const finishCancelledRun = (options: AgentTaskOptions, runId: string) =>
  Effect.all([
    closeStream("Failed to close cancelled assistant stream"),
    markRunFinished(options, runId, "cancelled").pipe(
      Effect.catch((error) => Effect.logError("Failed to mark cancelled agent run as finished", error)),
    ),
  ], { concurrency: "unbounded", discard: true });

const attemptOf = (ctx: { run: { id: string }; attempt: { number: number } }): AgentRunAttempt =>
  ({ runId: ctx.run.id, attempt: ctx.attempt.number });

export const agentTask = task<typeof AGENT_TASK_ID, AgentTaskPayload, { ok: true }>({
  id: AGENT_TASK_ID,
  machine: "small-1x",
  retry: {
    maxAttempts: 1,
  },
  onFailure: ({ payload, error, ctx, signal }) => WorkerRuntime.runPromise(Effect.gen(function* () {
    if (signal.aborted || isAbortError(error)) return;
    yield* recordRunIssue(payload.options, error, attemptOf(ctx));
  })),
  onCancel: ({ payload, ctx, runPromise }) => WorkerRuntime.runPromise(
    Effect.promise(() => runPromise.then(() => undefined, () => undefined)).pipe(
      Effect.timeout(RUN_STOP_GRACE),
      Effect.ignore,
      Effect.andThen(finishCancelledRun(payload.options, ctx.run.id)),
    ),
  ),
  run: (payload: AgentTaskPayload, { ctx, signal }) => WorkerRuntime.runPromise(
    settleAgentRun(
      payload.options,
      attemptOf(ctx),
      streamAgentTurn(payload, ctx.run.id).pipe(withAgentSandboxes(grantArgs(payload.options))),
    ).pipe(
      Effect.as({ ok: true as const }),
    ),
    { signal },
  ),
});
