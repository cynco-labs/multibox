import { SandboxError as SdkError, type ErrorCode } from "@opencoredev/sandbox-sdk";
import { readUpTo } from "@multibox/shared/read-up-to";
import { Schema } from "effect";

export const SAIL_SANDBOX_API = "https://sailbox-api.sailresearch.com/v1";
export const SAIL_PLATFORM_API = "https://api.sailresearch.com/v1";
export const SAIL_APP_NAME = "multibox";

const REQUEST_TIMEOUT_MS = 90_000;

const ErrorBody = Schema.Struct({
  error: Schema.Struct({
    message: Schema.optional(Schema.String),
    type: Schema.optional(Schema.NullOr(Schema.String)),
    code: Schema.optional(Schema.NullOr(Schema.String)),
  }),
});
const decodeErrorBody = Schema.decodeUnknownOption(Schema.fromJsonString(ErrorBody));

const AppResponse = Schema.Struct({ id: Schema.String });
const decodeApp = Schema.decodeUnknownSync(AppResponse);

const StdinAccepted = Schema.Struct({ accepted_through: Schema.Number });
const decodeStdinAccepted = Schema.decodeUnknownSync(StdinAccepted);

export const ExecEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("started"), exec_request_id: Schema.String }),
  Schema.Struct({ type: Schema.Literals(["stdout", "stderr", "snapshot"]), data: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("exit"),
    status: Schema.optional(Schema.String),
    return_code: Schema.optional(Schema.NullOr(Schema.Number)),
    timed_out: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("error"), message: Schema.optional(Schema.String) }),
  Schema.Struct({ type: Schema.Literal("heartbeat") }),
]);
export type ExecEvent = typeof ExecEvent.Type;
const decodeExecEvent = Schema.decodeUnknownOption(Schema.fromJsonString(ExecEvent));

export interface SailExecRequest {
  readonly command: string;
  readonly cwd?: string;
  readonly env?: Record<string, string>;
  readonly timeoutSeconds?: number;
  readonly pty?: { readonly cols: number; readonly rows: number };
  readonly signal?: AbortSignal;
}

export type SailMethod = "GET" | "POST" | "PUT" | "DELETE";

export interface SailClient {
  readonly json: (method: SailMethod, path: string, options?: { body?: unknown; query?: Record<string, string>; sandboxId?: string }) => Promise<unknown>;
  readonly appId: () => Promise<string>;
  readonly exec: (sandboxId: string, request: SailExecRequest, onEvent: (event: ExecEvent) => void) => Promise<void>;
  readonly cancel: (sandboxId: string, execId: string) => Promise<void>;
  readonly writeStdin: (sandboxId: string, execId: string, offset: number, data: Uint8Array) => Promise<number>;
  readonly resize: (sandboxId: string, execId: string, cols: number, rows: number) => Promise<void>;
  readonly readFile: (sandboxId: string, path: string) => Promise<Uint8Array>;
  readonly readFileUpTo: (sandboxId: string, path: string, maxBytes: number) => Promise<Uint8Array | undefined>;
  readonly writeFile: (sandboxId: string, path: string, data: Uint8Array, mode?: number) => Promise<void>;
}

export interface SailClientOptions {
  readonly apiKey: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly sandboxApi?: string;
  readonly platformApi?: string;
}

function errorCode(status: number, body: string): ErrorCode {
  if (status === 401 || status === 403) return "auth";
  if (status === 402 || status === 429) return "quota";
  if (status === 404) return body.includes("read sailbox file") ? "file_not_found" : "not_found";
  if (status === 409 && body.includes("not a regular file")) return "file_not_found";
  if (status === 400 || status === 422) return "invalid_argument";
  if (status >= 500) return "unavailable";
  return "provider";
}

export function sailFailure(message: string, code: ErrorCode, sandboxId?: string, cause?: unknown) {
  return new SdkError(message, {
    code,
    provider: "sail",
    sandboxId,
    retryable: code === "unavailable" || code === "quota",
    cause,
  });
}

async function failed(response: Response, sandboxId: string | undefined) {
  const body = await response.text();
  const detail = decodeErrorBody(body);
  const message = detail._tag === "Some" && detail.value.error.message ? detail.value.error.message : `HTTP ${response.status}`;
  return sailFailure(`Sail: ${message} (HTTP ${response.status})`, errorCode(response.status, body), sandboxId);
}

function base64Bytes(data: string) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export const decodeOutput = base64Bytes;

