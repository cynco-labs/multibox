import type { CliHarness } from "@kael/shared/agent-harnesses";

import type { ReasoningLevel } from "../model";
import { claudeEvents } from "./claude-events";
import { codexEvents } from "./codex-events";
import { opencodeEvents } from "./opencode-events";
import type { ReadCliEvent, TokenTotals } from "./transcript";

export const PROMPT_FILE = "prompt";
export const INSTRUCTIONS_FILE = "instructions.md";

export interface CliModel {
  readonly provider: string;
  readonly modelId: string;
  readonly reasoning?: ReasoningLevel | undefined;
}

export interface ModelEndpoint {
  readonly url: string;
  readonly token: string;
}

export interface CliSession {
  readonly id: string;
  readonly resumed: boolean;
}

export interface CliLaunchRequest {
  readonly model: CliModel;
  readonly endpoint: ModelEndpoint;
  readonly workDir: string;
  readonly runDir: string;
  readonly instructions: string;
  readonly session?: CliSession | undefined;
}

export interface CliLaunch {
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly unset?: readonly string[];
}

export interface CliDefinition {
  readonly packageName: string;
  readonly version: string;
  readonly bin: string;
  readonly namesSessions: boolean;
  readonly takesInstructions: boolean;
  readonly reportsContext: boolean;
  readonly launch: (request: CliLaunchRequest) => CliLaunch;
  readonly events: (options: { readonly callPrefix: string; readonly baseline?: TokenTotals | undefined }) => ReadCliEvent;
}

const TOKEN_ENV = "KAEL_MODEL_TOKEN";

const claudeEffort = (reasoning: ReasoningLevel | undefined) => reasoning === "none" ? "low" : reasoning;

export const CLI_DEFINITIONS: Record<CliHarness, CliDefinition> = {
  "claude-code": {
    packageName: "@anthropic-ai/claude-code",
    version: "2.1.354",
    bin: "claude",
    namesSessions: true,
    takesInstructions: true,
    reportsContext: true,
    launch: ({ model, endpoint, instructions, session }) => {
      const effort = claudeEffort(model.reasoning);
      return {
        args: [
          "-p", "--verbose", "--output-format", "stream-json", "--include-partial-messages", "--dangerously-skip-permissions",
          "--model", model.modelId,
          ...(effort ? ["--effort", effort] : []),
          ...(session ? [session.resumed ? "--resume" : "--session-id", session.id] : []),
          "--append-system-prompt", instructions,
        ],
        env: {
          ANTHROPIC_BASE_URL: `${endpoint.url}/anthropic`,
          ANTHROPIC_API_KEY: endpoint.token,
          IS_SANDBOX: "1",
          DISABLE_AUTOUPDATER: "1",
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        },
        unset: ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_MODEL", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"],
      };
    },
    events: claudeEvents,
  },
  codex: {
    packageName: "@openai/codex",
    version: "0.179.0",
    bin: "codex",
    namesSessions: false,
    takesInstructions: true,
    reportsContext: false,
    launch: ({ model, endpoint, instructions, session }) => ({
      args: [
        "exec", "--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox",
        "-m", model.modelId,
        "-c", `model_provider="kael"`,
        "-c", `model_providers.kael={name="Kael",base_url=${JSON.stringify(`${endpoint.url}/openai/v1`)},env_key="${TOKEN_ENV}",wire_api="responses"}`,
        "-c", `developer_instructions=${JSON.stringify(instructions)}`,
        "-c", `model_reasoning_summary="auto"`,
        ...(model.reasoning ? ["-c", `model_reasoning_effort="${model.reasoning}"`] : []),
        ...(session ? ["resume", session.id] : []),
      ],
      env: { [TOKEN_ENV]: endpoint.token },
    }),
    events: codexEvents,
  },
  opencode: {
    packageName: "opencode-ai",
    version: "1.19.6",
    bin: "opencode",
    namesSessions: false,
    takesInstructions: true,
    reportsContext: true,
    launch: ({ model, endpoint, runDir, workDir, session }) => {
      const baseURL = `${endpoint.url}/${model.provider}${model.provider === "google" ? "/v1beta" : "/v1"}`;
      return {
        args: [
          "run", "--format", "json", "--thinking", "--auto",
          "-m", `${model.provider}/${model.modelId}`,
          ...(model.reasoning ? ["--variant", model.reasoning] : []),
          ...(session ? ["-s", session.id] : []),
          "--dir", workDir,
        ],
        env: {
          OPENCODE_CONFIG_CONTENT: JSON.stringify({
            share: "disabled",
            autoupdate: false,
            enabled_providers: [model.provider],
            instructions: [`${runDir}/${INSTRUCTIONS_FILE}`],
            provider: { [model.provider]: { options: { baseURL, apiKey: endpoint.token }, models: { [model.modelId]: {} } } },
          }),
        },
      };
    },
    events: opencodeEvents,
  },
  grok: {
    packageName: "@xai-official/grok",
    version: "1.0.116",
    bin: "grok",
    namesSessions: true,
    takesInstructions: true,
    reportsContext: true,
    launch: ({ model, endpoint, runDir, instructions, session }) => ({
      args: [
        "--prompt-file", `${runDir}/${PROMPT_FILE}`,
        "-m", model.modelId,
        ...(session ? [session.resumed ? "-r" : "-s", session.id] : []),
        "--always-approve", "--output-format", "streaming-messages-json", "--include-partial-messages",
        ...(model.reasoning ? ["--reasoning-effort", model.reasoning] : []),
        "--rules", instructions,
      ],
      env: {
        GROK_MODELS_BASE_URL: `${endpoint.url}/xai/v1`,
        XAI_API_KEY: endpoint.token,
        GROK_DISABLE_AUTOUPDATER: "1",
        GROK_TELEMETRY_ENABLED: "0",
      },
    }),
    events: claudeEvents,
  },
  amp: {
    packageName: "@ampcode/cli",
    version: "0.0.1797883240-geaeb9e",
    bin: "amp",
    namesSessions: false,
    takesInstructions: false,
    reportsContext: false,
    launch: ({ model, endpoint, session }) => ({
      args: [
        ...(session ? ["threads", "continue", session.id] : []),
        "--execute", "--stream-json-thinking", "--dangerously-allow-all",
        ...(session ? [] : ["--no-archive-after-execute"]),
        "--mode", model.modelId,
      ],
      env: { AMP_URL: endpoint.url, AMP_API_KEY: endpoint.token, AMP_SKIP_UPDATE_CHECK: "1" },
    }),
    events: claudeEvents,
  },
};
