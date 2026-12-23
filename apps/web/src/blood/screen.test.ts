// @vitest-environment jsdom

import { readFileSync } from "node:fs";

import { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { ConvexError, type Value } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { BloodModule } from "./module";
import { BloodScreenHost, type Asks, type Facts } from "./screen";

const SAVED = { commitStyle: "repository", commitInstructions: "", branchNaming: "static", branchInstructions: "", sidebarPages: ["pulls"] };

let module: BloodModule;
let root: HTMLElement;
let convex: ConvexReactClient;
let result: Value | undefined;
let update: () => void;
const stop = vi.fn();
const mutation = vi.fn<(name: string, args: unknown) => Promise<null>>();
const onFailure = vi.fn<(error: Error) => void>();
const onParts = vi.fn<(parts: ReadonlyMap<string, Element>) => void>();

function publish(next: Value) {
  result = next;
  update();
}

function open(name = "settings.git", facts: Facts = {}, asks: Asks = {}) {
  return new BloodScreenHost(name, root, module, { convex, facts, asks, onParts, onFailure });
}

function press(label: string) {
  const found = [...root.querySelectorAll("button")].find((button) => (button.getAttribute("aria-label") ?? button.textContent) === label);
  if (!found) throw new Error(`No button called ${label}`);
  found.click();
}

function field(label: string) {
  const found = root.querySelector(`[aria-label="${label}"]`);
  if (!(found instanceof HTMLSelectElement)) throw new Error(`No list called ${label}`);
  return found;
}

function change(element: HTMLSelectElement | HTMLTextAreaElement, value: string) {
  element.value = value;
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

beforeEach(async () => {
  const { instance } = await WebAssembly.instantiate(readFileSync("src/blood/app.wasm"));
  module = new BloodModule(instance.exports);
  root = document.body.appendChild(document.createElement("div"));
  result = undefined;
  mutation.mockResolvedValue(null);
  convex = new ConvexReactClient("https://kael-test.convex.cloud", { expectAuth: true });
  vi.spyOn(convex, "watchQuery").mockImplementation(() => ({
    localQueryResult: () => result,
    onUpdate: (callback: () => void) => {
      update = callback;
      return stop;
    },
    journal: () => undefined,
  }));
  vi.spyOn(convex, "mutation").mockImplementation((...[reference, args, options]) => {
    expect(options?.optimisticUpdate).toBeTypeOf("function");
    return mutation(getFunctionName(reference), args);
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  document.body.replaceChildren();
  await convex.close();
});

describe("BloodScreenHost", () => {
  it("keeps the lists off until the preferences arrive, then shows them", () => {
    open();
    expect(field("Commit and pull request writing").disabled).toBe(true);
    publish({ ...SAVED, commitStyle: "conventional" });
    expect(field("Commit and pull request writing").disabled).toBe(false);
    expect(field("Commit and pull request writing").value).toBe("conventional");
    expect(root.textContent).toContain("Conventional Commit prefixes");
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("saves a choice, and shows the old one until it is saved", () => {
    open();
    publish(SAVED);
    change(field("Worktree branch naming"), "semantic");
    expect(mutation).toHaveBeenCalledWith("userSettings:setPreferences", { branchNaming: "semantic" });
    expect(field("Worktree branch naming").value).toBe("static");
    publish({ ...SAVED, branchNaming: "semantic" });
    expect(field("Worktree branch naming").value).toBe("semantic");
  });

  it("saves instructions as they were typed", () => {
    open();
    publish({ ...SAVED, commitStyle: "custom" });
    const text = "Use \"ABC-1\":\n\t<b>é 🚀</b> \\ $name";
    const area = root.querySelector("textarea");
    if (!area) throw new Error("No instructions");
    change(area, text);
    expect(mutation).toHaveBeenCalledWith("userSettings:setPreferences", { commitInstructions: text });
    publish({ ...SAVED, commitStyle: "custom", commitInstructions: text });
    expect(root.querySelector("textarea")).toBe(area);
    expect(area.value).toBe(text);
    expect(root.querySelector("b")).toBeNull();
  });

  it("resets a choice and removes the button", () => {
    open();
    publish({ ...SAVED, branchNaming: "custom" });
    root.querySelector<HTMLElement>('[aria-label="Reset worktree branch naming to default"]')?.click();
    expect(mutation).toHaveBeenCalledWith("userSettings:setPreferences", { branchNaming: "static" });
    publish(SAVED);
    expect(root.querySelector("button")).toBeNull();
    expect(root.querySelector("textarea")).toBeNull();
  });

  it("says when a save fails", async () => {
    open();
    publish(SAVED);
    mutation.mockRejectedValueOnce(new Error("offline"));
    change(field("Commit and pull request writing"), "custom");
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Could not save that setting. Try again."));
  });

  it("keeps working when the backend knows a choice it does not", () => {
    open();
    publish({ ...SAVED, commitStyle: "haiku" });
    expect(onFailure).not.toHaveBeenCalled();
    change(field("Commit and pull request writing"), "custom");
    expect(mutation).toHaveBeenLastCalledWith("userSettings:setPreferences", { commitStyle: "custom" });
  });

  it("leaves the keys pressed in a screen inside it alone", () => {
    result = SAVED;
    open("settings.window", { tab: "general" });
    root = document.createElement("div");
    onParts.mock.lastCall?.[0].get("panel")?.append(root);
    open("settings.general");
    const button = root.querySelector<HTMLElement>('[aria-haspopup="menu"]');
    if (!button) throw new Error("No menu");
    const clicked = vi.fn();
    button.addEventListener("click", clicked);
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(clicked).toHaveBeenCalledOnce();
  });

  it("empties the page and stops listening when it closes", () => {
    const host = open();
    publish(SAVED);
    host.close();
    expect(root.childNodes).toHaveLength(0);
    expect(stop).toHaveBeenCalledOnce();
    publish({ ...SAVED, commitStyle: "custom" });
    expect(root.childNodes).toHaveLength(0);
  });
});

describe("the General screen", () => {
  const GENERAL = {
    sidebarPages: ["pulls"], sidebarPagesAtTop: false, scrollMessagesToTop: true,
    enterBehavior: "steer", modEnterBehavior: "interrupt", altEnterBehavior: "queue",
  };
  const facts = { user: { name: "Ada", email: "ada@example.com" }, alerts: { enabled: false, permission: "default" } };
  const request = vi.fn<typeof fetch>();
  const asked = vi.fn<(what: string, value: string) => void>();
  const asks = {
    alerts: (value: string) => asked("alerts", value),
    signOut: (value: string) => asked("signOut", value),
    leave: (value: string) => asked("leave", value),
  };

  beforeEach(() => {
    vi.stubGlobal("fetch", request);
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) { this.open = false; });
  });

  afterEach(() => vi.unstubAllGlobals());

  function confirmation() {
    const input = root.querySelector("dialog input");
    if (!(input instanceof HTMLInputElement)) throw new Error("The question is not open");
    return input;
  }

  function type(value: string) {
    confirmation().value = value;
    confirmation().dispatchEvent(new Event("input", { bubbles: true }));
  }

  function submit() {
    root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  }

  it("shows who is signed in and follows the browser's permission", () => {
    const host = open("settings.general", facts, asks);
    publish(GENERAL);
    expect(root.textContent).toContain("ada@example.com");
    press("Notify me in this browser");
    expect(asked).toHaveBeenCalledWith("alerts", "on");
    host.update({ convex, asks, onParts, onFailure, facts: { ...facts, alerts: { enabled: false, permission: "denied" } } });
    expect(root.textContent).toContain("This browser blocks notifications from Kael.");
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("saves a sidebar page and a switch", () => {
    open("settings.general", facts, asks);
    publish(GENERAL);
    const [pulls, drive] = root.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]');
    expect([pulls?.ariaChecked, drive?.ariaChecked]).toEqual(["true", "false"]);
    drive?.click();
    expect(mutation).toHaveBeenLastCalledWith("userSettings:setPreferences", { sidebarPages: ["pulls", "drive"] });
    press("Pages at top");
    expect(mutation).toHaveBeenLastCalledWith("userSettings:setPreferences", { sidebarPagesAtTop: true });
  });

  it("deletes the account once its phrase is typed, then leaves", async () => {
    request.mockResolvedValue(Response.json({}));
    open("settings.general", facts, asks);
    publish(GENERAL);
    press("Delete account");
    expect(root.querySelector("dialog")?.open).toBe(true);
    type("delete");
    submit();
    expect(request).not.toHaveBeenCalled();
    type("delete my account");
    submit();
    expect(request).toHaveBeenCalledWith("/api/account", {
      method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmation: "delete my account" }),
    });
    expect(confirmation().disabled).toBe(true);
    await vi.waitFor(() => expect(asked).toHaveBeenCalledWith("leave", "/"));
  });

  it("keeps Escape from closing what the screen is in while the question is open", () => {
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    open("settings.general", facts, asks);
    publish(GENERAL);
    press("Delete account");
    confirmation().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(outside).not.toHaveBeenCalled();
    confirmation().dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(outside).toHaveBeenCalledOnce();
    document.removeEventListener("keydown", outside);
  });

  it("keeps the question open and says why when the account is not deleted", async () => {
    request.mockResolvedValue(Response.json({}, { status: 500 }));
    open("settings.general", facts, asks);
    publish(GENERAL);
    press("Delete account");
    type("delete my account");
    submit();
    await vi.waitFor(() => expect(root.querySelector('dialog [role="alert"]')?.textContent).toBe("Could not delete your account. Try again."));
    expect(confirmation().value).toBe("delete my account");
    press("Cancel");
    expect(root.querySelector("dialog")).toBeNull();
  });
});

describe("the Models screen", () => {
  const provider = { id: "openai", label: "OpenAI", url: "https://platform.openai.com/api-keys", hint: "wxyz" };
  const models = { providers: [provider], loading: false, error: "", plan: "connected", device: true, usageUrl: "https://chatgpt.com" };
  const facts = { models, chatgpt: "", limits: { loading: false, windows: [{ label: "5h", remaining: 82.54, resets: "Resets Mon" }] } };
  const request = vi.fn<typeof fetch>();
  const modelsChanged = vi.fn<() => Promise<void>>();
  const copy = vi.fn<(text: string) => Promise<void>>();
  const asks = { modelsChanged, copy };

  beforeEach(() => {
    vi.stubGlobal("fetch", request);
    modelsChanged.mockResolvedValue();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function sent(at: number): unknown {
    const body = request.mock.calls[at]?.[1]?.body;
    return typeof body === "string" ? JSON.parse(body) : undefined;
  }

  it("keeps the old source until the new one is saved", async () => {
    request.mockResolvedValue(Response.json({}));
    const host = open("settings.models", facts, asks);
    expect(root.textContent).toContain("82.5%");
    const [plan, key] = root.querySelectorAll<HTMLInputElement>("input[type=radio]");
    expect([plan?.checked, key?.checked]).toEqual([true, false]);
    key?.click();
    expect([plan?.checked, key?.checked]).toEqual([true, false]);
    expect(sent(0)).toEqual({ source: "key" });
    expect(root.querySelector("fieldset")?.disabled).toBe(true);
    await vi.waitFor(() => expect(root.querySelector("fieldset")?.disabled).toBe(false));
    expect(modelsChanged).toHaveBeenCalledOnce();
    host.update({ convex, asks, onParts, onFailure, facts: { ...facts, models: { ...models, plan: "standby" } } });
    expect([plan?.checked, key?.checked]).toEqual([false, true]);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("signs in with a code, asking until ChatGPT answers", async () => {
    vi.useFakeTimers();
    request
      .mockResolvedValueOnce(Response.json({ id: "c1", userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/device", interval: 5 }))
      .mockResolvedValueOnce(Response.json({ connected: false }))
      .mockResolvedValueOnce(Response.json({ connected: false, confirm: "ada@example.com" }));
    copy.mockRejectedValue(new Error("denied"));
    open("settings.models", { ...facts, models: { ...models, plan: "available" } }, asks);
    root.querySelector<HTMLElement>("[data-oai-siwc-button]")?.closest("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    press("Get sign-in code");
    await vi.advanceTimersByTimeAsync(0);
    expect(root.textContent).toContain("ABCD-1234");
    press("Copy sign-in code");
    await vi.advanceTimersByTimeAsync(0);
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Select the code to copy it manually.");
    await vi.advanceTimersByTimeAsync(4_999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent(1)).toEqual({ action: "poll", id: "c1" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(root.textContent).toContain("Enter the code we sent to ada@example.com to connect it.");
    expect(document.activeElement).toBe(root.querySelector('[aria-label="Email code"]'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(3);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("stops asking once it closes", async () => {
    vi.useFakeTimers();
    request.mockResolvedValue(Response.json({ id: "c1", userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/device", interval: 5 }));
    const host = open("settings.models", { ...facts, models: { ...models, plan: "available" } }, asks);
    root.querySelector<HTMLElement>("[data-oai-siwc-button]")?.closest("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    press("Get sign-in code");
    await vi.advanceTimersByTimeAsync(0);
    host.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledOnce();
  });
});

describe("the Sandboxes screen", () => {
  const provider = { label: "E2B", features: ["Terminal"], note: "", keyUrl: "https://e2b.dev", keyHint: "Open API Keys." };
  const facts = { providers: [{ ...provider, id: "e2b" }, { ...provider, id: "bruny", label: "Bruny" }] };
  const action = vi.fn<(name: string, args: unknown) => Promise<null>>();

  beforeEach(() => {
    vi.spyOn(convex, "action").mockImplementation((...[reference, args]) => action(getFunctionName(reference), args));
  });

  function openWithKey() {
    result = { connected: false, e2b: { connected: true, keyHint: "aGMA" }, bruny: { connected: false }, sandboxBackend: "e2b", sandboxRetentionDays: 7 };
    return open("settings.sandboxes", facts);
  }

  function saveKey(value: string) {
    press("Add key");
    const input = root.querySelector("input");
    if (!input) throw new Error("No key field");
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  }

  it("saves a key and closes its form", async () => {
    action.mockResolvedValue(null);
    openWithKey();
    saveKey(" abx_1 ");
    expect(action).toHaveBeenCalledWith("sandboxKeys:save", { backend: "bruny", apiKey: "abx_1" });
    await vi.waitFor(() => expect(root.querySelector("input")).toBeNull());
    expect(onFailure).not.toHaveBeenCalled();
  });

  it.each([
    ["the provider's reason", new ConvexError({ message: "Bruny rejected this API key." }), "Bruny rejected this API key."],
    ["its own words when there is no reason", new Error(""), "Could not save the Bruny key."],
  ])("keeps the form and shows %s", async (_, error, shown) => {
    action.mockRejectedValue(error);
    openWithKey();
    saveKey("abx_wrong");
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe(shown));
    expect(root.querySelector("input")?.value).toBe("abx_wrong");
  });

  it("moves through a menu with the arrow keys", () => {
    openWithKey();
    const menu = root.querySelector('[role="menu"]');
    const items = [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual(["Replace key", "Remove key"]);
    const key = (name: string) => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
    menu?.dispatchEvent(Object.assign(new Event("toggle"), { newState: "open" }));
    expect(document.activeElement).toBe(items[0]);
    for (const [name, at] of [["ArrowDown", 1], ["ArrowDown", 0], ["ArrowUp", 1], ["Home", 0], ["End", 1]] as const) {
      key(name);
      expect(document.activeElement).toBe(items[at]);
    }
  });
});
