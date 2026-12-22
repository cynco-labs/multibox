import "@tanstack/react-start/server-only";

import { agentTool, AskUserError, askUserTool, crewTools, modelTools, subagentTools, waitTools, type AgentTool } from "@kael/agent";
import type { SandboxSession } from "@kael/agent/sandbox";
import { api } from "@kael/backend/convex/_generated/api";
import type { ToolSet } from "ai";
import { Effect, Schema } from "effect";

import { makeCrewPort } from "#/lib/pilot-server";
import { crewTranscript } from "#/lib/pilot-report";
import { makeSubagentPort } from "#/lib/subagent-server";
import { makeWaitPort } from "#/lib/wait-server";
import { AgentConvex } from "#/trigger/convex";

export interface TurnToolsContext {
  readonly grant: { readonly threadId: string; readonly assistantMessageId: string; readonly persistenceToken: string };
  readonly projectId: string;
  readonly userId: string;
  readonly organizationId?: string | undefined;
  readonly sandboxId: string;
  readonly asksUser: boolean;
  readonly waitsOn?: Pick<SandboxSession, "sdk"> | undefined;
  readonly subagents?: { readonly path?: string | undefined } | undefined;
  readonly pilot?: { readonly name: string; readonly organizationId?: string | undefined } | undefined;
  readonly saveDrive: Effect.Effect<boolean>;
}

const ThreadReadInput = Schema.Struct({
  threadId: Schema.optional(Schema.String.annotate({
    description: "The thread to read: this thread (the default), the main thread when this is a side thread, or one of the main thread's side threads.",
  })),
  messages: Schema.Finite.annotate({ description: "How many messages to read (1-20, default 10). Long messages are shortened unless you read one message at a time." })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(10))),
  skip: Schema.Finite.annotate({ description: "How many of the latest messages to skip, to page back through older history (default 0)." })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
});

const MAX_THREAD_READ_SKIP = 200;

export function threadHistory(heading: string, page: Parameters<typeof crewTranscript>[0], skip: number, older: boolean) {
  return [
    `${heading}: showing ${page.length} messages that end ${skip} before the latest.`,
    crewTranscript(page),
    !older
      ? undefined
      : skip + page.length > MAX_THREAD_READ_SKIP
        ? `Older messages remain, but thread_read reaches only ${MAX_THREAD_READ_SKIP} messages back.`
        : `Older messages remain; call thread_read with skip ${skip + page.length} to read them.`,
  ].filter(Boolean).join("\n\n");
}

export function turnAgentTools(context: TurnToolsContext): AgentTool<AgentConvex>[] {
  const threadRead = agentTool(
    "thread_read",
    "Read a Kael thread's conversation as the user sees it: their messages and the replies, newest last. Page back through older history with skip. Use it for history that is not in this conversation, or to read the main thread from a side thread.",
    ThreadReadInput,
    ({ threadId, messages, skip }) => Effect.gen(function* () {
      const from = Math.max(0, Math.floor(skip));
      if (from > MAX_THREAD_READ_SKIP) return `thread_read reaches ${MAX_THREAD_READ_SKIP} messages back; older history is not available here.`;
      const found = yield* AgentConvex.use((convex) => convex.action(api.messages.listThreadFromAgent, {
        ...context.grant,
        ...(threadId ? { targetThreadId: threadId } : {}),
        limit: Math.min(20, Math.max(1, Math.floor(messages))),
        skip: from,
      }));
      if (!found) return `There is no thread ${threadId} on this machine. Leave threadId out to read this thread.`;
      return threadHistory(`Thread "${found.title}" (${found.threadId})`, found.messages, from, found.older);
    }),
  );
  const askUser = askUserTool(({ questions }) => AgentConvex.use((convex) => convex.action(api.inputRequests.askFromAgent, {
    ...context.grant,
    questions: questions.map(({ question, options }) => ({ question, options: [...options] })),
  })).pipe(
    Effect.filterOrFail((asked) => asked, () => new AskUserError({ message: "The turn has ended, so the question was not asked." })),
    Effect.as("Asked. Your turn ends now, and the answer arrives as the user's next message."),
  ));
  const { pilot, subagents, waitsOn } = context;
  return [
    threadRead,
    ...(context.asksUser ? [askUser] : []),
    ...(waitsOn
      ? waitTools(makeWaitPort({
          grant: context.grant,
          owner: { authorId: context.userId, ...(context.organizationId ? { organizationId: context.organizationId } : {}) },
          session: waitsOn,
        }))
      : []),
    ...(subagents
      ? subagentTools(makeSubagentPort(
          { authorId: context.userId, organizationId: context.organizationId },
          { projectId: context.projectId, threadId: context.grant.threadId, path: subagents.path, sandboxId: context.sandboxId },
        ))
      : []),
    ...(pilot
      ? crewTools(makeCrewPort(
          { authorId: context.userId, ...(pilot.organizationId ? { organizationId: pilot.organizationId } : {}) },
          { projectId: context.projectId, threadId: context.grant.threadId, name: pilot.name },
          context.saveDrive,
        ))
      : []),
  ];
}

export const turnTools = Effect.fnUntraced(function* (context: TurnToolsContext) {
  const services = yield* Effect.context<AgentConvex>();
  const tools: ToolSet = modelTools(turnAgentTools(context), (effect, signal) =>
    Effect.runPromiseWith(services)(effect, signal ? { signal } : undefined));
  return tools;
});
