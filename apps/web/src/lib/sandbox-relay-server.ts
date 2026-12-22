import { decodeOutput, type ExecEvent, loadSandboxEnv, makeSailClient, SAIL_SANDBOX_API, SANDBOX_HOME, type SailClient, shellQuote } from "@kael/agent/sandbox";
import { api } from "@kael/backend/convex/_generated/api";
import { DESKTOP_VNC_PORT } from "@kael/backend/convex/lib/sandboxRelayTicket";
import { MULTIBOX_SERVER_SUBJECT } from "@kael/backend/convex/lib/serverIdentity";
import type { PortRelayTarget, SailRelayTarget } from "@kael/backend/convex/sandboxRelay";
import { fetchAction } from "convex/nextjs";
import { Effect, Option, Redacted } from "effect";

import { signServerToken } from "#/lib/server-token";
import { optionalEnv } from "#/lib/workos-client";

export interface RelayEvent {
  readonly data?: unknown;
  readonly code?: number;
  readonly reason?: string;
}

export interface RelaySocket {
  readonly readyState: number;
  binaryType: string;
  send(data: Uint8Array<ArrayBuffer>): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "message" | "close" | "error", listener: (event: RelayEvent) => void): void;
}

const OPEN = 1;
const OUTPUT = "0".charCodeAt(0);
const INPUT = "0".charCodeAt(0);
const RESIZE = "1".charCodeAt(0);
const HANDSHAKE = "{".charCodeAt(0);
const DEFAULT_SIZE = { cols: 80, rows: 24 };
const STDIN_RETRY_MS = 50;
const REASON_BYTES = 120;
const PORT_ATTEMPTS = 10;
const PORT_RETRY_MS = 500;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

const trace = (stage: string, detail: Record<string, unknown> = {}) => console.log(JSON.stringify({ relay: stage, ...detail }));

const reasonText = (reason: string) => {
  let text = reason;
  while (encoder.encode(text).length > REASON_BYTES) text = text.slice(0, -1);
  return text;
};

export function closeSocket(socket: RelaySocket, code: number, reason = "") {
  if (socket.readyState > OPEN) return;
  try {
    socket.close(code === 1000 ? 1000 : 4000, reasonText(reason));
  } catch {
    return;
  }
}

const receiveBytes = (...sockets: ReadonlyArray<RelaySocket>) => {
  for (const socket of sockets) socket.binaryType = "arraybuffer";
};

const bytesOf = (data: unknown) => {
  if (typeof data === "string") return encoder.encode(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return undefined;
};

const concat = (chunks: ReadonlyArray<Uint8Array>) => {
  const joined = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.length;
  }
  return joined;
};

const terminalSize = (json: string) => {
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const cols = "columns" in parsed ? parsed.columns : undefined;
    const rows = "rows" in parsed ? parsed.rows : undefined;
    return typeof cols === "number" && typeof rows === "number" && cols > 0 && rows > 0
      ? { cols: Math.floor(cols), rows: Math.floor(rows) }
      : undefined;
  } catch {
    return undefined;
  }
};

export const terminalShell = (workDir: string) =>
  `cd -- ${shellQuote(workDir)} 2>/dev/null || cd ~; ${loadSandboxEnv}; exec bash -l`;

export function relayTerminal(socket: RelaySocket, target: Pick<SailRelayTarget, "sailboxId" | "workDir">, client: SailClient) {
  const { sailboxId } = target;
  const abort = new AbortController();
  const pending: Uint8Array[] = [];
  let execId: string | undefined;
  let size: { cols: number; rows: number } | undefined;
  let offset = 0;
  let writing = false;
  let finished = false;

  const finish = (code: number, reason = "") => {
    if (finished) return;
    finished = true;
    closeSocket(socket, code, reason);
    if (execId) void client.cancel(sailboxId, execId).catch(() => undefined).finally(() => abort.abort());
    else abort.abort();
  };

  const flush = async () => {
    if (writing || !execId) return;
    writing = true;
    try {
      while (pending.length > 0 && !finished) {
        const chunk = concat(pending.splice(0));
        let written = 0;
        while (written < chunk.length && !finished) {
          const accepted = await client.writeStdin(sailboxId, execId, offset, chunk.subarray(written));
          const advanced = Math.max(0, accepted - offset);
          offset += advanced;
          written += advanced;
          if (advanced === 0) await new Promise((resolve) => setTimeout(resolve, STDIN_RETRY_MS));
        }
      }
    } catch (cause) {
      finish(4000, `Could not send input to the terminal: ${errorText(cause)}`);
    } finally {
      writing = false;
    }
  };

  receiveBytes(socket);
  let events = 0;
  const onEvent = (event: ExecEvent) => {
    if (events++ < 3) trace("terminal.event", { type: event.type });
    if (finished) return;
    if (event.type === "started") {
      execId = event.exec_request_id;
      void flush();
    } else if (event.type === "stdout" || event.type === "stderr" || event.type === "snapshot") {
      if (socket.readyState === OPEN) socket.send(concat([Uint8Array.of(OUTPUT), decodeOutput(event.data)]));
    } else if (event.type === "error") {
      finish(4000, event.message ?? "The terminal stopped.");
    }
  };

  const start = (initial: { cols: number; rows: number }) => {
    size = initial;
    trace("terminal.exec", initial);
    client.exec(sailboxId, {
      command: terminalShell(target.workDir),
      env: { HOME: SANDBOX_HOME, TERM: "xterm-256color" },
      pty: initial,
      signal: abort.signal,
    }, onEvent).then(
      () => {
        trace("terminal.exit", { events });
        finish(1000);
      },
      (cause: unknown) => {
        trace("terminal.failed", { events, aborted: abort.signal.aborted, error: errorText(cause) });
        finish(4000, abort.signal.aborted ? "" : `The terminal stopped: ${errorText(cause)}`);
      },
    );
  };

  socket.addEventListener("message", ({ data }) => {
    const bytes = bytesOf(data);
    if (!bytes || bytes.length === 0 || finished) return;
    if (!size) {
      start(bytes[0] === HANDSHAKE ? terminalSize(decoder.decode(bytes)) ?? DEFAULT_SIZE : DEFAULT_SIZE);
      if (bytes[0] === HANDSHAKE) return;
    }
    if (bytes[0] === INPUT) {
      pending.push(bytes.slice(1));
      void flush();
    } else if (bytes[0] === RESIZE) {
      const next = terminalSize(decoder.decode(bytes.subarray(1)));
      if (next && execId) void client.resize(sailboxId, execId, next.cols, next.rows).catch(() => undefined);
    }
  });
  socket.addEventListener("close", () => finish(1000));
  socket.addEventListener("error", () => finish(1000));
}

