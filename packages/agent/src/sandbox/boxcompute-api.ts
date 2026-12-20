import { SandboxError as SdkError, type ErrorCode } from "@opencoredev/sandbox-sdk";
import { Schema } from "effect";

import { LenientOptional } from "../internal/schema";

export const BOXCOMPUTE_API = "https://api.boxcompute.ai/api/v2";
export const BOXCOMPUTE_WORKSPACE_NAME = "Multibox";
export const BOXCOMPUTE_FILE_LIMIT = 8 * 1024 * 1024;

const REQUEST_TIMEOUT_MS = 90_000;

const ErrorBody = Schema.Struct({ code: Schema.optional(Schema.String), error: Schema.optional(Schema.String) });
const decodeErrorBody = Schema.decodeUnknownOption(Schema.fromJsonString(ErrorBody));

export const BoxComputeSandbox = Schema.Struct({
  id: Schema.String,
  name: LenientOptional(Schema.String),
  state: LenientOptional(Schema.String),
  statusMessage: LenientOptional(Schema.String),
  metadata: LenientOptional(Schema.Record(Schema.String, Schema.String)),
  createdAt: LenientOptional(Schema.Number),
});
export type BoxComputeSandbox = typeof BoxComputeSandbox.Type;
export const decodeSandbox = Schema.decodeUnknownSync(Schema.Struct({ sandbox: BoxComputeSandbox }));
export const decodeSandboxList = Schema.decodeUnknownSync(Schema.Struct({ sandboxes: Schema.Array(BoxComputeSandbox) }));

const decodeMe = Schema.decodeUnknownSync(Schema.Struct({
  apiKey: Schema.Struct({ workspaceId: LenientOptional(Schema.NullOr(Schema.String)) }),
}));
const Workspace = Schema.Struct({ id: Schema.String, name: Schema.String });
const decodeWorkspaces = Schema.decodeUnknownSync(Schema.Struct({ workspaces: Schema.Array(Workspace) }));
const decodeWorkspace = Schema.decodeUnknownSync(Schema.Struct({ workspace: Workspace }));

export const OPERATION_DONE = new Set(["completed", "failed", "timedOut", "cancelled"]);
export const Operation = Schema.Struct({
  operationId: Schema.String,
  state: Schema.String,
  exitCode: LenientOptional(Schema.NullOr(Schema.Number)),
});
export type Operation = typeof Operation.Type;
export const decodeOperation = Schema.decodeUnknownSync(Schema.Struct({ operation: Operation }));
export const decodeOutputPage = Schema.decodeUnknownSync(Schema.Struct({
  dataBase64: Schema.String,
  nextOffset: Schema.Number,
  earliestOffset: Schema.Number,
}));

export type BoxComputeMethod = "GET" | "POST" | "PUT" | "DELETE";

export interface BoxComputeRequest {
  readonly body?: unknown;
  readonly query?: Record<string, string | readonly string[]>;
  readonly sandboxId?: string;
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
}

export interface BoxComputeClient {
  readonly json: (method: BoxComputeMethod, path: string, request?: BoxComputeRequest) => Promise<unknown>;
  readonly workspaceId: () => Promise<string>;
  readonly readFile: (sandboxId: string, path: string, maxBytes: number) => Promise<{ bytes: Uint8Array; complete: boolean }>;
  readonly writeFile: (sandboxId: string, path: string, data: Uint8Array) => Promise<void>;
}

export interface BoxComputeClientOptions {
  readonly apiKey: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly baseUrl?: string;
}

const BY_CODE: Record<string, ErrorCode> = {
  AUTHENTICATION_REQUIRED: "auth",
  INVALID_API_KEY: "auth",
  INSUFFICIENT_SCOPE: "auth",
  ACCOUNT_SUSPENDED: "auth",
  BILLING_ACCOUNT_FROZEN: "quota",
  INSUFFICIENT_CREDIT: "quota",
  RATE_LIMITED: "quota",
  WORKSPACE_QUOTA_EXCEEDED: "quota",
  FEATURE_ACCESS_DENIED: "unsupported",
  NOT_FOUND: "not_found",
  FILE_NOT_FOUND: "file_not_found",
  EXECUTION_TIMEOUT: "timeout",
  SANDBOX_STOPPED: "unavailable",
  SANDBOX_UNAVAILABLE: "unavailable",
  SERVICE_UNAVAILABLE: "unavailable",
};

function errorCode(status: number, code: string | undefined): ErrorCode {
  const known = code ? BY_CODE[code] : undefined;
  if (known) return known;
  if (status === 401 || status === 403) return "auth";
  if (status === 402 || status === 429) return "quota";
  if (status === 404) return "not_found";
  if (status === 400 || status === 409 || status === 413 || status === 422) return "invalid_argument";
  if (status >= 500) return "unavailable";
  return "provider";
}

export function boxComputeFailure(message: string, code: ErrorCode, sandboxId?: string, extra: { cause?: unknown; retryAfterMs?: number } = {}) {
  return new SdkError(message, {
    code,
    provider: "boxcompute",
    sandboxId,
    retryable: code === "unavailable" || code === "quota",
    ...extra,
  });
}

