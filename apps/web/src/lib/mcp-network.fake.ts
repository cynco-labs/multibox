import type { SendRequest } from "#/lib/mcp-http-server";

type Handler = (request: Request) => Response | Promise<Response>;

export interface SentRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string;
}

export function fakeNetwork(hosts: Record<string, Handler>) {
  const requests: SentRequest[] = [];
  const send: SendRequest = async (url, init) => {
    const request = new Request(url, init);
    requests.push({ url, method: request.method, headers: request.headers, body: await request.clone().text() });
    const handler = hosts[new URL(url).host];
    if (!handler) throw new TypeError("fetch failed");
    return handler(request);
  };
  return { requests, send };
}

interface FakeServer {
  readonly tools: readonly { readonly name: string; readonly description?: string; readonly inputSchema?: unknown }[];
  readonly call?: (name: string, input: unknown) => unknown;
  readonly accepts?: (authorization: string | null) => boolean;
  readonly challenge?: string;
}

export function fakeMcpServer({ tools, call, accepts, challenge }: FakeServer): Handler {
  return async (request) => {
    if (accepts && !accepts(request.headers.get("authorization"))) {
      return new Response("denied", { status: 401, headers: { "WWW-Authenticate": challenge ?? "Bearer" } });
    }
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const { id, method, params } = await request.json() as { id?: number; method: string; params?: { name: string; arguments: unknown } };
    const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
    if (method === "initialize") {
      return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } });
    }
    if (method === "tools/list") return reply({ tools: tools.map((tool) => ({ inputSchema: { type: "object" }, ...tool })) });
    if (method === "tools/call") return reply(call?.(params?.name ?? "", params?.arguments) ?? { content: [{ type: "text", text: "ok" }] });
    if (id === undefined) return new Response(null, { status: 202 });
    return Response.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } }, { status: 400 });
  };
}
