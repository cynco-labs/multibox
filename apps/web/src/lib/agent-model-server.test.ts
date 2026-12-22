import { gunzipSync, gzipSync } from "node:zlib";

import { generateText, streamText } from "ai";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));

import { createAnthropicGzipFetch, providerModel } from "./agent-model-server";

interface CapturedRequest {
  readonly input: RequestInfo | URL;
  readonly init: RequestInit | undefined;
}

function makeRecorder(responseFactory: () => Response = () => new Response("ok", { status: 200 })) {
  const calls: CapturedRequest[] = [];
  const baseFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ input, init });
    return responseFactory();
  });
  return { calls, baseFetch, wrapped: createAnthropicGzipFetch(baseFetch) };
}

function jsonOfExactUtf8Bytes(targetBytes: number): string {
  const prefix = '{"payload":"';
  const suffix = '"}';
  const fillerLength = targetBytes - Buffer.byteLength(prefix + suffix, "utf8");
  return `${prefix}${"a".repeat(fillerLength)}${suffix}`;
}

function toBytes(body: BodyInit | null | undefined): Uint8Array {
  expect(body).toBeInstanceOf(Uint8Array);
  return body as Uint8Array;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("createAnthropicGzipFetch", () => {
  it("gzips POST JSON string bodies at or above 4,096 UTF-8 bytes and preserves exact content", async () => {
    const { calls, wrapped } = makeRecorder();
    const payload = jsonOfExactUtf8Bytes(4_096);
    expect(Buffer.byteLength(payload, "utf8")).toBe(4_096);

    await wrapped("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });

    expect(calls).toHaveLength(1);
    const sent = calls[0]!.init!;
    const headers = new Headers(sent.headers);
    const compressed = toBytes(sent.body);
    expect(headers.get("content-encoding")).toBe("gzip");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.has("content-length")).toBe(false);
    expect(compressed.byteLength).toBeLessThan(4_096);
    expect(gunzipSync(compressed).toString("utf8")).toBe(payload);
  });

  it.each([400, 415])("retries a rejected gzip request once with its original body and headers on %i", async (status) => {
    const original = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: jsonOfExactUtf8Bytes(8_192),
    };
    const { calls, wrapped } = makeRecorder(() => new Response("Unsupported content encoding", { status }));
    expect((await wrapped("https://api.anthropic.com/v1/messages", original)).status).toBe(status);
    expect(calls).toHaveLength(2);
    expect(new Headers(calls[0]!.init?.headers).get("content-encoding")).toBe("gzip");
    expect(calls[1]!.init).toBe(original);
  });

  it("keeps using plain JSON only for the model that recovered from a gzip rejection", async () => {
    const url = "https://api.anthropic.com/v1/messages";
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: jsonOfExactUtf8Bytes(8_192),
    };
    const responses = [415, 200, 200, 200];
    const { calls, wrapped, baseFetch } = makeRecorder(() => new Response(null, { status: responses.shift() }));
    expect((await wrapped(url, init)).ok).toBe(true);
    await wrapped(url, init);
    await createAnthropicGzipFetch(baseFetch)(url, init);
    expect(calls.map((call) => new Headers(call.init?.headers).get("content-encoding"))).toEqual(["gzip", null, null, "gzip"]);
  });

  it("preserves unrelated validation errors without resending the prompt", async () => {
    const { calls, wrapped } = makeRecorder(() => new Response("prompt is too long", { status: 400 }));
    const response = await wrapped("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "content-type": "application/json" }, body: jsonOfExactUtf8Bytes(8_192),
    });
    expect(await response.text()).toBe("prompt is too long");
    expect(calls).toHaveLength(1);
  });

  it("does not replay an ambiguous server failure", async () => {
    const { calls, wrapped } = makeRecorder(() => new Response(null, { status: 500 }));
    await wrapped("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "content-type": "application/json" }, body: jsonOfExactUtf8Bytes(8_192),
    });
    expect(calls).toHaveLength(1);
  });

  it("uses UTF-8 byte length rather than UTF-16 code units for the 4,096-byte threshold", async () => {
    const { calls, wrapped } = makeRecorder();
    const payload = JSON.stringify({ text: "日".repeat(1_400) });
    expect(payload.length).toBeLessThan(4_096);
    expect(Buffer.byteLength(payload, "utf8")).toBeGreaterThanOrEqual(4_096);

    await wrapped("https://api.anthropic.com/v1/messages", {
      method: "post",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: payload,
    });

    const sent = calls[0]!.init!;
    const headers = new Headers(sent.headers);
    const compressed = toBytes(sent.body);
    expect(headers.get("content-encoding")).toBe("gzip");
    expect(headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(gunzipSync(compressed).toString("utf8")).toBe(payload);
  });

  it("gzips POST JSON Uint8Array bodies including subarray views with non-zero byteOffset", async () => {
    const { calls, wrapped } = makeRecorder();
    const payload = JSON.stringify({ messages: Array.from({ length: 120 }, (_, i) => ({ role: "user", content: `Step ${i}: inspect files` })) });
    const encoded = new TextEncoder().encode(`PAD${payload}PAD`);
    const slice = encoded.subarray(3, encoded.byteLength - 3);
    expect(slice.byteOffset).toBe(3);
    expect(slice.byteLength).toBeGreaterThanOrEqual(4_096);

    await wrapped("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: slice,
    });

    const sent = calls[0]!.init!;
    const headers = new Headers(sent.headers);
    const compressed = toBytes(sent.body);
    expect(headers.get("content-encoding")).toBe("gzip");
    expect(compressed.byteLength).toBeLessThan(slice.byteLength);
    expect(gunzipSync(compressed).toString("utf8")).toBe(payload);
  });

  it("passes through bodies smaller than 4,096 bytes untouched", async () => {
    const { calls, wrapped } = makeRecorder();
    const payload = jsonOfExactUtf8Bytes(4_095);
    expect(Buffer.byteLength(payload, "utf8")).toBe(4_095);
    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "4095" },
      body: payload,
    };

    await wrapped("https://api.anthropic.com/v1/messages", init);

    expect(calls[0]!.init).toBe(init);
    expect(calls[0]!.init?.body).toBe(payload);
    expect(new Headers(calls[0]!.init?.headers).has("content-encoding")).toBe(false);
  });

  it.each(["GET", "PUT", "DELETE", undefined])("passes through non-POST (%s) requests untouched", async (method) => {
    const { calls, wrapped } = makeRecorder();
    const payload = jsonOfExactUtf8Bytes(8_192);
    const init: RequestInit = {
      ...(method ? { method } : {}),
      headers: { "content-type": "application/json" },
      body: payload,
    };

    await wrapped("https://api.anthropic.com/v1/messages", init);

    expect(calls[0]!.init).toBe(init);
    expect(calls[0]!.init?.body).toBe(payload);
  });

  it.each(["gzip", "br", "deflate"])("passes through requests with content-encoding %s untouched", async (encoding) => {
    const { calls, wrapped } = makeRecorder();
    const precompressed = gzipSync(jsonOfExactUtf8Bytes(8_192));
    const largeEncoded = new Uint8Array(Math.max(4_096, precompressed.byteLength));
    largeEncoded.set(precompressed);
    const init: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Encoding": encoding },
      body: largeEncoded,
    };

    await wrapped("https://api.anthropic.com/v1/messages", init);

    expect(calls[0]!.init).toBe(init);
    expect(calls[0]!.init?.body).toBe(largeEncoded);
    expect(new Headers(calls[0]!.init?.headers).get("content-encoding")).toBe(encoding);
  });

  it("passes through non-JSON content types and non-string/Uint8Array bodies untouched", async () => {
    const { calls, wrapped } = makeRecorder();
    const largeText = "x".repeat(8_192);

    const textInit: RequestInit = {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: largeText,
    };
    await wrapped("https://api.anthropic.com/v1/messages", textInit);
    expect(calls[0]!.init).toBe(textInit);

    const noTypeInit: RequestInit = {
      method: "POST",
      body: jsonOfExactUtf8Bytes(8_192),
    };
    await wrapped("https://api.anthropic.com/v1/messages", noTypeInit);
    expect(calls[1]!.init).toBe(noTypeInit);

    const formInit: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: new URLSearchParams({ payload: largeText }),
    };
    await wrapped("https://api.anthropic.com/v1/messages", formInit);
    expect(calls[2]!.init).toBe(formInit);
  });

  it("preserves custom headers, content-type, and signal while stripping stale content-length without mutating input", async () => {
    const { calls, wrapped } = makeRecorder();
    const payload = jsonOfExactUtf8Bytes(6_000);
    const controller = new AbortController();
    const originalHeaders = {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": "6000",
      "x-api-key": "sk-ant-test",
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "thinking-binding-controls-2026-08-01",
      "x-custom-trace": "trace-123",
    };

    await wrapped("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: originalHeaders,
      body: payload,
      signal: controller.signal,
    });

    expect(originalHeaders["Content-Length"]).toBe("6000");
    expect("content-encoding" in originalHeaders).toBe(false);

    const sent = calls[0]!.init!;
    const headers = new Headers(sent.headers);
    expect(headers.get("content-encoding")).toBe("gzip");
    expect(headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(headers.get("x-api-key")).toBe("sk-ant-test");
    expect(headers.get("anthropic-version")).toBe("2023-06-01");
    expect(headers.get("anthropic-beta")).toBe("thinking-binding-controls-2026-08-01");
    expect(headers.get("x-custom-trace")).toBe("trace-123");
    expect(headers.has("content-length")).toBe(false);
    expect(sent.signal).toBe(controller.signal);

    const headerInstance = new Headers([
      ["content-type", "application/json"],
      ["content-length", "6000"],
      ["x-trace", "abc"],
    ]);
    await wrapped("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: headerInstance,
      body: payload,
    });

    expect(headerInstance.get("content-length")).toBe("6000");
    expect(headerInstance.has("content-encoding")).toBe(false);
    const secondHeaders = new Headers(calls[1]!.init!.headers);
    expect(secondHeaders.get("content-encoding")).toBe("gzip");
    expect(secondHeaders.get("x-trace")).toBe("abc");
    expect(secondHeaders.has("content-length")).toBe(false);
  });
});

