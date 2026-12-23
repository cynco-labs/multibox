// @vitest-environment jsdom

import { readFileSync } from "node:fs";

import { parseSkillFrontmatter } from "@kael/shared/skills";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { SettingsDrive } from "./settings-drive";

const backend = vi.hoisted(() => ({
  client: undefined as unknown,
  push: vi.fn(),
  send: vi.fn<(name: string, args: Record<string, unknown>) => Promise<unknown>>(),
}));

vi.mock("convex/react", async (original) => {
  const { getFunctionName: nameOf } = await import("convex/server");
  const send = (reference: Parameters<typeof nameOf>[0]) => (args: Record<string, unknown>) => backend.send(nameOf(reference), args);
  return {
    ...(await original<typeof import("convex/react")>()),
    useConvex: () => backend.client,
    useConvexAuth: () => ({ isAuthenticated: true }),
    useQuery: () => ({ uploadLimitBytes: 100 }),
    useMutation: send,
    useAction: send,
  };
});
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ history: { push: backend.push } }),
  useSearch: ({ select }: { select: (search: object) => unknown }) => select({}),
}));
vi.mock("#/blood/module", async (original) => {
  const actual = await original<typeof import("#/blood/module")>();
  return {
    ...actual,
    bloodModule: async () => new actual.BloodModule((await WebAssembly.instantiate(readFileSync("src/blood/app.wasm"))).instance.exports),
  };
});

const DATA: Record<string, Value> = {
  "drive:overview": {
    usedBytes: 10,
    quotaBytes: 1_000,
    uploadLimitBytes: 100,
    drives: [
      { drive: "personal", label: "Personal", description: "Your threads in every project." },
      { drive: "project:p1", label: "ada/engine", description: "Your threads in this project." },
    ],
  },
  "drive:files": [
    { path: "notes.md", sizeBytes: 5, updatedAt: 1 },
    { path: "docs/plan.md", sizeBytes: 5, updatedAt: 1 },
  ],
  "drive:history": [
    { versionId: "v1", path: "notes.md", action: "updated", sizeBytes: 5, createdAt: 1, thread: { threadId: "t1", projectId: "p1", title: "Fix it" } },
  ],
};

const put = vi.fn<typeof fetch>();
const confirm = vi.fn<(question?: string) => boolean>();
const openWindow = vi.fn<typeof window.open>();
let client: ConvexReactClient;

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}

function menuItem(label: string, name: string) {
  const item = [...document.querySelectorAll(`[role="menu"][aria-label="Actions for ${label}"] button`)]
    .find((candidate) => candidate.textContent === name);
  if (!item) throw new Error(`No ${name} for ${label}`);
  return item;
}

function choose(...files: File[]) {
  const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
    Object.defineProperty(this, "files", { value: files });
    this.dispatchEvent(new Event("change"));
  });
  fireEvent.click(button("Upload"));
  click.mockRestore();
}

beforeEach(async () => {
  backend.send.mockResolvedValue(null);
  put.mockResolvedValue(new Response(null));
  vi.stubGlobal("fetch", put);
  vi.stubGlobal("confirm", confirm);
  vi.stubGlobal("open", openWindow);
  client = new ConvexReactClient("https://kael-test.convex.cloud", { expectAuth: true });
  backend.client = client;
  vi.spyOn(client, "watchQuery").mockImplementation((...[query]) => ({
    localQueryResult: () => DATA[getFunctionName(query)],
    onUpdate: () => () => undefined,
    journal: () => undefined,
  }));
  vi.spyOn(client, "mutation").mockImplementation((reference, ...[args]) => backend.send(getFunctionName(reference), args ?? {}));
  vi.spyOn(client, "action").mockImplementation((reference, ...[args]) => backend.send(getFunctionName(reference), args ?? {}));
  render(<SettingsDrive />);
  await screen.findByRole("region", { name: "Drive files" });
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  await client.close();
});