export function makeSailClient(options: SailClientOptions): SailClient {
  const fetch = options.fetch ?? globalThis.fetch;
  const sandboxApi = options.sandboxApi ?? SAIL_SANDBOX_API;
  const platformApi = options.platformApi ?? SAIL_PLATFORM_API;
  const headers = (extra: Record<string, string> = {}) => ({
    authorization: `Bearer ${options.apiKey}`,
    "user-agent": "Multibox",
    ...extra,
  });

  const send = async (url: string, init: RequestInit, sandboxId: string | undefined) => {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (cause) {
      if (init.signal?.aborted) throw sailFailure("Sail request was aborted.", "aborted", sandboxId, cause);
      throw sailFailure("Could not reach Sail.", "unavailable", sandboxId, cause);
    }
    if (!response.ok) throw await failed(response, sandboxId);
    return response;
  };

  const requestJson = async (base: string, method: SailMethod, path: string, request: { body?: unknown; query?: Record<string, string>; sandboxId?: string } = {}) => {
    const url = new URL(`${base}${path}`);
    for (const [name, value] of Object.entries(request.query ?? {})) url.searchParams.set(name, value);
    const response = await send(url.toString(), {
      method,
      headers: headers(request.body === undefined ? {} : { "content-type": "application/json" }),
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }, request.sandboxId);
    const text = await response.text();
    return text ? JSON.parse(text) : {};
  };

  let app: Promise<string> | undefined;
  const appId = () => {
    app ??= requestJson(platformApi, "POST", "/apps/find", { body: { name: SAIL_APP_NAME, mint_if_missing: true } })
      .then((response) => decodeApp(response).id)
      .catch((error: unknown) => {
        app = undefined;
        throw error;
      });
    return app;
  };

  const filePath = (sandboxId: string, path: string) =>
    `${sandboxApi}/sailboxes/${encodeURIComponent(sandboxId)}/files?path=${encodeURIComponent(path)}`;

  const openFile = (sandboxId: string, path: string) => send(filePath(sandboxId, path), {
    headers: headers(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }, sandboxId);

  return {
    json: (method, path, request) => requestJson(sandboxApi, method, path, request),
    appId,
    exec: async (sandboxId, request, onEvent) => {
      const response = await send(`${sandboxApi}/sailboxes/${encodeURIComponent(sandboxId)}/exec`, {
        method: "POST",
        headers: headers({ "content-type": "application/json" }),
        body: JSON.stringify({
          command: request.command,
          ...(request.cwd && { cwd: request.cwd }),
          ...(request.env && Object.keys(request.env).length > 0 && { env: request.env }),
          ...(request.timeoutSeconds && { timeout: request.timeoutSeconds }),
          ...(request.pty && { pty: true, cols: request.pty.cols, rows: request.pty.rows }),
        }),
        ...(request.signal && { signal: request.signal }),
      }, sandboxId);
      if (!response.body) throw sailFailure("Sail returned no command output stream.", "provider", sandboxId);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffered = "";
      const emit = (line: string) => {
        if (!line.trim()) return;
        const event = decodeExecEvent(line);
        if (event._tag === "Some") onEvent(event.value);
      };
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffered += value;
          let newline = buffered.indexOf("\n");
          while (newline >= 0) {
            emit(buffered.slice(0, newline));
            buffered = buffered.slice(newline + 1);
            newline = buffered.indexOf("\n");
          }
        }
      } catch (cause) {
        throw sailFailure("Lost the connection to Sail while a command ran.", "outcome_unknown", sandboxId, cause);
      }
      emit(buffered);
    },
    cancel: async (sandboxId, execId) => {
      await requestJson(sandboxApi, "POST", `/sailboxes/${encodeURIComponent(sandboxId)}/exec/${encodeURIComponent(execId)}/cancel`, {
        body: { force: true },
        sandboxId,
      });
    },
    writeStdin: async (sandboxId, execId, offset, data) => {
      const url = `${sandboxApi}/sailboxes/${encodeURIComponent(sandboxId)}/exec/${encodeURIComponent(execId)}/stdin?offset=${offset}`;
      const response = await send(url, {
        method: "PUT",
        headers: headers({ "content-type": "application/octet-stream" }),
        body: new Uint8Array(data),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }, sandboxId);
      return decodeStdinAccepted(await response.json()).accepted_through;
    },
    resize: async (sandboxId, execId, cols, rows) => {
      await requestJson(sandboxApi, "POST", `/sailboxes/${encodeURIComponent(sandboxId)}/exec/${encodeURIComponent(execId)}/resize`, {
        body: { cols, rows },
        sandboxId,
      });
    },
    readFile: async (sandboxId, path) => new Uint8Array(await (await openFile(sandboxId, path)).arrayBuffer()),
    readFileUpTo: async (sandboxId, path, maxBytes) => readUpTo(await openFile(sandboxId, path), maxBytes),
    writeFile: async (sandboxId, path, data, mode) => {
      const url = `${filePath(sandboxId, path)}&create_parents=true${mode === undefined ? "" : `&mode=${mode & 0o777}`}`;
      await send(url, {
        method: "PUT",
        headers: headers({ "content-type": "application/octet-stream" }),
        body: new Uint8Array(data),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }, sandboxId);
    },
  };
}