describe("providerModel request compression", () => {
  it("compresses large Anthropic streaming requests and leaves small Anthropic and large OpenAI requests uncompressed", async () => {
    const captured: CapturedRequest[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({ input, init });
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/messages")) {
        const raw = init?.body instanceof Uint8Array
          ? gunzipSync(init.body).toString("utf8")
          : typeof init?.body === "string"
            ? init.body
            : "{}";
        const parsed = JSON.parse(raw) as { stream?: boolean };
        if (parsed.stream) {
          const events = [
            { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
            { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
            { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "streamed-ok" } },
            { type: "content_block_stop", index: 0 },
            { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } },
            { type: "message_stop" },
          ];
          const sse = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
          return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
        }
        return Response.json({
          id: "msg_2",
          type: "message",
          role: "assistant",
          model: "claude-haiku-4-5-20251001",
          stop_reason: "end_turn",
          stop_sequence: null,
          content: [{ type: "text", text: "short-ok" }],
          usage: { input_tokens: 5, output_tokens: 2 },
        });
      }
      return Response.json({
        id: "resp_1",
        object: "response",
        created_at: 1_700_000_000,
        model: "gpt-5.6",
        status: "completed",
        output: [{ id: "msg_oai", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "openai-ok", annotations: [] }] }],
        usage: { input_tokens: 100, output_tokens: 2, total_tokens: 102 },
      });
    });

    const largePrompt = "Inspect every file in the workspace and verify invariants. ".repeat(120);

    vi.stubEnv("MULTIBOX_ANTHROPIC_GZIP", "true");
    const anthropicAgent = providerModel({ provider: "anthropic", model: "claude-sonnet-5" }, "sk-ant-large");
    const streamed = streamText({ model: anthropicAgent.model, prompt: largePrompt });
    expect(await streamed.text).toBe("streamed-ok");

    const anthropicReq = captured[0]!;
    const anthropicHeaders = new Headers(anthropicReq.init?.headers);
    expect(anthropicHeaders.get("content-encoding")).toBe("gzip");
    expect(anthropicHeaders.get("x-api-key")).toBe("sk-ant-large");
    expect(anthropicHeaders.get("content-type")).toBe("application/json");
    expect(anthropicHeaders.has("content-length")).toBe(false);
    const anthropicBytes = toBytes(anthropicReq.init?.body);
    const decodedAnthropic = JSON.parse(gunzipSync(anthropicBytes).toString("utf8")) as { messages: unknown[]; stream: boolean };
    expect(decodedAnthropic.stream).toBe(true);
    expect(JSON.stringify(decodedAnthropic.messages)).toContain(largePrompt);

    const anthropicUtility = providerModel({ provider: "anthropic", model: "claude-haiku-4-5-20251001" }, "sk-ant-small", "utility");
    const shortReply = await generateText({ model: anthropicUtility.model, prompt: "Short title" });
    expect(shortReply.text).toBe("short-ok");

    const smallReq = captured[1]!;
    expect(new Headers(smallReq.init?.headers).has("content-encoding")).toBe(false);
    expect(typeof smallReq.init?.body).toBe("string");

    const openaiAgent = providerModel({ provider: "openai", model: "gpt-5.6" }, "sk-openai-large");
    const openaiReply = await generateText({ model: openaiAgent.model, prompt: largePrompt });
    expect(openaiReply.text).toBe("openai-ok");

    const openaiReq = captured[2]!;
    expect(new Headers(openaiReq.init?.headers).has("content-encoding")).toBe(false);
    expect(typeof openaiReq.init?.body).toBe("string");

    vi.stubEnv("MULTIBOX_ANTHROPIC_GZIP", undefined);
    const plain = providerModel({ provider: "anthropic", model: "claude-sonnet-5" }, "sk-ant-plain");
    expect(await streamText({ model: plain.model, prompt: largePrompt }).text).toBe("streamed-ok");
    expect(typeof captured[3]?.init?.body).toBe("string");
  });
});

