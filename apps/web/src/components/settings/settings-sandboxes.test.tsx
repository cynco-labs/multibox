// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { SandboxProviderSettings } from "./settings-sandboxes";

const mocks = vi.hoisted(() => ({ update: vi.fn(async () => null), sandboxBackend: "bruny" }));

vi.mock("#/lib/user-preferences", () => ({
  useUserPreferences: () => ({ preferences: { sandboxBackend: mocks.sandboxBackend }, loaded: true, update: mocks.update }),
}));

const keys = {
  sail: { connected: false as const },
  boxcompute: { connected: true as const, keyHint: "aGMA", account: "dev@example.com" },
  bruny: { connected: false as const },
  e2b: { connected: false as const },
  daytona: { connected: false as const },
  freestyle: { connected: false as const },
};

function renderProviders(onSaveKey = vi.fn(async () => null)) {
  render(
    <SandboxProviderSettings
      boat={{ connected: true, email: "dev@example.com", login: null, revoked: false } as never}
      keys={keys}
      onDisconnectBoat={async () => null}
      onSaveKey={onSaveKey}
      onRemoveKey={async () => null}
    />,
  );
  return onSaveKey;
}

const row = (name: string) => screen.getByText(name, { selector: "p" }).closest("div.px-4") as HTMLElement;

afterEach(() => {
  cleanup();
  mocks.update.mockClear();
});

describe("SandboxProviderSettings", () => {
  it("lists every provider and marks Boat as the default when the chosen one has no key", () => {
    renderProviders();
    for (const name of ["Boat", "E2B", "Daytona", "Freestyle", "Sail", "BoxCompute", "Bruny"]) expect(row(name)).toBeTruthy();
    expect(within(row("Boat")).getByText("Default")).toBeTruthy();
    expect(within(row("Bruny")).queryByText("Default")).toBeNull();
    expect(within(row("BoxCompute")).getByText("dev@example.com · Key ending in aGMA")).toBeTruthy();
    expect(within(row("Sail")).getByText("Not connected")).toBeTruthy();
  });

  it("saves a pasted key for the provider whose row it was added on, then closes the form", async () => {
    const onSaveKey = renderProviders();
    fireEvent.click(within(row("Bruny")).getByRole("button", { name: "Add key" }));
    fireEvent.change(screen.getByLabelText("Bruny API key"), { target: { value: "  abx_test_key  " } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(onSaveKey).toHaveBeenCalledWith("bruny", "abx_test_key");
    expect(screen.queryByLabelText("Bruny API key")).toBeNull();
  });

  it("keeps the form open and shows the provider's reason when a key is refused", async () => {
    renderProviders(vi.fn(async () => {
      throw new Error("Bruny rejected this API key. Check it in your Bruny dashboard and try again.");
    }));
    fireEvent.click(within(row("Bruny")).getByRole("button", { name: "Add key" }));
    fireEvent.change(screen.getByLabelText("Bruny API key"), { target: { value: "abx_wrong" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(screen.getByRole("alert").textContent).toBe("Bruny rejected this API key. Check it in your Bruny dashboard and try again.");
    expect(screen.getByLabelText("Bruny API key")).toBeTruthy();
  });
});
