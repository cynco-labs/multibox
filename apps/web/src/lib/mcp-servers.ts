export const MCP_SETTINGS = "Settings → MCP servers";
export const MCP_API = "/api/mcp";
export const MAX_MCP_SERVERS = 20;

export const MCP_AUTH_KINDS = ["none", "token", "header", "oauth"] as const;
export type McpAuthKind = (typeof MCP_AUTH_KINDS)[number];

export interface McpServerView {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly url: string;
  readonly auth: McpAuthKind;
  readonly headerName?: string | undefined;
  readonly enabled: boolean;
  readonly signedIn?: boolean | undefined;
  readonly projectIds?: readonly string[] | undefined;
}

export interface McpServersResponse {
  readonly servers: readonly McpServerView[];
}

export interface McpTestResponse {
  readonly tools: readonly { readonly name: string; readonly description?: string | undefined }[];
}

export const MCP_SIGN_IN_OUTCOMES = {
  connected: "Signed in.",
  declined: "The sign-in was cancelled or refused.",
  expired: "That sign-in expired or was started elsewhere. Start it again.",
  failed: "The sign-in did not work. Try again, or connect with an access token if the server offers one.",
  unsupported: "This server does not offer a sign-in Kael can use. Connect with an access token instead.",
  limited: "Too many attempts. Wait a few minutes, then try again.",
} as const;

export type McpSignInOutcome = keyof typeof MCP_SIGN_IN_OUTCOMES;

export const isMcpSignInOutcome = (value: unknown): value is McpSignInOutcome =>
  typeof value === "string" && Object.hasOwn(MCP_SIGN_IN_OUTCOMES, value);
