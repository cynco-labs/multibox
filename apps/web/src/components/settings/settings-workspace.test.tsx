// @vitest-environment jsdom

import { readFileSync } from "node:fs";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConvexReactClient } from "convex/react";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { SETTINGS_TAB_IDS, type SettingsTab } from "./settings-tab";
import { SettingsDialog } from "./settings-workspace";

const page = vi.hoisted(() => ({ client: undefined as unknown }));

vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useConvex: () => page.client,
  useConvexAuth: () => ({ isAuthenticated: true }),
}));
vi.mock("@workos/authkit-tanstack-react-start/client", () => ({
  useAuth: () => ({ user: { firstName: "Ada", lastName: "Lovelace", email: "ada@example.com" } }),
}));
vi.mock("#/blood/module", async (original) => {
  const actual = await original<typeof import("#/blood/module")>();
  const opened = WebAssembly.instantiate(readFileSync("src/blood/app.wasm")).then(({ instance }) => new actual.BloodModule(instance.exports));
  return { ...actual, bloodModule: () => opened };
});
vi.mock("#/components/auth/workos-user-button", () => ({
  WorkOSUserButton: ({ onOpenSettings }: { onOpenSettings: (tab: "models") => void }) => (
    <button type="button" onClick={() => onOpenSettings("models")}>User menu</button>
  ),
}));
vi.mock("#/components/settings/settings-github", () => ({ SettingsGithub: () => <p>github panel</p> }));
vi.mock("./settings-appearance", () => ({ SettingsAppearance: () => <p>appearance panel</p> }));
vi.mock("./settings-drive", () => ({ SettingsDrive: () => <p>drive panel</p> }));
vi.mock("./settings-general", () => ({ SettingsGeneral: () => <p>general panel</p> }));
vi.mock("./settings-mcp", () => ({ SettingsMcp: () => <p>mcp panel</p> }));
vi.mock("./settings-models", () => ({ SettingsModels: () => <p>models panel</p> }));
vi.mock("./settings-project", () => ({ SettingsProject: ({ projectId }: { projectId: string }) => <p>project {projectId}</p> }));
vi.mock("./settings-sandboxes", () => ({ SettingsSandboxes: () => <p>sandboxes panel</p> }));

const onSelect = vi.fn<(tab: SettingsTab) => void>();
const onClose = vi.fn();
let client: ConvexReactClient;

function show(activeTab: SettingsTab | undefined) {
  return <SettingsDialog activeTab={activeTab} onSelect={onSelect} onClose={onClose} />;
}

async function sections() {
  return within(await screen.findByRole("navigation", { name: "Settings sections" }));
}

beforeEach(() => {
  client = new ConvexReactClient("https://kael-test.convex.cloud", { expectAuth: true });
  page.client = client;
  vi.spyOn(client, "watchQuery").mockImplementation(() => ({
    localQueryResult: () => [{ projectId: "p1", repoFullName: "ada/engine", updatedAt: 1 }],
    onUpdate: () => () => undefined,
    journal: () => undefined,
  }));
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  await client.close();
});

it("lists every section the page knows, and opens the one that is chosen", async () => {
  render(show("general"));
  const nav = await sections();
  const names = ["General", "Appearance", "GitHub", "Models", "Sandboxes", "MCP servers", "Git", "Drive", "Projects"];
  for (const name of names) fireEvent.click(nav.getByRole("button", { name }));
  expect(onSelect.mock.calls.map(([tab]) => tab)).toEqual([...SETTINGS_TAB_IDS]);
});

it("is named after the open section, and changes with it", async () => {
  const { rerender } = render(show("general"));
  await screen.findByRole("dialog", { name: "General", description: "Interface, input, and your account." });
  await screen.findByText("general panel");
  rerender(show("drive"));
  await screen.findByRole("dialog", { name: "Drive" });
  await screen.findByText("drive panel");
  expect(screen.queryByText("general panel")).toBeNull();
});

it("closes from its button and with Escape, and forgets the search", async () => {
  const { rerender } = render(show("general"));
  const nav = await sections();
  fireEvent.input(nav.getByRole("textbox", { name: "Search settings" }), { target: { value: "oauth" } });
  expect(nav.queryByRole("button", { name: "Drive" })).toBeNull();
  fireEvent.click(nav.getByRole("button", { name: "Settings" }));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(2);
  rerender(show(undefined));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  rerender(show("general"));
  (await sections()).getByRole("button", { name: "Drive" });
});

it("shows whose settings these are, with their menu", async () => {
  render(show("general"));
  await screen.findByText("Ada Lovelace");
  screen.getByText("ada@example.com");
  fireEvent.click(screen.getByRole("button", { name: "User menu" }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("models");
});

it("opens a project from the list of projects", async () => {
  render(show("projects"));
  fireEvent.click(await screen.findByRole("button", { name: /engine/ }));
  await screen.findByText("project p1");
});
