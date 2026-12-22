// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ThreadWaits } from "./thread-waits";

describe("ThreadWaits", () => {
  it("lists what the thread waits for, and stops one wait without the others", () => {
    const onStop = vi.fn();
    const startedAt = Date.now();
    render(<ThreadWaits onStop={onStop} waits={[
      { waitId: "w1", note: "Check the deploy", startedAt, dueAt: startedAt + 600_000 },
      { waitId: "w2", note: "Read the test results", startedAt, dueAt: startedAt + 600_000, process: { name: "tests", sandboxId: "s1" } },
    ]} />);
    expect(screen.getByText("Check the deploy")).toBeTruthy();
    expect(screen.getByText(/^tests to finish, until /)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop waiting: Read the test results" }));
    expect(onStop).toHaveBeenCalledExactlyOnceWith(["w2"]);
  });
});