export function pipeSockets(browser: RelaySocket, tunnel: RelaySocket, { text = false, lost = "Lost the connection to the desktop." } = {}) {
  const payload = (data: unknown) => typeof data === "string" && !text ? undefined : bytesOf(data);
  receiveBytes(browser, tunnel);
  browser.addEventListener("message", ({ data }) => {
    const bytes = payload(data);
    if (bytes && tunnel.readyState === OPEN) tunnel.send(bytes.slice());
  });
  tunnel.addEventListener("message", ({ data }) => {
    const bytes = payload(data);
    if (bytes && browser.readyState === OPEN) browser.send(bytes.slice());
  });
  const closeBoth = (code = 1000, reason = "") => {
    closeSocket(browser, code, reason);
    closeSocket(tunnel, code, reason);
  };
  browser.addEventListener("close", () => closeBoth());
  browser.addEventListener("error", () => closeBoth());
  tunnel.addEventListener("close", ({ code, reason }) => closeBoth(code, reason));
  tunnel.addEventListener("error", () => closeBoth(4000, lost));
}

const redeem = (ticket: string) => Effect.runPromise(Effect.gen(function* () {
  const url = yield* optionalEnv("VITE_CONVEX_URL");
  if (Option.isNone(url)) return yield* Effect.fail(new Error("Missing VITE_CONVEX_URL in your web environment"));
  const token = Redacted.value(yield* signServerToken(MULTIBOX_SERVER_SUBJECT));
  return yield* Effect.tryPromise(() => fetchAction(api.sandboxRelay.redeem, { ticket }, { url: url.value, token }));
}));

const failureMessage = (cause: unknown) => {
  const data = typeof cause === "object" && cause !== null && "data" in cause ? cause.data : undefined;
  if (typeof data === "object" && data !== null && "message" in data && typeof data.message === "string") return data.message;
  return "This sandbox link expired. Reconnect to open it again.";
};

async function openTunnel(target: SailRelayTarget, port: number) {
  const response = await fetch(`${SAIL_SANDBOX_API}/sailboxes/${encodeURIComponent(target.sailboxId)}/tunnel?port=${port}`, {
    headers: { upgrade: "websocket", authorization: `Bearer ${target.apiKey}`, "user-agent": "Kael" },
  });
  const socket = response.webSocket;
  if (!socket) throw new Error(`Sail could not open the desktop (HTTP ${response.status}).`);
  socket.accept();
  return socket;
}

export function terminalPortUrl(url: string, workDir: string) {
  const terminal = new URL(url);
  terminal.pathname = "/ws";
  terminal.searchParams.set("arg", workDir);
  return terminal.toString();
}

async function openTerminalPort({ url, headers, workDir }: PortRelayTarget) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(terminalPortUrl(url, workDir), {
      headers: { ...headers, upgrade: "websocket", "sec-websocket-protocol": "tty", "user-agent": "Kael" },
    });
    if (response.webSocket) {
      response.webSocket.accept();
      return response.webSocket;
    }
    await response.body?.cancel();
    if (attempt === PORT_ATTEMPTS) throw new Error(`Could not reach the terminal on this machine (HTTP ${response.status}).`);
    await new Promise((resolve) => setTimeout(resolve, PORT_RETRY_MS));
  }
}

export async function relaySandbox(request: Request): Promise<Response> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Expected a WebSocket upgrade.", { status: 426 });
  }
  const ticket = new URL(request.url).searchParams.get("ticket") ?? "";
  const requested = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((protocol) => protocol.trim()).filter(Boolean);
  const pair = new WebSocketPair();
  const browser = pair[1];
  browser.accept();
  const headers = new Headers();
  if (requested[0]) headers.set("sec-websocket-protocol", requested[0]);
  const upgraded = new Response(null, { status: 101, webSocket: pair[0], headers });

  const target = await redeem(ticket).then((value) => value, (cause: unknown) => {
    trace("redeem.failed", { error: failureMessage(cause) });
    closeSocket(browser, 4000, failureMessage(cause));
    return undefined;
  });
  if (!target) return upgraded;
  trace("redeemed", { type: target.type });
  if (target.type === "sail" && target.kind === "terminal") {
    relayTerminal(browser, target, makeSailClient({ apiKey: target.apiKey }));
    return upgraded;
  }
  try {
    if (target.type === "port") pipeSockets(browser, await openTerminalPort(target), { text: true, lost: "Lost the connection to the terminal." });
    else pipeSockets(browser, await openTunnel(target, DESKTOP_VNC_PORT));
  } catch (cause) {
    trace("tunnel.failed", { error: errorText(cause) });
    closeSocket(browser, 4000, errorText(cause));
  }
  return upgraded;
}
