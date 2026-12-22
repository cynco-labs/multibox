// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { McpServerView } from "#/lib/mcp-servers";

import { McpServerSettings } from "./settings-mcp";

const linear: McpServerView = { id: "server-1", name: "Linear", slug: "linear", url: "https://mcp.linear.app/mcp?key=in-the-url", auth: "token", enabled: true };
const sentry: McpServerView = { id: "server-2", name: "Sentry", slug: "sentry", url: "https://mcp.sentry.dev/mcp", auth: "oauth", enabled: true, signedIn: false };

function renderServers(servers: McpServerView[], onTest = vi.fn(async () => ({ tools: [{ name: "create_issue", description: "Create an issue." }] }))) {
  const onChange = vi.fn(async (_change: unknown) => null);
  render(<McpServerSettings servers={servers} projects={[{ projectId: "project-1", repoFullName: "acme/widget" }]} busy={false} onChange={onChange} onTest={onTest} />);
  return { onChange, onTest };
}

const click = (element: HTMLElement) => act(async () => { fireEvent.click(element); });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(cleanup);

describe("McpServerSettings", () => {
  it("adds a server and closes the form once it is saved", async () => {
    const { onChange } = renderServers([]);
    await click(screen.getByRole("button", { name: "Add server" }));
    type("Name", " Linear ");
    type("Address", "https://mcp.linear.app/mcp");
    await click(screen.getByRole("button", { name: "Add server" }));
    expect(onChange).toHaveBeenCalledWith({ method: "POST", body: { name: "Linear", url: "https://mcp.linear.app/mcp", auth: { kind: "oauth" } } });
    expect(screen.queryByLabelText("Address")).toBeNull();
  });

  it("keeps the form and shows why when a server is refused", async () => {
    const { onChange } = renderServers([]);
    onChange.mockRejectedValueOnce(new Error("Enter a public address that starts with https://."));
    await click(screen.getByRole("button", { name: "Add server" }));
    type("Name", "Local");
    type("Address", "http://localhost:3000");
    await click(screen.getByRole("button", { name: "Add server" }));
    expect(screen.getByRole("alert").textContent).toContain("starts with https://");
    expect(screen.getByLabelText("Address")).toBeTruthy();
  });

  it("lists a server's tools when tested, or says why it could not", async () => {
    const { onTest } = renderServers([linear]);
    await click(screen.getByRole("button", { name: "Test" }));
    expect(onTest).toHaveBeenCalledWith("server-1");
    expect(screen.getByText("create_issue")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Connected. 1 tool.");
    onTest.mockRejectedValueOnce(new Error("Could not connect to Linear: it did not answer in time."));
    await click(screen.getByRole("button", { name: "Test" }));
    expect(screen.getByRole("alert").textContent).toContain("did not answer in time");
    expect(screen.queryByText("create_issue")).toBeNull();
  });

  it("turns a server off, and shows its host but not the rest of its address", async () => {
    const { onChange } = renderServers([linear]);
    expect(screen.getByText("Access token · mcp.linear.app")).toBeTruthy();
    expect(document.body.textContent).not.toContain("in-the-url");
    await click(screen.getByRole("switch", { name: "Use Linear" }));
    expect(onChange).toHaveBeenCalledWith({ method: "PATCH", body: { id: "server-1", enabled: false } });
  });

  it("offers sign-in instead of a test until the user has signed in", () => {
    renderServers([sentry]);
    expect(screen.queryByRole("button", { name: "Test" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" }).closest("form")?.getAttribute("action")).toBe("/api/mcp/connect?server=server-2");
  });

  it("says which agents do not get the tools", () => {
    renderServers([]);
    expect(document.body.textContent).toContain("Claude Code, Codex, OpenCode, Grok Build and Amp do not");
  });
});
