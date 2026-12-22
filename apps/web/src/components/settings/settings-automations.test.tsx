// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  queries: {} as Record<string, unknown>,
  mutations: [] as Array<[string, Record<string, unknown>]>,
  mutate: vi.fn(async (_name: string): Promise<unknown> => null),
  fetchJson: vi.fn(async () => ({ status: "pending" })),
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">) => mocks.queries[getFunctionName(ref)],
  useMutation: (ref: FunctionReference<"mutation">) => async (args: Record<string, unknown>) => {
    mocks.mutations.push([getFunctionName(ref), args]);
    return await mocks.mutate(getFunctionName(ref));
  },
}));
vi.mock("#/lib/fetch-json", () => ({ fetchJson: mocks.fetchJson }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children }: { params: { threadId: string }; children: ReactNode }) => <a href={`/thread/${params.threadId}`}>{children}</a>,
}));

import { SettingsAutomations } from "./settings-automations";

const saved = {
  automationId: "auto-1", projectId: "p1", name: "Triage", prompt: "Look", target: "new_thread", dailyLimit: 10, enabled: true,
  trigger: { type: "schedule", cron: "0 9 * * 1-5", timeZone: "UTC" }, createdAt: 1, updatedAt: 1,
};
const click = (element: HTMLElement) => act(async () => void fireEvent.click(element));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  mocks.queries = {
    "automations:list": [saved],
    "automations:runs": [],
    "projects:list": [{ projectId: "p1", repoFullName: "acme/app", defaultBranch: "main" }],
  };
  mocks.mutations.length = 0;
  mocks.mutate.mockReset().mockResolvedValue(null);
  mocks.fetchJson.mockClear();
});
afterEach(cleanup);

describe("SettingsAutomations", () => {
  it("creates a schedule from the preset", async () => {
    render(<SettingsAutomations />);
    await click(screen.getByRole("button", { name: "New automation" }));
    type("Name", "Morning");
    type("Prompt", "Triage the issues");
    type("Time", "07:15");
    type("Time zone", "Asia/Tokyo");
    await click(screen.getByRole("button", { name: "Create automation" }));
    expect(mocks.mutations).toEqual([["automations:create", {
      projectId: "p1", name: "Morning", prompt: "Triage the issues", target: "new_thread", dailyLimit: 10,
      trigger: { type: "schedule", cron: "15 7 * * 1-5", timeZone: "Asia/Tokyo" },
    }]]);
    expect(screen.queryByRole("button", { name: "Create automation" })).toBeNull();
  });

  it("will not save a schedule that never runs, and shows why a save was refused", async () => {
    render(<SettingsAutomations />);
    await click(screen.getByRole("button", { name: "New automation" }));
    type("Name", "Morning");
    type("Prompt", "Go");
    type("Time zone", "Nowhere");
    expect(screen.getByText(/This schedule never runs/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create automation" })).toHaveProperty("disabled", true);
    type("Time zone", "UTC");
    mocks.mutate.mockRejectedValue(new ConvexError({ code: "INVALID_AUTOMATION", message: "You can have 50 automations." }));
    await click(screen.getByRole("button", { name: "Create automation" }));
    expect(screen.getByRole("alert").textContent).toBe("You can have 50 automations.");
  });

  it("shows a replaced webhook secret once and sends only its hash", async () => {
    mocks.queries["automations:list"] = [{ ...saved, trigger: { type: "webhook" } }];
    render(<SettingsAutomations />);
    expect(screen.getByText(/\/api\/automations\/webhook\/auto-1$/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy secret" })).toBeNull();
    await click(screen.getByRole("button", { name: "Triage options" }));
    await click(await screen.findByRole("menuitem", { name: "Replace secret" }));
    const secret = (await screen.findByText(/^[0-9a-f]{64}$/)).textContent!;
    const [name, args] = mocks.mutations[0]!;
    expect(name).toBe("automations:replaceSecret");
    expect(args.webhookSecretHash).toMatch(/^[0-9a-f]{64}$/);
    expect(args.webhookSecretHash).not.toBe(secret);
  });

  it("runs now and lists the last runs with their threads", async () => {
    const run = { projectId: "p1", source: "manual", createdAt: 1, updatedAt: Date.now() };
    mocks.queries["automations:runs"] = [
      { ...run, runId: "r2", summary: "On schedule", status: "skipped", reason: "Reached the limit of 10 runs in 24 hours.", count: 4 },
      { ...run, runId: "r1", summary: "Started by hand", status: "started", threadId: "t1" },
    ];
    render(<SettingsAutomations />);
    await click(screen.getByRole("button", { name: "Run now" }));
    expect(mocks.fetchJson).toHaveBeenCalledWith("/api/automations/run", expect.objectContaining({ body: JSON.stringify({ automationId: "auto-1" }) }));
    const list = within(screen.getByRole("list", { name: "Last runs" }));
    expect(list.getByText(/On schedule, 4 times/)).toBeTruthy();
    expect(list.getByRole("link", { name: "Open thread" }).getAttribute("href")).toBe("/thread/t1");
  });

  it("says why it was paused, resumes, and asks before deleting", async () => {
    mocks.queries["automations:list"] = [{ ...saved, enabled: false, pausedReason: "Paused after 3 runs in a row could not start." }];
    render(<SettingsAutomations />);
    expect(screen.getByRole("status").textContent).toContain("Paused after 3 runs");
    await click(screen.getByRole("switch", { name: "Run Triage automatically" }));
    expect(mocks.mutations).toEqual([["automations:setEnabled", { automationId: "auto-1", enabled: true }]]);
    await click(screen.getByRole("button", { name: "Triage options" }));
    await click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(mocks.mutations).toHaveLength(1);
    await click(screen.getByRole("button", { name: "Delete" }));
    expect(mocks.mutations[1]).toEqual(["automations:remove", { automationId: "auto-1" }]);
  });
});