describe("providerModel through AI Gateway", () => {
  const captureRequests = () => {
    const captured: CapturedRequest[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({ input, init });
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/messages")) {
        return Response.json({
          id: "msg_gw",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5",
          stop_reason: "end_turn",
          stop_sequence: null,
          content: [{ type: "text", text: "anthropic-ok" }],
          usage: { input_tokens: 5, output_tokens: 2 },
        });
      }
      return Response.json({
        id: "resp_gw",
        object: "response",
        created_at: 1_700_000_000,
        model: "gpt-5.6",
        status: "completed",
        output: [{ id: "msg_gw", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "openai-ok", annotations: [] }] }],
        usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
      });
    });
    return captured;
  };
  const urlOf = (request: CapturedRequest | undefined) => String(request?.input instanceof Request ? request.input.url : request?.input);
  const headersOf = (request: CapturedRequest | undefined) => new Headers(request?.init?.headers);

  it("sends Anthropic and OpenAI key calls to the gateway's provider endpoints, uncached, unretried, uncompressed and without payload logs", async () => {
    const captured = captureRequests();
    vi.stubEnv("AI_GATEWAY_URL", "https://gateway.ai.cloudflare.com/v1/account/multibox/");
    vi.stubEnv("AI_GATEWAY_TOKEN", "gateway-token");
    vi.stubEnv("MULTIBOX_ANTHROPIC_GZIP", "true");

    const anthropic = providerModel({ provider: "anthropic", model: "claude-sonnet-5" }, "sk-ant", "agent", "user_1");
    expect((await generateText({ model: anthropic.model, prompt: "Inspect every file. ".repeat(400) })).text).toBe("anthropic-ok");
    const openai = providerModel({ provider: "openai", model: "gpt-5.6" }, "sk-openai", "utility", "user_1");
    expect((await generateText({ model: openai.model, prompt: "Hi" })).text).toBe("openai-ok");

    expect(urlOf(captured[0])).toBe("https://gateway.ai.cloudflare.com/v1/account/multibox/anthropic/v1/messages");
    expect(urlOf(captured[1])).toBe("https://gateway.ai.cloudflare.com/v1/account/multibox/openai/responses");
    const anthropicHeaders = headersOf(captured[0]);
    expect(anthropicHeaders.get("x-api-key")).toBe("sk-ant");
    expect(anthropicHeaders.has("content-encoding")).toBe(false);
    expect(typeof captured[0]?.init?.body).toBe("string");
    expect(headersOf(captured[1]).get("authorization")).toBe("Bearer sk-openai");
    for (const headers of [anthropicHeaders, headersOf(captured[1])]) {
      expect(headers.get("cf-aig-authorization")).toBe("Bearer gateway-token");
      expect(headers.get("cf-aig-skip-cache")).toBe("true");
      expect(headers.get("cf-aig-max-attempts")).toBe("1");
      expect(headers.get("cf-aig-collect-log-payload")).toBe("false");
      expect(JSON.parse(headers.get("cf-aig-metadata") ?? "{}")).toEqual({ user: "user_1" });
    }
  });

  it("calls the providers directly and sends no gateway headers when no gateway is configured", async () => {
    const captured = captureRequests();
    vi.stubEnv("AI_GATEWAY_URL", undefined);

    const anthropic = providerModel({ provider: "anthropic", model: "claude-sonnet-5" }, "sk-ant", "agent", "user_1");
    await generateText({ model: anthropic.model, prompt: "Hi" });
    const openai = providerModel({ provider: "openai", model: "gpt-5.6" }, "sk-openai", "agent", "user_1");
    await generateText({ model: openai.model, prompt: "Hi" });

    expect(urlOf(captured[0])).toBe("https://api.anthropic.com/v1/messages");
    expect(urlOf(captured[1])).toBe("https://api.openai.com/v1/responses");
    for (const request of captured) {
      expect([...headersOf(request).keys()].filter((name) => name.startsWith("cf-aig-"))).toEqual([]);
    }
  });
});

