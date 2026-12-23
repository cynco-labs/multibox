// @vitest-environment jsdom

import { readFileSync } from "node:fs";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { OptimisticUpdate } from "convex/browser";
import { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { SettingsAppearance } from "./settings-appearance";

const backend = vi.hoisted(() => ({
  client: undefined as unknown,
  wallpaper: {} as { key?: string; url?: string },
  setTheme: vi.fn(),
  add: vi.fn(async () => null),
  upload: vi.fn(async (_file: File, _options: { onProgress: (sent: { loaded: number; total: number }) => void }) => "new"),
}));

vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useConvex: () => backend.client,
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => backend.add,
}));
vi.mock("@convex-dev/r2/react", () => ({ useUploadFile: () => backend.upload }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "dark", resolvedTheme: "dark", setTheme: backend.setTheme }) }));
vi.mock("#/lib/wallpaper", () => ({ useWallpaper: () => ({ effect: "none", missing: false, ...backend.wallpaper }) }));
vi.mock("#/components/ai-elements/pierre-diff-view", async (original) => ({
  ...(await original<typeof import("#/components/ai-elements/pierre-diff-view")>()),
  PierreDiffView: ({ diffStyle }: { diffStyle: string }) => <p>{`A ${diffStyle} diff`}</p>,
}));
vi.mock("#/blood/module", async (original) => {
  const actual = await original<typeof import("#/blood/module")>();
  return {
    ...actual,
    bloodModule: async () => new actual.BloodModule((await WebAssembly.instantiate(readFileSync("src/blood/app.wasm"))).instance.exports),
  };
});

type Settings = { wallpaperKeys: string[]; activeWallpaperKey: string | null; wallpaperEffect: string };

const mutation = vi.fn<(name: string, args: unknown) => Promise<null>>();
const listeners = new Set<() => void>();
let client: ConvexReactClient;
let settings: Settings;

function publish(next: Settings) {
  settings = next;
  for (const listener of listeners) listener();
}

function radio(name: string) {
  return screen.getByRole<HTMLInputElement>("radio", { name });
}

async function open() {
  const view = render(<SettingsAppearance />);
  await screen.findByRole("radiogroup", { name: "Mode" });
  return view;
}

function choose(file: File) {
  const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
    Object.defineProperty(this, "files", { value: [file] });
    this.dispatchEvent(new Event("change"));
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));
  click.mockRestore();
}

beforeEach(() => {
  settings = { wallpaperKeys: ["hills", "sea"], activeWallpaperKey: null, wallpaperEffect: "none" };
  backend.wallpaper = {};
  mutation.mockResolvedValue(null);
  client = new ConvexReactClient("https://kael-test.convex.cloud", { expectAuth: true });
  backend.client = client;
  vi.spyOn(client, "watchQuery").mockImplementation((query, ...[args]) => ({
    localQueryResult: () => (getFunctionName(query) === "wallpapers:url" ? `https://r2.test/${String(args?.key)}` : settings),
    onUpdate: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    journal: () => undefined,
  }));
  vi.spyOn(client, "mutation").mockImplementation((reference, ...[args, options]) => {
    const update: OptimisticUpdate<Record<string, Value>> | undefined = options?.optimisticUpdate;
    update?.({
      getQuery: () => settings,
      getAllQueries: () => [],
      setQuery: (_query: unknown, _args: unknown, next: Settings) => publish(next),
    }, args ?? {});
    return mutation(getFunctionName(reference), args);
  });
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  listeners.clear();
  localStorage.clear();
  await client.close();
});

it("changes the mode and the theme", async () => {
  await open();
  expect(radio("Dark").checked).toBe(true);
  fireEvent.click(radio("Light"));
  expect(backend.setTheme).toHaveBeenCalledWith("light");
  expect(radio("Dark").checked).toBe(true);
  fireEvent.click(radio("Nord"));
  await waitFor(() => expect(radio("Nord").checked).toBe(true));
  expect(document.documentElement.dataset.palette).toBe("nord");
  expect(screen.getByText("Your own colors for Nord in dark mode.")).toBeTruthy();
});

it("takes a color as it is usually typed, and puts back what is not one", async () => {
  await open();
  const hex = screen.getByRole<HTMLInputElement>("textbox", { name: "Accent hex" });
  fireEvent.change(hex, { target: { value: "ABC" } });
  await waitFor(() => expect(hex.value).toBe("#aabbcc"));
  expect(screen.getByLabelText<HTMLInputElement>("Accent color").value).toBe("#aabbcc");
  fireEvent.change(hex, { target: { value: "blue" } });
  expect(hex.value).toBe("#aabbcc");
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Reset" })).toBeNull());
  expect(hex.value).not.toBe("#aabbcc");
});

it("changes how code looks, down to the sample", async () => {
  await open();
  const code = within(screen.getByRole("region", { name: "Code" }));
  expect(code.getByText("A unified diff")).toBeTruthy();
  fireEvent.change(code.getByRole("combobox", { name: "Diff view" }), { target: { value: "split" } });
  await waitFor(() => expect(code.getByText("A split diff")).toBeTruthy());
  fireEvent.change(code.getByRole("combobox", { name: "Code text size" }), { target: { value: "large" } });
  await waitFor(() => expect(document.documentElement.style.getPropertyValue("--code-text-size")).toBe("14px"));
  const hidden = code.getByRole("button", { name: "Hidden in pull requests" });
  const before = hidden.textContent;
  fireEvent.click(code.getByText("Generated", { selector: "[role=menuitemcheckbox]" }));
  await waitFor(() => expect(hidden.textContent).not.toBe(before));
});

it("shows a chosen wallpaper at once, and its preview only while there is one", async () => {
  backend.wallpaper = { key: "sea", url: "https://r2.test/sea" };
  const view = await open();
  const previews = () => view.container.querySelectorAll(".wallpaper-image").length;
  expect(previews()).toBe(0);
  fireEvent.click(radio("Wallpaper 2"));
  expect(mutation).toHaveBeenCalledWith("wallpapers:select", { key: "sea" });
  await waitFor(() => expect(previews()).toBe(1));
  expect(radio("Wallpaper 2").checked).toBe(true);
  fireEvent.click(radio("None"));
  expect(mutation).toHaveBeenLastCalledWith("wallpapers:select", { key: null });
  await waitFor(() => expect(previews()).toBe(0));
  view.unmount();
});

it("says why a wallpaper could not be deleted", async () => {
  await open();
  mutation.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Delete Wallpaper 1" }));
  expect(mutation).toHaveBeenCalledWith("wallpapers:remove", { key: "hills" });
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("offline"));
});

it("uploads an image, showing how far it is", async () => {
  let finish = (_key: string) => {};
  backend.upload.mockImplementationOnce((_file, { onProgress }) => {
    onProgress({ loaded: 42, total: 100 });
    return new Promise((resolve) => { finish = resolve; });
  });
  await open();
  choose(new File(["x"], "hills.png", { type: "image/png" }));
  const button = await screen.findByRole<HTMLButtonElement>("button", { name: "Uploading 42%" });
  expect(button.disabled).toBe(true);
  finish("new");
  await screen.findByRole("button", { name: "Upload" });
  expect(backend.add).toHaveBeenCalledWith({ key: "new" });
});

it("refuses a file that is not an image", async () => {
  await open();
  choose(new File(["x"], "notes.txt", { type: "text/plain" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Choose a PNG, JPEG, WebP, AVIF or GIF image."));
  expect(backend.upload).not.toHaveBeenCalled();
});