async function failed(response: Response, sandboxId: string | undefined) {
  const detail = decodeErrorBody(await response.text());
  const body = detail._tag === "Some" ? detail.value : {};
  const retryAfter = Number(response.headers.get("retry-after"));
  return boxComputeFailure(
    `BoxCompute: ${body.error ?? `HTTP ${response.status}`} (HTTP ${response.status}${body.code ? `, ${body.code}` : ""})`,
    errorCode(response.status, body.code),
    sandboxId,
    { cause: body.code, ...(Number.isFinite(retryAfter) && retryAfter > 0 && { retryAfterMs: retryAfter * 1000 }) },
  );
}

export function makeBoxComputeClient(options: BoxComputeClientOptions): BoxComputeClient {
  const fetch = options.fetch ?? globalThis.fetch;
  const baseUrl = options.baseUrl ?? BOXCOMPUTE_API;
  const headers = (extra: Record<string, string> = {}) => ({
    authorization: `Bearer ${options.apiKey}`,
    "user-agent": "Multibox",
    ...extra,
  });

  const url = (path: string, query: Record<string, string | readonly string[]> = {}) => {
    const target = new URL(`${baseUrl}${path}`);
    for (const [name, value] of Object.entries(query)) {
      for (const item of typeof value === "string" ? [value] : value) target.searchParams.append(name, item);
    }
    return target.toString();
  };

  const send = async (target: string, init: RequestInit, sandboxId: string | undefined, signal?: AbortSignal) => {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(target, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (cause) {
      if (signal?.aborted) throw boxComputeFailure("BoxCompute request was aborted.", "aborted", sandboxId, { cause });
      throw boxComputeFailure("Could not reach BoxCompute.", "unavailable", sandboxId, { cause });
    }
    if (!response.ok) throw await failed(response, sandboxId);
    return response;
  };

  const json = async (method: BoxComputeMethod, path: string, request: BoxComputeRequest = {}) => {
    const extra: Record<string, string> = {};
    if (request.body !== undefined) extra["content-type"] = "application/json";
    if (request.idempotencyKey) extra["idempotency-key"] = request.idempotencyKey;
    const response = await send(url(path, request.query), {
      method,
      headers: headers(extra),
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    }, request.sandboxId, request.signal);
    const text = await response.text();
    return text ? JSON.parse(text) : {};
  };

  let workspace: Promise<string> | undefined;
  const findWorkspace = async () => {
    const scoped = decodeMe(await json("GET", "/me")).apiKey.workspaceId;
    if (scoped) return scoped;
    const { workspaces } = decodeWorkspaces(await json("GET", "/workspaces"));
    const named = workspaces.find((candidate) => candidate.name === BOXCOMPUTE_WORKSPACE_NAME);
    if (named) return named.id;
    const created = await json("POST", "/workspaces", {
      body: { name: BOXCOMPUTE_WORKSPACE_NAME },
      idempotencyKey: `multibox-workspace-${crypto.randomUUID()}`,
    });
    return decodeWorkspace(created).workspace.id;
  };

  const filePath = (sandboxId: string) => `/sandboxes/${encodeURIComponent(sandboxId)}/files/content`;

  return {
    json,
    workspaceId: () => {
      workspace ??= findWorkspace().catch((error: unknown) => {
        workspace = undefined;
        throw error;
      });
      return workspace;
    },
    readFile: async (sandboxId, path, maxBytes) => {
      const parts: Uint8Array[] = [];
      let total = 0;
      let offset = 0;
      for (;;) {
        const want = Math.min(BOXCOMPUTE_FILE_LIMIT, maxBytes + 1 - total);
        const response = await send(url(filePath(sandboxId), { path, offset: String(offset), maxBytes: String(want) }), { headers: headers() }, sandboxId);
        const bytes = new Uint8Array(await response.arrayBuffer());
        parts.push(bytes);
        total += bytes.length;
        const eof = response.headers.get("x-boxcompute-eof") === "true";
        const next = Number(response.headers.get("x-boxcompute-next-offset") ?? offset + bytes.length);
        if (total > maxBytes) return { bytes: concat(parts, maxBytes), complete: false };
        if (eof || bytes.length === 0) return { bytes: concat(parts, total), complete: true };
        offset = next;
      }
    },
    writeFile: async (sandboxId, path, data) => {
      if (data.length > BOXCOMPUTE_FILE_LIMIT) {
        throw boxComputeFailure("BoxCompute takes files up to 8 MiB.", "unsupported", sandboxId);
      }
      await send(url(filePath(sandboxId), { path }), {
        method: "PUT",
        headers: headers({ "content-type": "application/octet-stream" }),
        body: new Uint8Array(data),
      }, sandboxId);
    },
  };
}

function concat(parts: readonly Uint8Array[], length: number) {
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    const take = Math.min(part.length, length - at);
    out.set(part.subarray(0, take), at);
    at += take;
    if (at >= length) break;
  }
  return out;
}