describe("providerModel for Google, xAI and OpenRouter", () => {
  const send = async (selection: Parameters<typeof providerModel>[0], reply: unknown) => {
    const captured: CapturedRequest[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({ input, init });
      return Response.json(reply);
    });
    vi.stubEnv("AI_GATEWAY_URL", undefined);
    const { model, reasoning, providerOptions } = providerModel(selection, "test-key");
    const { text } = await generateText({
      model,
      prompt: "Hi",
      ...(reasoning ? { reasoning } : {}),
      ...(providerOptions ? { providerOptions } : {}),
    });
    const [request] = captured;
    return {
      text,
      url: String(request?.input instanceof Request ? request.input.url : request?.input),
      headers: new Headers(request?.init?.headers),
      body: JSON.parse(String(request?.init?.body)) as Record<string, unknown>,
    };
  };

  it("calls Gemini with the chosen thinking level", async () => {
    const sent = await send({ provider: "google", model: "gemini-4-neon", reasoningEffort: "high" }, {
      candidates: [{ content: { role: "model", parts: [{ text: "gemini-ok" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 },
    });
    expect(sent.text).toBe("gemini-ok");
    expect(sent.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent");
    expect(sent.headers.get("x-goog-api-key")).toBe("test-key");
    expect(sent.body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: "high" } });
  });

  it("calls Grok's Responses API without storing the conversation", async () => {
    const sent = await send({ provider: "xai", model: "grok-4.7", reasoningEffort: "low" }, {
      id: "resp_1",
      object: "response",
      created_at: 1_700_000_000,
      model: "grok-4.7",
      status: "completed",
      output: [{ id: "msg_1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "grok-ok", annotations: [] }] }],
      usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
    });
    expect(sent.text).toBe("grok-ok");
    expect(sent.url).toBe("https://api.x.ai/v1/responses");
    expect(sent.headers.get("authorization")).toBe("Bearer test-key");
    expect(sent.body).toMatchObject({ store: false, reasoning: { effort: "low" }, include: ["reasoning.encrypted_content"] });
  });

  it("calls OpenRouter with the effort, and caches Claude prompts", async () => {
    const reply = {
      id: "gen_1",
      object: "chat.completion",
      created: 1_700_000_000,
      model: "anthropic/claude-sonnet-5.6",
      choices: [{ index: 0, message: { role: "assistant", content: "router-ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    };
    const claude = await send({ provider: "openrouter", model: "anthropic/claude-sonnet-5.6", reasoningEffort: "max" }, reply);
    expect(claude.text).toBe("router-ok");
    expect(claude.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(claude.headers.get("authorization")).toBe("Bearer test-key");
    expect(claude.body).toMatchObject({ reasoning: { effort: "max" }, cache_control: { type: "ephemeral" } });
    const glm = await send({ provider: "openrouter", model: "z-ai/glm-5.4" }, reply);
    expect(glm.body.cache_control).toBeUndefined();
    expect(glm.body.reasoning).toBeUndefined();
  });
});
