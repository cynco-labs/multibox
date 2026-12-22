import type { ExecEvent, SailClient } from "@kael/agent/sandbox";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));

import { pipeSockets, relayTerminal, type RelaySocket, terminalPortUrl, terminalShell } from "./sandbox-relay-server";

type Listener = (event: { data?: unknown; code?: number; reason?: string }) => void;

function fakeSocket() {
  const listeners = new Map<string, Listener[]>();
  const socket = {
    readyState: 1,
    binaryType: "blob",
    sent: [] as Uint8Array[],
    closed: undefined as { code?: number; reason?: string } | undefined,
    send(data: Uint8Array<ArrayBuffer>) {
      socket.sent.push(data);
    },
    close(code?: number, reason?: string) {
      socket.closed = { code, reason };
      socket.readyState = 3;
    },
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, [...listeners.get(type) ?? [], listener]);
    },
    emit(type: string, event: { data?: unknown; code?: number; reason?: string } = {}) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
  };
  return socket;
}

const relaySocket = (socket: ReturnType<typeof fakeSocket>): RelaySocket => socket;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const base64 = (value: string) => btoa(value);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeSail() {
  let emit: (event: ExecEvent) => void = () => undefined;
  let exit: () => void = () => undefined;
  const writes: Array<{ offset: number; data: string }> = [];
  const accepted = [1];
  const unused = () => Promise.reject(new Error("not used by the terminal relay"));
  const client = {
    json: unused,
    appId: unused,
    readFile: unused,
    readFileUpTo: unused,
    writeFile: unused,
    exec: vi.fn((_id: string, _request: unknown, onEvent: (event: ExecEvent) => void) => {
      emit = onEvent;
      return new Promise<void>((resolve) => {
        exit = resolve;
      });
    }),
    writeStdin: vi.fn(async (_id: string, _exec: string, offset: number, data: Uint8Array) => {
      writes.push({ offset, data: text(data) });
      return offset + Math.min(data.length, accepted.shift() ?? data.length);
    }),
    resize: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
  } satisfies SailClient;
  return { client, writes, emit: (event: ExecEvent) => emit(event), exit: () => exit() };
}

describe("relayTerminal", () => {
  it("runs a shell in a Sail PTY sized by the ttyd handshake and relays output, input and resizes", async () => {
    const socket = fakeSocket();
    const sail = fakeSail();
    relayTerminal(relaySocket(socket), { sailboxId: "sb_1", workDir: "/home/user/repo" }, sail.client);
    expect(socket.binaryType).toBe("arraybuffer");

    socket.emit("message", { data: new TextEncoder().encode(JSON.stringify({ AuthToken: "", columns: 120, rows: 40 })).buffer });
    expect(sail.client.exec).toHaveBeenCalledWith("sb_1", expect.objectContaining({
      command: terminalShell("/home/user/repo"),
      pty: { cols: 120, rows: 40 },
    }), expect.any(Function));

    socket.emit("message", { data: new TextEncoder().encode("0ls\r").buffer });
    sail.emit({ type: "started", exec_request_id: "exec_1" });
    sail.emit({ type: "stdout", data: base64("hi") });
    sail.emit({ type: "snapshot", data: base64("screen") });
    await vi.waitFor(() => expect(sail.writes.map((write) => write.offset)).toEqual([0, 1]));
    expect(sail.writes).toEqual([{ offset: 0, data: "ls\r" }, { offset: 1, data: "s\r" }]);
    expect(socket.sent.map(text)).toEqual(["0hi", "0screen"]);

    socket.emit("message", { data: new TextEncoder().encode(`1${JSON.stringify({ columns: 100, rows: 30 })}`).buffer });
    expect(sail.client.resize).toHaveBeenCalledWith("sb_1", "exec_1", 100, 30);

    sail.exit();
    await flush();
    expect(socket.closed).toEqual({ code: 1000, reason: "" });
  });

  it("cancels the shell when the browser leaves", async () => {
    const socket = fakeSocket();
    const sail = fakeSail();
    relayTerminal(relaySocket(socket), { sailboxId: "sb_1", workDir: "/" }, sail.client);
    socket.emit("message", { data: "0x" });
    sail.emit({ type: "started", exec_request_id: "exec_2" });
    socket.emit("close", { code: 1000 });
    await flush();
    expect(sail.client.cancel).toHaveBeenCalledWith("sb_1", "exec_2");
  });

  it("closes with Sail's message when the command fails", async () => {
    const socket = fakeSocket();
    const sail = fakeSail();
    relayTerminal(relaySocket(socket), { sailboxId: "sb_1", workDir: "/" }, sail.client);
    socket.emit("message", { data: "{}" });
    sail.emit({ type: "error", message: "Sailbox is paused" });
    expect(socket.closed).toEqual({ code: 4000, reason: "Sailbox is paused" });
  });
});

describe("pipeSockets", () => {
  it("copies bytes both ways, drops Sail's control text and closes both ends together", () => {
    const browser = fakeSocket();
    const tunnel = fakeSocket();
    pipeSockets(relaySocket(browser), relaySocket(tunnel));
    expect([browser.binaryType, tunnel.binaryType]).toEqual(["arraybuffer", "arraybuffer"]);

    browser.emit("message", { data: Uint8Array.of(1, 2).buffer });
    tunnel.emit("message", { data: Uint8Array.of(3).buffer });
    tunnel.emit("message", { data: "{\"type\":\"eof\"}" });
    expect(tunnel.sent).toEqual([Uint8Array.of(1, 2)]);
    expect(browser.sent).toEqual([Uint8Array.of(3)]);

    tunnel.emit("close", { code: 1011, reason: "unavailable: port 5900: connection refused" });
    expect(browser.closed).toEqual({ code: 4000, reason: "unavailable: port 5900: connection refused" });
  });

  it("passes ttyd's text frames through for a terminal port", () => {
    const browser = fakeSocket();
    const tunnel = fakeSocket();
    pipeSockets(relaySocket(browser), relaySocket(tunnel), { text: true, lost: "Lost the connection to the terminal." });
    browser.emit("message", { data: "{\"columns\":80,\"rows\":24}" });
    expect(tunnel.sent.map(text)).toEqual(["{\"columns\":80,\"rows\":24}"]);
    tunnel.emit("error");
    expect(browser.closed).toEqual({ code: 4000, reason: "Lost the connection to the terminal." });
  });

  it("opens ttyd's socket in the thread's folder and keeps a signed link's query", () => {
    expect(terminalPortUrl("https://7681-abc.proxy.daytona.work/?token=t", "/home/user/app"))
      .toBe("https://7681-abc.proxy.daytona.work/ws?token=t&arg=%2Fhome%2Fuser%2Fapp");
  });
});
