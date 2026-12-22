export const CLI_HARNESSES = ["claude-code", "codex", "opencode", "grok"] as const;
export const AGENT_HARNESSES = ["kael", ...CLI_HARNESSES] as const;

export type CliHarness = (typeof CLI_HARNESSES)[number];
export type AgentHarness = (typeof AGENT_HARNESSES)[number];

export const HARNESS_LABELS: Record<AgentHarness, string> = {
  kael: "Kael",
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  grok: "Grok Build",
};

const PROVIDER_HARNESSES: Readonly<Record<string, readonly AgentHarness[]>> = {
  anthropic: ["kael", "claude-code", "opencode"],
  openai: ["kael", "codex", "opencode"],
  google: ["kael", "opencode"],
  xai: ["kael", "grok", "opencode"],
  openrouter: ["kael", "opencode"],
};

const KAEL_ONLY: readonly AgentHarness[] = ["kael"];

export function isAgentHarness(value: unknown): value is AgentHarness {
  return typeof value === "string" && AGENT_HARNESSES.some((harness) => harness === value);
}

export function harnessesFor(provider: string | undefined): readonly AgentHarness[] {
  return (provider === undefined ? undefined : PROVIDER_HARNESSES[provider]) ?? KAEL_ONLY;
}

export function selectAgentHarness(provider: string | undefined, requested: string | undefined): AgentHarness {
  return harnessesFor(provider).find((harness) => harness === requested) ?? "kael";
}
