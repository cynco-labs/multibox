import { SandboxError as SdkError } from "@opencoredev/sandbox-sdk";
import type { CreateInput, ExecInput, ExecResult, FileInfo, Labels, Provider, SandboxInfo } from "@opencoredev/sandbox-sdk/provider";
import { Schema } from "effect";

import { LenientOptional } from "../internal/schema";
import { SANDBOX_HOME } from "./repo-path";
import { decodeOutput, sailFailure, type ExecEvent, type SailClient } from "./sail-api";
import { shellQuote } from "./shell";

const SAIL_PREFIX = "sail:";
const DEFAULT_NAME = "multibox";
const NAME_LIMIT = 128;
const LIST_PAGE = 100;
const KEEP_FOREVER_SECONDS = 10 * 365 * 24 * 60 * 60;
const ENDED = "terminating,terminated,failed";
const AWAKE = new Set(["creating", "running", "resuming", "sleeping"]);
const PAUSED = new Set(["pausing", "paused"]);
const GONE = new Set(["terminating", "terminated", "failed"]);

const SIZES = {
  small: { vcpu: 2, memoryGib: 16 },
  medium: { vcpu: 4, memoryGib: 16 },
  large: { vcpu: 8, memoryGib: 32 },
} as const;
const DEFAULT_SIZE = { vcpu: 4, memoryGib: 16, diskGib: 64 };

export const isSailId = (id: string) => id.startsWith(SAIL_PREFIX);
export const sailId = (native: string) => isSailId(native) ? native : `${SAIL_PREFIX}${native}`;
export const nativeSailId = (id: string) => isSailId(id) ? id.slice(SAIL_PREFIX.length) : id;

export const Sailbox = Schema.Struct({
  sailbox_id: Schema.String,
  name: LenientOptional(Schema.String),
  status: LenientOptional(Schema.String),
  external_id: LenientOptional(Schema.NullOr(Schema.String)),
  created_at: LenientOptional(Schema.Union([Schema.String, Schema.Number])),
});
export type Sailbox = typeof Sailbox.Type;
const decodeSailbox = Schema.decodeUnknownSync(Sailbox);
const decodeSailboxList = Schema.decodeUnknownSync(Schema.Struct({
  data: Schema.Array(Sailbox),
  has_more: LenientOptional(Schema.Boolean),
}));
const decodeCheckpoint = Schema.decodeUnknownSync(Schema.Struct({ checkpoint_id: Schema.String }));

export function sailBoxName(name: string | undefined, labels: Labels): string {
  const params = new URLSearchParams({ n: name ?? DEFAULT_NAME });
  for (const [key, value] of Object.entries(labels)) params.set(`l.${key}`, value);
  const encoded = params.toString();
  if (encoded.length > NAME_LIMIT) throw sailFailure("Sandbox labels are too long for a Sail sandbox name.", "invalid_argument");
  return encoded;
}

export function sailBoxIdentity(name: string | undefined): { name: string | undefined; labels: Labels } {
  if (!name?.startsWith("n=")) return { name, labels: {} };
  const params = new URLSearchParams(name);
  const labels: Labels = {};
  for (const [key, value] of params) if (key.startsWith("l.")) labels[key.slice(2)] = value;
  return { name: params.get("n") ?? undefined, labels };
}

