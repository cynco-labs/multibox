import "@tanstack/react-start/server-only";

import { promises as dns } from "node:dns";

import { MCPClientError } from "@ai-sdk/mcp";
import { Context, Layer, Predicate, Schema } from "effect";
import ipaddr from "ipaddr.js";

import { MCP_SETTINGS } from "#/lib/mcp-servers";

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const LOCAL_HOST = /(^|\.)(localhost|localdomain|local|internal|intranet|lan|home|corp|home\.arpa)$/;
const GLOBAL_IPV6: [ipaddr.IPv6, number] = [ipaddr.IPv6.parse("2000::"), 3];
const SPECIAL_IPV6: [ipaddr.IPv6, number] = [ipaddr.IPv6.parse("2001::"), 23];

export class McpError extends Schema.TaggedError<McpError>()("McpError", {
  reason: Schema.Literals(["blocked", "redirect", "too-large", "timeout", "sign-in", "http", "protocol", "unreachable"]),
  status: Schema.optionalKey(Schema.Number),
}) {
  override get message() {
    switch (this.reason) {
      case "blocked": return "its address is not a public https address";
      case "redirect": return "it redirects elsewhere; use the address it redirects to";
      case "too-large": return "it sent more data than Kael accepts";
      case "timeout": return "it did not answer in time";
      case "sign-in": return `it refused access; reconnect it in ${MCP_SETTINGS}`;
      case "http": return `it answered with HTTP ${this.status ?? "an error"}`;
      case "protocol": return "it did not answer like an MCP server";
      case "unreachable": return "Kael could not reach it";
    }
  }
}

export function mcpError(error: unknown): McpError {
  let cause = error;
  for (let depth = 0; depth < 6 && Predicate.isError(cause); depth += 1) {
    if (cause instanceof McpError) return cause;
    if (cause.name === "TimeoutError" || cause.name === "AbortError") return new McpError({ reason: "timeout" });
    if (MCPClientError.isInstance(cause)) {
      const { statusCode } = cause;
      if (statusCode === 401 || statusCode === 403) return new McpError({ reason: "sign-in" });
      if (statusCode !== undefined && statusCode >= 300) return new McpError({ reason: "http", status: statusCode });
      if (/timed out after/.test(cause.message)) return new McpError({ reason: "timeout" });
    }
    cause = cause.cause;
  }
  return new McpError({ reason: MCPClientError.isInstance(error) ? "protocol" : "unreachable" });
}

export function publicHttpsUrl(value: string | URL): URL | undefined {
  if (!URL.canParse(value)) return undefined;
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const allowed = url.protocol === "https:" && !url.username && !url.password
    && host.includes(".") && !host.startsWith("[") && !ipaddr.isValid(host) && !LOCAL_HOST.test(host);
  return allowed ? url : undefined;
}

export function isPublicAddress(address: string) {
  if (!ipaddr.isValid(address)) return false;
  const ip = ipaddr.process(address);
  if (ip.range() !== "unicast") return false;
  return ip instanceof ipaddr.IPv4 || (ip.match(GLOBAL_IPV6) && !ip.match(SPECIAL_IPV6));
}

export type SendRequest = (url: string, init: RequestInit) => Promise<Response>;

function capped(response: Response) {
  if (!response.body) return response;
  let bytes = 0;
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) controller.error(new McpError({ reason: "too-large" }));
      else controller.enqueue(chunk);
    },
  }));
  const headers = new Headers([...response.headers]);
  headers.delete("content-encoding");
  headers.delete("content-length");
  return new Response(body, { status: response.status, headers });
}

const opensServerStream = (init: RequestInit) =>
  (init.method ?? "GET").toUpperCase() === "GET" && new Headers(init.headers).get("accept") === "text/event-stream";

export function guardedFetch(send: SendRequest): typeof fetch {
  return async (input, init = {}) => {
    const url = publicHttpsUrl(input instanceof Request ? input.url : input);
    if (!url) throw new McpError({ reason: "blocked" });
    if (opensServerStream(init)) return new Response(null, { status: 405 });
    const response = await send(url.href, { ...init, redirect: "manual" });
    const redirected = response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400);
    if (redirected && init.redirect !== "manual") {
      await response.body?.cancel();
      throw new McpError({ reason: "redirect" });
    }
    return capped(response);
  };
}

export type ResolveHost = (host: string) => Promise<readonly string[]>;

const resolveHost: ResolveHost = async (host) => {
  const found = await Promise.allSettled([dns.resolve4(host), dns.resolve6(host)]);
  return found.flatMap((result) => result.status === "fulfilled" ? result.value : []);
};

export const checkedSend = (send: SendRequest, resolve: ResolveHost = resolveHost): SendRequest => async (url, init) => {
  const addresses = await resolve(new URL(url).hostname);
  if (addresses.length === 0) throw new McpError({ reason: "unreachable" });
  if (!addresses.every(isPublicAddress)) throw new McpError({ reason: "blocked" });
  return send(url, init);
};

export class McpHttp extends Context.Service<McpHttp, { readonly fetch: typeof fetch }>()("@kael/web/lib/mcp-http-server/McpHttp") {
  static readonly layerFrom = (send: SendRequest) => Layer.succeed(McpHttp, McpHttp.of({ fetch: guardedFetch(send) }));
  static readonly layer = McpHttp.layerFrom(checkedSend((url, init) => fetch(url, init)));
}
