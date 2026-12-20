import { nativeSandboxId, prefixSandboxId } from "@multibox/shared/sandbox-backends";
import { SandboxError as SdkError } from "@opencoredev/sandbox-sdk";
import type { ExecInput, ExecResult, Labels, Provider, SandboxInfo } from "@opencoredev/sandbox-sdk/provider";

import {
  boxComputeFailure,
  decodeOperation,
  decodeOutputPage,
  decodeSandbox,
  decodeSandboxList,
  OPERATION_DONE,
  type BoxComputeClient,
  type BoxComputeSandbox,
  type Operation,
} from "./boxcompute-api";
import { SANDBOX_HOME } from "./repo-path";
import { shellQuote } from "./shell";
import { shellFiles, type ShellResult } from "./shell-files";

export const WORKSPACE = "/workspace";
export const HOME_ON_DISK = `${WORKSPACE}/home`;
const STAGING = `${WORKSPACE}/.multibox`;
const KEY_LABEL = "multibox-key";
const NAME = "multibox";
const MAX_OPERATION_SECONDS = 900;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const OUTPUT_PAGE = 256 * 1024;
const ARGV_LIMIT = 8_000;
const WAIT_SECONDS = 2;
const CANCEL_GRACE_MS = 30_000;
const READY_TIMEOUT_MS = 5 * 60_000;
const READY_POLL_MS = 2_000;
const RUNNING = new Set(["running"]);
const AWAKE = new Set(["running", "pending"]);

export const isBoxComputeRunning = (state: string | undefined) => RUNNING.has(state ?? "");
export const isBoxComputeAwake = (state: string | undefined) => AWAKE.has(state ?? "");

const native = (id: string) => nativeSandboxId("boxcompute", id);
const sandboxPath = (id: string) => `/sandboxes/${encodeURIComponent(native(id))}`;

export function workspacePath(path: string): string | undefined {
  const segments = path.split("/");
  if (!path.startsWith("/") || segments.some((segment) => segment === "." || segment === "..")) return undefined;
  const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
  if (trimmed === SANDBOX_HOME || trimmed.startsWith(`${SANDBOX_HOME}/`)) return `${HOME_ON_DISK}${trimmed.slice(SANDBOX_HOME.length)}`;
  if (trimmed === WORKSPACE || trimmed.startsWith(`${WORKSPACE}/`)) return trimmed;
  return undefined;
}

export function boxComputeInfo(box: BoxComputeSandbox): SandboxInfo {
  const { [KEY_LABEL]: key, ...labels } = box.metadata ?? {};
  return {
    id: prefixSandboxId("boxcompute", box.id),
    ...(key && { key }),
    labels,
    state: isBoxComputeAwake(box.state) ? "running" : "stopped",
    createdAt: box.createdAt ?? 0,
  };
}

export async function lookupBoxComputeSandbox(client: BoxComputeClient, id: string): Promise<BoxComputeSandbox> {
  const { sandbox } = decodeSandbox(await client.json("GET", sandboxPath(id), { sandboxId: id }));
  if (sandbox.state === "expired") throw boxComputeFailure("This BoxCompute sandbox has expired.", "not_found", id);
  return sandbox;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitUntilRunning(client: BoxComputeClient, id: string, from?: BoxComputeSandbox) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let box = from ?? await lookupBoxComputeSandbox(client, id);
  while (!isBoxComputeRunning(box.state)) {
    if (box.state === "cold") throw boxComputeFailure("The BoxCompute sandbox stopped while it was starting.", "unavailable", id);
    if (Date.now() > deadline) throw boxComputeFailure("BoxCompute did not start the sandbox within 5 minutes.", "timeout", id);
    await sleep(READY_POLL_MS);
    box = await lookupBoxComputeSandbox(client, id);
  }
  return box;
}

const decodeBase64 = (data: string) => Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

function script(input: Pick<ExecInput, "command" | "cwd" | "env">) {
  const exports = Object.entries({ HOME: SANDBOX_HOME, ...input.env })
    .map(([name, value]) => `export ${name}=${shellQuote(value)}`)
    .join("\n");
  return `${exports}\ncd ${shellQuote(input.cwd || SANDBOX_HOME)} || exit 1\n${input.command}`;
}

const timeoutSeconds = (timeoutMs: number) =>
  Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(MAX_OPERATION_SECONDS, Math.max(1, Math.ceil(timeoutMs / 1000))) : MAX_OPERATION_SECONDS;

const SETUP = [
  `mkdir -p ${HOME_ON_DISK} ${STAGING} /home`,
  `if [ ! -L ${SANDBOX_HOME} ]; then rm -rf ${SANDBOX_HOME}; ln -s ${HOME_ON_DISK} ${SANDBOX_HOME}; fi`,
  "command -v git >/dev/null 2>&1 || { export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq git ca-certificates >/dev/null; }",
].join("\n");