function createdAt(value: string | number | undefined) {
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sailboxInfo(box: Sailbox): SandboxInfo {
  const status = box.status ?? "";
  return {
    id: sailId(box.sailbox_id),
    ...(box.external_id && { key: box.external_id }),
    labels: sailBoxIdentity(box.name).labels,
    state: isAwake(status) ? "running" : PAUSED.has(status) ? "paused" : "stopped",
    createdAt: createdAt(box.created_at),
  };
}

export const isGone = (status: string | undefined) => GONE.has(status ?? "");

export const isAwake = (status: string | undefined) => AWAKE.has(status ?? "");

export async function lookupSailbox(client: SailClient, id: string): Promise<Sailbox> {
  const box = decodeSailbox(await client.json("GET", `/sailboxes/${encodeURIComponent(nativeSailId(id))}`, { sandboxId: id }));
  if (isGone(box.status)) throw sailFailure("This Sail sandbox has ended.", "not_found", id);
  return box;
}

function size(input: CreateInput["size"]) {
  if (input === undefined) return DEFAULT_SIZE;
  if (typeof input === "string") return { ...SIZES[input], diskGib: DEFAULT_SIZE.diskGib };
  return {
    vcpu: input.cpu,
    memoryGib: Math.max(16, Math.ceil(input.memoryMb / 1024)),
    diskGib: input.diskGb ?? DEFAULT_SIZE.diskGib,
  };
}

const FIND_ENTRY = `-printf '%y\\t%s\\t%T@\\t%p\\0'`;

function fileInfo(entry: string): FileInfo {
  const [kind = "", bytes = "0", modified = "0", ...rest] = entry.split("\t");
  return {
    path: rest.join("\t"),
    type: kind === "d" ? "directory" : kind === "l" ? "symlink" : "file",
    size: Number(bytes),
    modifiedAt: Math.round(Number(modified) * 1000),
  };
}

const encoder = new TextEncoder();

export type SailProvider = Provider & Required<Pick<Provider, "snapshot" | "deleteSnapshot">>;

export function sailProvider(client: SailClient): SailProvider {
  const run = async (id: string, input: ExecInput): Promise<ExecResult> => {
    const native = nativeSailId(id);
    if (input.signal?.aborted) return { exitCode: null, timedOut: true };
    let command = input.command;
    if (input.stdin !== undefined) {
      const stdinPath = `/tmp/.multibox-stdin-${crypto.randomUUID()}`;
      await client.writeFile(native, stdinPath, encoder.encode(input.stdin), 0o600);
      command = `{ ${command}\n} < ${shellQuote(stdinPath)}; multibox_status=$?; rm -f ${shellQuote(stdinPath)}; exit $multibox_status`;
    }
    const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
    let execId: string | undefined;
    let exit: Extract<ExecEvent, { type: "exit" }> | undefined;
    let failure: string | undefined;
    let cancelled: Promise<void> | undefined;
    const cancel = () => {
      if (execId && !cancelled) cancelled = client.cancel(native, execId).catch(() => undefined);
    };
    input.signal?.addEventListener("abort", cancel, { once: true });
    const onEvent = (event: ExecEvent) => {
      if (event.type === "started") {
        execId = event.exec_request_id;
        if (input.signal?.aborted) cancel();
      } else if (event.type === "stdout" || event.type === "stderr") {
        const text = decoders[event.type].decode(decodeOutput(event.data), { stream: true });
        if (text) input.onChunk({ stream: event.type, text });
      } else if (event.type === "exit") exit = event;
      else if (event.type === "error") failure = event.message ?? "Sail could not run the command.";
    };
    const timeoutSeconds = Number.isFinite(input.timeoutMs) && input.timeoutMs > 0 ? Math.max(1, Math.ceil(input.timeoutMs / 1000)) : undefined;
    try {
      await client.exec(native, { command, cwd: input.cwd, env: { HOME: SANDBOX_HOME, ...input.env }, timeoutSeconds }, onEvent);
    } finally {
      input.signal?.removeEventListener("abort", cancel);
    }
    await cancelled;
    for (const stream of ["stdout", "stderr"] as const) {
      const text = decoders[stream].decode();
      if (text) input.onChunk({ stream, text });
    }
    if (failure !== undefined) throw sailFailure(`Sail: ${failure}`, "provider", id);
    if (!exit) throw sailFailure("Sail ended the command without reporting how it exited.", "outcome_unknown", id);
    if (exit.status === "timed_out" || exit.timed_out || input.signal?.aborted) return { exitCode: null, timedOut: true };
    return { exitCode: exit.return_code ?? null, timedOut: false };
  };

  const shell = async (id: string, command: string) => {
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

  const fileCommand = async (id: string, path: string, command: string) => {
    const result = await shell(id, command);
    if (result.code === 0) return result.stdout;
    if (result.code === 2) throw sailFailure(`There is no file at ${path}.`, "file_not_found", id);
    if (result.code === 3) throw sailFailure(`${path} is not a directory.`, "invalid_argument", id);
    throw sailFailure(`Sail could not access ${path}: ${result.stderr.trim() || `exit ${result.code}`}`, "provider", id);
  };

  const exists = (path: string) => `{ [ -e ${shellQuote(path)} ] || [ -L ${shellQuote(path)} ] || exit 2; }`;

  const appBoxes = async (query: Record<string, string>) => {
    const app = await client.appId();
    const boxes: Sailbox[] = [];
    for (let offset = 0; ; offset += LIST_PAGE) {
      const page = decodeSailboxList(await client.json("GET", "/sailboxes", {
        query: { app, exclude_status: ENDED, limit: String(LIST_PAGE), offset: String(offset), ...query },
      }));
      boxes.push(...page.data);
      if (!page.has_more || page.data.length === 0) return boxes;
    }
  };

  const created = async (box: Sailbox) => {
    const id = sailId(box.sailbox_id);
    try {
      const setup = await shell(id, `mkdir -p ${shellQuote(SANDBOX_HOME)} /workspace`);
      if (setup.code !== 0) throw sailFailure(`Sail could not prepare the sandbox: ${setup.stderr.trim()}`, "provider", id);
    } catch (error) {
      await client.json("POST", `/sailboxes/${encodeURIComponent(box.sailbox_id)}/terminate`, { body: {}, sandboxId: id }).catch(() => undefined);
      throw error;
    }
    return sailboxInfo(box);
  };

  return {
    name: "sail",
    keyMode: "exact",
    capabilities: new Set(["size", "snapshot", "snapshot-delete"]),
    create: async (input) => {
      const name = sailBoxName(undefined, input.labels);
      const lifetime = input.timeoutMs ? { max_lifetime_seconds: Math.max(60, Math.ceil(input.timeoutMs / 1000)) } : {};
      const key = input.key ? { external_id: input.key } : {};
      if (input.from) {
        const box = decodeSailbox(await client.json("POST", "/sailboxes/from_checkpoint", {
          body: { checkpoint_id: nativeSailId(input.from), name, ...key, ...lifetime },
        }));
        return created(box);
      }
      const { vcpu, memoryGib, diskGib } = size(input.size);
      const box = decodeSailbox(await client.json("POST", "/sailboxes", {
        body: {
          name,
          app_id: await client.appId(),
          image: { base: "BASE_IMAGE_DEVBOX" },
          vcpu_count: vcpu,
          memory_limit_gib: memoryGib,
          state_disk_limit_gib: diskGib,
          ...(input.env && Object.keys(input.env).length > 0 && { env: input.env }),
          ...key,
          ...lifetime,
        },
      }));
      return created(box);
    },
    find: async (key) => {
      const [box] = await appBoxes({ external_id: key });
      return box && sailboxInfo(box);
    },
    connect: async (id) => sailboxInfo(await lookupSailbox(client, id)),
    list: async (labels) => {
      const boxes = await appBoxes({});
      return boxes.map(sailboxInfo).filter((info) => Object.entries(labels).every(([key, value]) => info.labels[key] === value));
    },
    destroy: async (id) => {
      try {
        await client.json("POST", `/sailboxes/${encodeURIComponent(nativeSailId(id))}/terminate`, { body: {}, sandboxId: id });
      } catch (error) {
        if (error instanceof SdkError && error.code === "not_found") return;
        throw error;
      }
    },
    exec: run,
    files: {
      writeCreatesParents: true,
      writeSupportsMode: true,
      read: (id, path) => client.readFile(nativeSailId(id), path),
      write: (id, path, data, options) => client.writeFile(nativeSailId(id), path, data, options?.mode),
      list: async (id, path) => {
        const quoted = shellQuote(path);
        const output = await fileCommand(id, path, `${exists(path)}; [ -d ${quoted} ] || exit 3; find ${quoted} -mindepth 1 -maxdepth 1 ${FIND_ENTRY}`);
        return output.split("\0").filter(Boolean).map(fileInfo);
      },
      stat: async (id, path) => {
        const output = await fileCommand(id, path, `${exists(path)}; find ${shellQuote(path)} -maxdepth 0 ${FIND_ENTRY}`);
        return fileInfo(output.split("\0")[0] ?? "");
      },
      remove: async (id, path, options) => {
        await fileCommand(id, path, `${exists(path)}; rm ${options.recursive ? "-rf" : "-f"} -- ${shellQuote(path)}`);
      },
      mkdir: async (id, path) => {
        await fileCommand(id, path, `mkdir -p -- ${shellQuote(path)}`);
      },
    },
    previewUrl: async (id) => {
      throw sailFailure("Port previews are not available on Sail sandboxes in Multibox yet.", "unsupported", id);
    },
    native: (id) => ({ sailboxId: nativeSailId(id) }),
    snapshot: async (id, options = {}) => {
      const ttl = options.expiresInMs ? Math.max(1, Math.ceil(options.expiresInMs / 1000)) : KEEP_FOREVER_SECONDS;
      const checkpoint = decodeCheckpoint(await client.json("POST", `/sailboxes/${encodeURIComponent(nativeSailId(id))}/checkpoint`, {
        body: { include_memory: false, ttl_seconds: ttl },
        sandboxId: id,
      }));
      return { id: sailId(checkpoint.checkpoint_id) };
    },
    deleteSnapshot: async (snapshotId) => {
      try {
        await client.json("DELETE", `/sailbox-checkpoints/${encodeURIComponent(nativeSailId(snapshotId))}`);
        return true;
      } catch (error) {
        if (error instanceof SdkError && error.code === "not_found") return false;
        throw error;
      }
    },
  };
}
