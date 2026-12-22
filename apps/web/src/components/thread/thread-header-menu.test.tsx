// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ more: [] as unknown[], fetchJson: vi.fn(async () => ({})) }));

vi.mock("convex/react", () => ({ useQuery: (_query: unknown, args: unknown) => args === "skip" ? undefined : mocks.more }));
vi.mock("#/lib/fetch-json", () => ({ fetchJson: mocks.fetchJson }));
vi.mock("#/lib/thread-git-status-query", () => ({
  resolveThreadBranchLabel: () => "multibox/first",
  useThreadGitStatus: () => ({ data: undefined, error: null, isError: false, isFetching: false, refetch: vi.fn() }),
}));

import { ThreadHeaderMenu } from "./thread-header-menu";

const own = { number: 7, url: "https://github.com/acme/app/pull/7" };

async function openMenu(thread: Parameters<typeof ThreadHeaderMenu>[0]["thread"]) {
  render(
    <ThreadHeaderMenu
      projectId="project-1"
      threadId="thread-1"
      thread={thread}
      title="Two changes"
      expectedBranch="multibox/first"
      gitStatusEnabled
      changesOpen={false}
      onChangesOpenChange={() => undefined}
    />,
  );
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Thread menu" })); });
}

beforeEach(() => {
  mocks.fetchJson.mockClear();
  mocks.more = [
    { number: 9, url: "u9", title: "Second change", branch: "feat/second", state: "open", pullRequestKey: "acme/app#9", autopilot: { enabled: true, needsUser: "Stuck" } },
    { number: 8, url: "u8", branch: "feat/done", state: "merged", pullRequestKey: "acme/app#8", autopilot: { enabled: true } },
  ];
});
afterEach(cleanup);

describe("ThreadHeaderMenu", () => {
  it("keeps the single autopilot switch when the thread has one pull request", async () => {
    await openMenu({ pullRequest: own });
    expect(screen.getByRole("menuitem", { name: "Turn on autopilot" })).toBeTruthy();
    expect(screen.queryByText("Pull requests")).toBeNull();
  });

  it("lists each pull request with its own status, and switches autopilot for the chosen one", async () => {
    await openMenu({ pullRequest: own, morePullRequests: { total: 2 } });
    expect(screen.getAllByRole("menuitem", { name: /^#\d/ }).map((item) => item.textContent)).toEqual([
      "#7multibox/first", "#9Second changeNeeds you", "#8feat/doneMerged",
    ]);
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: /^#9/ })); });
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: /^Turn off autopilot/ })); });
    expect(mocks.fetchJson).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({
      body: JSON.stringify({ action: "set_autopilot", enabled: false, pullRequestKey: "acme/app#9" }),
    }));
  });
});
