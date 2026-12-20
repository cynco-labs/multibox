"use node";

import {
  type SandboxError,
  runSandboxCommand,
  SANDBOX_HOME,
  Sandboxes,
  type SandboxSession,
} from "@multibox/agent/sandbox";
import { Effect, Schema } from "effect";

import type { ActionContext } from "./action";
import type { ConvexFailure } from "./errors";
import { sandboxCommandText } from "./sandboxCommandOutput";

export type ProjectSandbox = { sandboxId: string };

const GIT_COMMAND_TIMEOUT_SECONDS = 120;

export class SandboxCommandFailed extends Schema.TaggedError<SandboxCommandFailed>()("SandboxCommandFailed", {
  message: Schema.String,
  exitCode: Schema.Number,
}) {}

export const connectProjectSandbox = Effect.fnUntraced(function* (
  project: ProjectSandbox,
): Effect.fn.Return<SandboxSession, SandboxError | ConvexFailure, Sandboxes | ActionContext> {
  return yield* Sandboxes.use((sandboxes) => sandboxes.session({ sandboxId: project.sandboxId, workDir: SANDBOX_HOME }));
});

export const runGit = Effect.fnUntraced(function* (
  session: SandboxSession,
  command: string,
  options: { allowFailure?: boolean } = {},
) {
  const result = yield* runSandboxCommand(session, command, { timeoutSeconds: GIT_COMMAND_TIMEOUT_SECONDS });
  if (!options.allowFailure && result.exitCode !== undefined && result.exitCode !== 0) {
    return yield* new SandboxCommandFailed({
      message: sandboxCommandText(result) || "Sandbox Git command failed.",
      exitCode: result.exitCode,
    });
  }
  return result;
});
