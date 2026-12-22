import { describe, expect, it } from "vite-plus/test";

import { githubAutomationEvent } from "./automation-events";

const origin = { repository: { id: 7, full_name: "Acme/App" }, sender: { login: "alice" } };
const pull = {
  number: 12, title: "Fix login", html_url: "https://github.com/acme/app/pull/12", body: "Details", draft: true,
  head: { ref: "fix-login", sha: "abc" }, base: { ref: "main" },
};
const read = (event: string, payload: object) => githubAutomationEvent(event, JSON.stringify({ ...origin, ...payload }));

describe("githubAutomationEvent", () => {
  it("reads an opened pull request, and keeps its text out of the summary", () => {
    const event = read("pull_request", { action: "opened", pull_request: pull });
    expect(event).toMatchObject({
      match: { repository: "Acme/App", repositoryId: 7, event: "pull_request_opened", branch: "fix-login" },
      actor: "alice",
      summary: "Pull request #12 opened",
    });
    expect(event?.context).toContain("Pull request: #12 (draft)");
    expect(event?.context).toContain("Title: Fix login\nDescription:\nDetails");
    expect(read("pull_request", { action: "opened", pull_request: { ...pull, body: null } })?.context).toContain("Description:\nNone");
  });

  it("reads a branch push and lists its last commits", () => {
    const commits = Array.from({ length: 25 }, (_, index) => ({ id: `${index}`.padStart(40, "0"), message: `Change ${index}\n\nMore` }));
    const event = read("push", { ref: "refs/heads/release/1", after: "def", compare: "https://github.com/acme/app/compare/a...b", commits });
    expect(event).toMatchObject({ match: { event: "push", branch: "release/1" }, summary: "Push to release/1" });
    expect(event?.context).toContain("Commits (the last 20 of 25):");
    expect(event?.context).toContain("Change 24");
    expect(event?.context).not.toContain("Change 4\n");
    expect(event?.context).not.toContain("More");
  });

  it("ignores everything else", () => {
    expect(read("pull_request", { action: "synchronize", pull_request: pull })).toBeUndefined();
    expect(read("push", { ref: "refs/tags/v1", after: "def", compare: "x" })).toBeUndefined();
    expect(read("push", { ref: "refs/heads/main", after: "0", compare: "x", deleted: true })).toBeUndefined();
    expect(read("issues", { action: "opened" })).toBeUndefined();
    expect(githubAutomationEvent("push", "not json")).toBeUndefined();
  });
});
