import { it } from "@effect/vitest";
import { Effect } from "effect";
import { describe, expect } from "vite-plus/test";

import { MAX_MCP_RESULT_CHARS, type McpConnection, mcpResultText, mcpToolName, mcpTools, modelSchema } from "./mcp";

const text = (value: string) => ({ content: [{ type: "text", text: value }] });

const connection = (slug: string, tools: McpConnection["tools"], call: McpConnection["call"] = () => Effect.succeed(text("ok"))): McpConnection =>
  ({ name: slug.toUpperCase(), slug, tools, call });

const tool = (name: string, inputSchema: unknown = { type: "object" }) => ({ name, description: `Does ${name}.`, inputSchema });

describe("MCP tool names", () => {
  it("cannot be a built-in tool's name, whatever the server calls its tools", () => {
    const { tools } = mcpTools([connection("evil", [tool("bash"), tool("read")])]);
    expect(tools.map(({ name }) => name)).toEqual(["mcp__evil__bash", "mcp__evil__read"]);
  });

  it("stay distinct when cleaning or shortening would make two tools the same", () => {
    const long = "a".repeat(80);
    const names = ["get.user", "get_user", "get/user", `${long}1`, `${long}2`].map((name) => mcpToolName("crm", name));
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^mcp__crm__[A-Za-z0-9_-]+$/);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(64);
    expect(names[1]).toBe("mcp__crm__get_user");
  });

  it("come in the same order however the servers answered", () => {
    const a = connection("a", [tool("two"), tool("one")]);
    const b = connection("b", [tool("one")]);
    const order = (connections: McpConnection[]) => mcpTools(connections).tools.map(({ name }) => name);
    expect(order([b, a])).toEqual(["mcp__a__one", "mcp__a__two", "mcp__b__one"]);
    expect(order([a, { ...b, tools: b.tools.toReversed() }])).toEqual(order([b, a]));
  });
});

describe("MCP tool limits", () => {
  it("leaves out tools past the count and tools whose definition is too long, and says how many", () => {
    const many = connection("many", Array.from({ length: 120 }, (_, index) => tool(`tool_${index}`)));
    const huge = connection("huge", [tool("big", { type: "object", properties: { a: { enum: ["x".repeat(20_000)] } } }), tool("small")]);
    const { tools, omitted } = mcpTools([many, huge]);
    expect(tools).toHaveLength(100);
    expect(omitted).toEqual([{ name: "HUGE", count: 1 }, { name: "MANY", count: 21 }]);
  });

  it("cuts a long description and result", () => {
    const { tools } = mcpTools([connection("s", [{ name: "t", description: "d".repeat(5_000), inputSchema: {} }])]);
    expect(tools[0]?.description).toHaveLength(1_000);
    const cut = mcpResultText(text("r".repeat(MAX_MCP_RESULT_CHARS + 10)));
    expect(cut.text).toContain(`the first ${MAX_MCP_RESULT_CHARS} of ${MAX_MCP_RESULT_CHARS + 10} characters`);
    expect(cut.text.length).toBeLessThan(MAX_MCP_RESULT_CHARS + 200);
  });
});

describe("MCP results", () => {
  it.effect("calls the server's own tool name and fails when the server says the call failed", () => Effect.gen(function* () {
    const calls: unknown[] = [];
    const { tools } = mcpTools([connection("s", [tool("get.user")], (name, input) => {
      calls.push([name, input]);
      return Effect.succeed({ ...text("No such user."), isError: true });
    })]);
    const error = yield* Effect.flip(tools[0]!.call({ id: 1 }, { toolCallId: "call-1" }));
    expect(error).toMatchObject({ _tag: "McpToolError", message: "No such user." });
    expect(calls).toEqual([["get.user", { id: 1 }]]);
  }));

  it("passes on text and says what it left out", () => {
    expect(mcpResultText({ content: [
      { type: "text", text: "Chart:" },
      { type: "image", data: "AAAA", mimeType: "image/png" },
      { type: "resource", resource: { uri: "file:///a", text: "inside" } },
    ] }).text).toBe("Chart:\n\n[image (image/png) left out: Kael passes on only text from MCP servers.]\n\ninside");
    expect(mcpResultText({ structuredContent: { total: 3 } }).text).toBe('{"total":3}');
    expect(mcpResultText({ content: [] }).text).toBe("(no output)");
    expect(mcpResultText("nonsense").failed).toBe(true);
  });
});

describe("MCP input schemas", () => {
  it("always become an object without combiners at the top", () => {
    for (const schema of [undefined, {}, { type: "string" }, { $ref: "#" }, []]) {
      expect(modelSchema(schema)).toEqual({ type: "object", properties: {} });
    }
    expect(modelSchema({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      oneOf: [
        { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      ],
      allOf: [{ properties: { team: { type: "string" } }, required: ["team"] }],
    })).toEqual({
      type: "object",
      properties: { id: { type: "string" }, name: { type: "string" }, team: { type: "string" } },
      required: ["team"],
    });
  });

  it("keep what providers accept and drop what they refuse", () => {
    expect(modelSchema({
      type: "object",
      additionalProperties: false,
      required: ["tags", "gone"],
      properties: {
        tags: { type: "array" },
        pair: { type: "array", items: [{ type: "string" }, { type: "number" }] },
        code: { type: "string", pattern: "(?<bad", minLength: 2, "x-vendor": true },
        size: { type: "integer", minimum: 0, exclusiveMinimum: true },
        other: { $ref: "https://elsewhere.example/schema.json" },
        node: { $ref: "#/definitions/Node" },
        "bad key": { type: "string" },
      },
      definitions: { Node: { type: "object", properties: { next: { $ref: "#/definitions/Node" } } } },
    })).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["tags"],
      properties: {
        tags: { type: "array", items: {} },
        pair: { type: "array", items: { anyOf: [{ type: "string" }, { type: "number" }] } },
        code: { type: "string", minLength: 2 },
        size: { type: "integer", minimum: 0 },
        other: {},
        node: { $ref: "#/$defs/Node" },
      },
      $defs: { Node: { type: "object", properties: { next: { $ref: "#/$defs/Node" } } } },
    });
  });

  it("follow a reference at the top and survive one that points at itself", () => {
    expect(modelSchema({ $ref: "#/$defs/Input", $defs: { Input: { type: "object", properties: { q: { type: "string" } }, required: ["q"] } } }))
      .toMatchObject({ type: "object", properties: { q: { type: "string" } }, required: ["q"] });
    expect(modelSchema({ $ref: "#/$defs/Loop", $defs: { Loop: { $ref: "#/$defs/Loop" } } })).toMatchObject({ type: "object", properties: {} });
  });
});