export type BoxComputeProvider = Provider & { readonly client: BoxComputeClient };

export function boxComputeProvider(client: BoxComputeClient): BoxComputeProvider {
  const operations = (id: string) => `${sandboxPath(id)}/operations`;

  const start = async (id: string, argv: string[], seconds: number, signal?: AbortSignal) => decodeOperation(await client.json("POST", operations(id), {
    body: { argv, cwd: WORKSPACE, timeoutSeconds: seconds, maxOutputBytes: MAX_OUTPUT_BYTES },
    idempotencyKey: `multibox-${crypto.randomUUID()}`,
    sandboxId: id,
    signal,
  })).operation;

  const stage = async (id: string, data: Uint8Array) => {
    const path = `${STAGING}/${crypto.randomUUID()}`;
    try {
      await client.writeFile(native(id), path, data);
    } catch (error) {
      if (!(error instanceof SdkError && (error.code === "file_not_found" || error.code === "not_found"))) throw error;
      await client.json("POST", `${sandboxPath(id)}/files/directory`, { query: { path: STAGING }, body: { recursive: true }, sandboxId: id });
      await client.writeFile(native(id), path, data);
    }
    return path;
  };

  const run = async (id: string, input: ExecInput): Promise<ExecResult> => {
    if (input.signal?.aborted) return { exitCode: null, timedOut: true };
    const staged: string[] = [];
    let body = script(input);
    if (input.stdin !== undefined) {
      const stdin = await stage(id, new TextEncoder().encode(input.stdin));
      staged.push(stdin);
      body = `{ ${body}\n} < ${shellQuote(stdin)}`;
    }
    let argv = ["bash", "-c", body];
    if (body.length > ARGV_LIMIT) {
      const file = await stage(id, new TextEncoder().encode(body));
      staged.push(file);
      argv = ["bash", file];
    }
    if (staged.length > 0) {
      argv = ["bash", "-c", `bash "$@"; multibox_status=$?; rm -f ${staged.map(shellQuote).join(" ")}; exit $multibox_status`, "multibox", ...argv.slice(1)];
    }

    let operation = await start(id, argv, timeoutSeconds(input.timeoutMs), input.signal);
    const opPath = `${operations(id)}/${encodeURIComponent(operation.operationId)}`;
    const streams = { stdout: { offset: 0, decoder: new TextDecoder() }, stderr: { offset: 0, decoder: new TextDecoder() } };

    const drain = async () => {
      for (const name of ["stdout", "stderr"] as const) {
        const stream = streams[name];
        for (;;) {
          const page = decodeOutputPage(await client.json("GET", `${opPath}/output`, {
            query: { stream: name, offset: String(stream.offset), limit: String(OUTPUT_PAGE) },
            sandboxId: id,
          }));
          const bytes = decodeBase64(page.dataBase64);
          if (bytes.length > 0) {
            const text = stream.decoder.decode(bytes, { stream: true });
            if (text) input.onChunk({ stream: name, text });
          }
          stream.offset = Math.max(stream.offset, page.earliestOffset, page.nextOffset);
          if (bytes.length < OUTPUT_PAGE) break;
        }
      }
    };

    let cancelledAt: number | undefined;
    const cancel = async () => {
      cancelledAt ??= Date.now();
      await client.json("POST", `${opPath}/cancel`, { body: {}, sandboxId: id }).catch(() => undefined);
    };

    for (;;) {
      await drain();
      if (OPERATION_DONE.has(operation.state)) break;
      if (cancelledAt !== undefined && Date.now() - cancelledAt > CANCEL_GRACE_MS) return { exitCode: null, timedOut: true };
      if (input.signal?.aborted && cancelledAt === undefined) await cancel();
      operation = decodeOperation(await client.json("POST", `${opPath}/wait`, { body: { timeoutSeconds: WAIT_SECONDS }, sandboxId: id })).operation;
    }
    await drain();
    for (const name of ["stdout", "stderr"] as const) {
      const text = streams[name].decoder.decode();
      if (text) input.onChunk({ stream: name, text });
    }
    return outcome(id, operation, cancelledAt !== undefined);
  };

  const shell = async (id: string, command: string): Promise<ShellResult> => {
    let stdout = "";
    let stderr = "";
    const result = await run(id, {
      command,
      cwd: "/",
      env: {},
      timeoutMs: 60_000,
      onChunk: (chunk) => {
        if (chunk.stream === "stdout") stdout += chunk.text;
        else stderr += chunk.text;
      },
    });
    return { code: result.exitCode, stdout, stderr };
  };

  const files = shellFiles("boxcompute", shell);

  const mustSucceed = async (id: string, command: string, failure: string) => {
    const result = await shell(id, command);
    if (result.code !== 0) throw boxComputeFailure(`${failure}: ${result.stderr.trim() || `exit ${result.code}`}`, "provider", id);
  };

  const list = async (query: Record<string, string>) => {
    const metadata = Object.entries(query).map(([key, value]) => `${key}=${value}`);
    const { sandboxes } = decodeSandboxList(await client.json("GET", "/sandboxes", { query: { metadata } }));
    return sandboxes.filter((box) => box.state !== "expired").map(boxComputeInfo);
  };

  const create = async (labels: Labels, key: string | undefined, size: "large" | "small") => {
    const request = {
      body: {
        workspaceId: await client.workspaceId(),
        name: NAME,
        size,
        autoResume: true,
        metadata: { ...labels, ...(key && { [KEY_LABEL]: key }) },
      },
      idempotencyKey: `multibox-${crypto.randomUUID()}`,
    };
    const { sandbox } = decodeSandbox(await client.json("POST", "/sandboxes", request));
    return { sandbox, refusal: () => client.json("POST", "/sandboxes", request) };
  };

  const destroy = async (id: string) => {
    try {
      await client.json("DELETE", sandboxPath(id), { sandboxId: id });
    } catch (error) {
      if (error instanceof SdkError && error.code === "not_found") return;
      throw error;
    }
  };

  return {
    name: "boxcompute",
    keyMode: "best-effort",
    capabilities: new Set(),
    client,
    create: async (input) => {
      if (input.from) throw boxComputeFailure("BoxCompute sandboxes can't start from a snapshot.", "unsupported");
      const { sandbox: requested, refusal } = await create(input.labels, input.key, "large").catch((error: unknown) => {
        if (error instanceof SdkError && error.code === "unsupported") return create(input.labels, input.key, "small");
        throw error;
      });
      const id = prefixSandboxId("boxcompute", requested.id);
      try {
        const box = await waitUntilRunning(client, id, requested).catch(async (error: unknown) => {
          if (error instanceof SdkError && error.code === "not_found") await refusal();
          throw error;
        });
        await mustSucceed(id, SETUP, "BoxCompute could not prepare the sandbox");
        return boxComputeInfo(box);
      } catch (error) {
        await destroy(id).catch(() => undefined);
        throw error;
      }
    },
    find: async (key) => (await list({ [KEY_LABEL]: key }))[0],
    connect: async (id) => boxComputeInfo(await lookupBoxComputeSandbox(client, id)),
    list,
    destroy,
    exec: run,
    files: {
      writeCreatesParents: true,
      writeSupportsMode: true,
      read: async (id, path) => {
        const mapped = workspacePath(path);
        if (mapped) return (await client.readFile(native(id), mapped, Number.MAX_SAFE_INTEGER - 1)).bytes;
        await files.stat(id, path);
        const copy = `${STAGING}/${crypto.randomUUID()}`;
        await mustSucceed(id, `mkdir -p ${STAGING} && cp -- ${shellQuote(path)} ${copy}`, `BoxCompute could not read ${path}`);
        try {
          return (await client.readFile(native(id), copy, Number.MAX_SAFE_INTEGER - 1)).bytes;
        } finally {
          await shell(id, `rm -f ${copy}`).catch(() => undefined);
        }
      },
      write: async (id, path, data, options) => {
        const staged = await stage(id, data);
        const parent = path.slice(0, path.lastIndexOf("/")) || "/";
        const mode = options?.mode === undefined ? "" : ` && chmod ${(options.mode & 0o7777).toString(8)} ${shellQuote(path)}`;
        await mustSucceed(id, `mkdir -p ${shellQuote(parent)} && mv -f ${shellQuote(staged)} ${shellQuote(path)}${mode}`, `BoxCompute could not write ${path}`);
      },
      list: files.list,
      stat: files.stat,
      remove: files.remove,
      mkdir: files.mkdir,
    },
    previewUrl: async (id) => {
      throw boxComputeFailure("Port previews are not available on BoxCompute sandboxes in Multibox yet.", "unsupported", id);
    },
    native: (id) => ({ sandboxId: native(id) }),
  };
}

function outcome(id: string, operation: Operation, cancelled: boolean): ExecResult {
  if (operation.state === "timedOut" || operation.state === "cancelled" || cancelled) return { exitCode: null, timedOut: true };
  if (typeof operation.exitCode === "number") return { exitCode: operation.exitCode, timedOut: false };
  throw boxComputeFailure(`BoxCompute ended the command without an exit code (${operation.state}).`, "outcome_unknown", id);
}
