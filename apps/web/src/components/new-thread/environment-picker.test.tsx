// @vitest-environment jsdom

import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { EnvironmentPicker, useSandboxBackendChoice } from "./environment-picker";

const mocks = vi.hoisted(() => ({
  boat: { connected: false } as { connected: boolean } | undefined,
  keys: [] as string[],
  preferred: "boat",
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, params }: { children: ReactNode; params: { section: string } }) => <a href={`/settings/${params.section}`}>{children}</a>,
}));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => getFunctionName(query) === "boatAccounts:status"
    ? mocks.boat
    : Object.fromEntries(["e2b", "daytona", "freestyle", "sail", "boxcompute", "bruny"].map((name) => [name, { connected: mocks.keys.includes(name) }])),
}));
vi.mock("#/lib/user-preferences", () => ({
  useUserPreferences: () => ({ preferences: { sandboxBackend: mocks.preferred } }),
}));

const choice = () => renderHook(() => useSandboxBackendChoice()).result.current;

beforeEach(() => Object.assign(mocks, { boat: { connected: false }, keys: [], preferred: "boat" }));
afterEach(cleanup);

describe("sandbox choice", () => {
  it("uses a connected provider when the default one is not connected", () => {
    mocks.keys = ["daytona", "e2b"];
    expect(choice()).toMatchObject({ backend: "e2b", options: ["e2b", "daytona"], issue: undefined });
  });

  it("keeps the default while it is connected, and lists Boat only when it is", () => {
    Object.assign(mocks, { boat: { connected: true }, keys: ["e2b"], preferred: "e2b" });
    expect(choice()).toMatchObject({ backend: "e2b", options: ["boat", "e2b"] });
  });

  it("asks for a sandbox once it knows there is none", () => {
    expect(choice().issue).toBe("missing-sandbox");
    mocks.boat = undefined;
    expect(choice().issue).toBeUndefined();
  });

  it("links to the sandbox settings, in place of the picker when nothing is connected", () => {
    render(<EnvironmentPicker backend="boat" options={[]} issue="missing-sandbox" onChange={() => {}} />);
    expect(screen.getByRole("link", { name: "Connect a sandbox" }).getAttribute("href")).toBe("/settings/sandboxes");
    cleanup();

    render(<EnvironmentPicker backend="e2b" options={["e2b"]} issue={undefined} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Sandbox: E2B" }));
    expect(screen.getByRole("link", { name: "Connect more providers" }).getAttribute("href")).toBe("/settings/sandboxes");
  });
});
