// @vitest-environment jsdom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const navigate = vi.hoisted(() => vi.fn());
const focused = vi.fn(() => false);
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));

import { type AlertingThread, pageTitle, useThreadAlerts } from "#/lib/thread-alerts";

const shown: Array<{ title: string; body?: string; tag?: string; onclick?: () => void }> = [];
class FakeNotification {
  static permission = "granted";
  onclick?: () => void;
  close = vi.fn();
  constructor(title: string, options: { body?: string; tag?: string }) {
    shown.push(Object.assign(this, { title, body: options.body, tag: options.tag }));
  }
}

const thread = (fields: Partial<AlertingThread> = {}): AlertingThread =>
  ({ threadId: "t1", projectId: "p1", title: "Ship search", ...fields });

beforeEach(() => {
  shown.length = 0;
  navigate.mockClear();
  vi.stubGlobal("Notification", FakeNotification);
  focused.mockReturnValue(false);
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused());
  vi.spyOn(window, "focus").mockImplementation(() => undefined);
  window.localStorage.setItem("multibox-browser-alerts", JSON.stringify({ enabled: true }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mount = (threads: AlertingThread[]) =>
  renderHook((props: { threads: AlertingThread[] }) => useThreadAlerts(props.threads, "t1"), { initialProps: { threads } });

describe("thread alerts", () => {
  it("names the open thread, whether it is working, and how many threads wait for the user", () => {
    expect(pageTitle(undefined, undefined)).toBe("Kael");
    expect(pageTitle([thread()], "t1")).toBe("Ship search · Kael");
    expect(pageTitle([
      thread({ run: { status: "running", runId: "run-1", assistantMessageId: "a1" } }),
      thread({ threadId: "t2", unreadAt: 1 }),
    ], "t1")).toBe("(1) ● Ship search · Kael");
  });

  it("notifies once for an alert that arrives while the window is in the background, and opens its thread", () => {
    const at = Date.now();
    const { rerender } = mount([thread({ alert: { kind: "finished", at: at - 1_000 } })]);
    expect(shown).toEqual([]);
    const failed = [thread({ alert: { kind: "failed", at } })];
    rerender({ threads: failed });
    rerender({ threads: [...failed] });
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ title: "Ship search", body: "Stopped with an error.", tag: "kael-thread-t1" });
    shown[0]?.onclick?.();
    expect(navigate).toHaveBeenCalledWith({ to: "/project/$projectId/thread/$threadId", params: { projectId: "p1", threadId: "t1" } });
  });

  it("stays quiet while the user is looking at Kael, and for old alerts that come back into the list", () => {
    const { rerender } = mount([thread()]);
    rerender({ threads: [thread(), thread({ threadId: "old", alert: { kind: "finished", at: Date.now() - 3_600_000 } })] });
    focused.mockReturnValue(true);
    const seen = { kind: "needs_you" as const, at: Date.now() };
    rerender({ threads: [thread({ alert: seen })] });
    focused.mockReturnValue(false);
    rerender({ threads: [thread({ alert: seen, unreadAt: 1 })] });
    expect(shown).toEqual([]);
  });
});
