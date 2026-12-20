import type { ThreadGitStatus } from "@multibox/backend/convex/lib/gitStatus";
import { describe, expect, it } from "vite-plus/test";

import { resolveThreadBranchLabel } from "./thread-git-status-query";

function status(overrides: Partial<ThreadGitStatus> = {}): ThreadGitStatus {
  return {
    isRepo: true,
    currentBranch: "multibox/new-thread-123",
    detachedHead: false,
    baseBranch: "main",
    hasWorkingTreeChanges: false,
    changedFiles: [],
    changedFilesTruncated: false,
    hasRemote: true,
    hasUpstream: false,
    remoteStatus: "available",
    aheadCount: null,
    behindCount: null,
    aheadOfBaseCount: 0,
    diverged: false,
    localHeadSha: "1234567890",
    kind: "no_upstream",
    checkedAt: 10,
    ...overrides,
  };
}

describe("composer branch label", () => {
  it("shows the renamed worktree branch as soon as Convex invalidates the old status", () => {
    expect(resolveThreadBranchLabel({
      status: status(),
      expectedBranch: "multibox/summarize-latest-changes-2",
      invalidatedAt: 11,
    })).toBe("multibox/summarize-latest-changes-2");
  });

  it("keeps the last verified branch when the refresh fails", () => {
    expect(resolveThreadBranchLabel({
      status: status(),
      expectedBranch: "multibox/summarize-latest-changes-2",
      invalidatedAt: 11,
      readFailed: true,
    })).toBe("multibox/new-thread-123");
  });
});