it("opens a file, and saves what was typed", async () => {
  backend.send.mockResolvedValueOnce({ text: "one" });
  fireEvent.click(screen.getByText("notes.md"));
  expect(backend.send).toHaveBeenCalledWith("drive:readText", { drive: "personal", path: "notes.md" });
  const text = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Contents of notes.md" });
  expect(text.value).toBe("one");
  fireEvent.change(text, { target: { value: "two\n" } });
  fireEvent.click(button("Save"));
  expect(backend.send).toHaveBeenLastCalledWith("drive:saveText", { drive: "personal", path: "notes.md", content: "two\n" });
  await screen.findByRole("region", { name: "Drive files" });
});

it("writes a skill that Kael can read", async () => {
  fireEvent.click(button("New skill"));
  fireEvent.input(screen.getByPlaceholderText("deploy"), { target: { value: "deploy" } });
  fireEvent.input(screen.getByPlaceholderText(/^Use when asked/), { target: { value: 'Use when "shipping"  to prod' } });
  fireEvent.input(screen.getByPlaceholderText(/^1\. Run/), { target: { value: "1. Ship it" } });
  fireEvent.click(button("Create skill"));
  const [name, args] = backend.send.mock.lastCall ?? [];
  expect([name, args?.path]).toEqual(["drive:saveText", "skills/deploy/SKILL.md"]);
  const content = String(args?.content);
  expect(parseSkillFrontmatter(content)).toEqual({ name: "deploy", description: 'Use when "shipping" to prod' });
  expect(content.endsWith("\n1. Ship it\n")).toBe(true);
  await screen.findByRole("region", { name: "Drive files" });
});

it("downloads a file in a new tab", async () => {
  backend.send.mockResolvedValueOnce("https://r2.test/notes");
  fireEvent.click(menuItem("notes.md", "Download"));
  await waitFor(() => expect(openWindow).toHaveBeenCalledWith("https://r2.test/notes", "_blank", "noopener"));
});

it("deletes only after a yes, and says why it could not", async () => {
  confirm.mockReturnValueOnce(false);
  fireEvent.click(menuItem("docs", "Delete folder"));
  expect(confirm).toHaveBeenCalledWith("Delete the folder docs and everything in it?");
  await Promise.resolve();
  expect(backend.send).not.toHaveBeenCalled();
  confirm.mockReturnValueOnce(true);
  backend.send.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(menuItem("docs", "Delete folder"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("offline"));
  expect(backend.send).toHaveBeenCalledWith("drive:remove", { drive: "personal", path: "docs", folder: true });
});

it("uploads several files into the folder on screen", async () => {
  fireEvent.click(screen.getByText("docs"));
  backend.send.mockImplementation(async (name) => (name === "drive:generateUploadUrl" ? { url: "https://r2.test/put", key: "k" } : null));
  choose(new File(["a"], "a.txt", { type: "text/plain" }), new File(["b"], "b"));
  await waitFor(() => expect(backend.send).toHaveBeenCalledWith("drive:commitUpload", { drive: "personal", path: "docs/b", key: "k" }));
  expect(backend.send).toHaveBeenCalledWith("drive:generateUploadUrl", { drive: "personal", path: "docs/a.txt", sizeBytes: 1 });
  expect(put.mock.calls.map(([, init]) => init?.headers)).toEqual([{ "Content-Type": "text/plain" }, { "Content-Type": "application/octet-stream" }]);
  await waitFor(() => expect(button("Upload").disabled).toBe(false));
});

it("refuses a set of files that is too big", async () => {
  choose(new File(["x".repeat(60)], "a"), new File(["x".repeat(60)], "b"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Each upload supports up to 100 B total. Split bigger sets into several uploads."));
  expect(backend.send).not.toHaveBeenCalled();
});

it("follows a thread's link in the app, and leaves other clicks to the browser", () => {
  fireEvent.click(button("History"));
  const link = screen.getByRole<HTMLAnchorElement>("link", { name: "Fix it" });
  expect(link.getAttribute("href")).toBe("/project/p1/thread/t1");
  link.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(link, { metaKey: true });
  expect(backend.push).not.toHaveBeenCalled();
  fireEvent.click(link);
  expect(backend.push).toHaveBeenCalledWith("/project/p1/thread/t1");
});
