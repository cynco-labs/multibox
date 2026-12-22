import { describe, expect, it } from "vite-plus/test";

import { createGeneratedFeatureBranch, createThreadFeatureBranch, isTemporaryThreadFeatureBranch } from "./threadWorktree";

describe("createGeneratedFeatureBranch", () => {
  it("always starts static branches with kael/", () => {
    expect(createGeneratedFeatureBranch("faster dashboard", "static")).toBe("kael/faster-dashboard");
    expect(createGeneratedFeatureBranch("feat/add search", "static")).toBe("kael/add-search");
    expect(createGeneratedFeatureBranch("refs/heads/kael/Login Timeout", "static")).toBe("kael/login-timeout");
    expect(createGeneratedFeatureBranch("multibox/Login Timeout", "static")).toBe("kael/login-timeout");
  });

  it("keeps a known semantic prefix and falls back to feat/ for anything else", () => {
    expect(createGeneratedFeatureBranch("fix/login timeout", "semantic")).toBe("fix/login-timeout");
    expect(createGeneratedFeatureBranch("Refactor/Auth", "semantic")).toBe("refactor/auth");
    expect(createGeneratedFeatureBranch("add search", "semantic")).toBe("feat/add-search");
  });

  it("keeps the shape a custom instruction asked for while making every part a valid ref", () => {
    expect(createGeneratedFeatureBranch("ABC-123/Login timeout", "custom")).toBe("abc-123/login-timeout");
    expect(createGeneratedFeatureBranch("team/web/fix: crash!", "custom")).toBe("team/web/fix-crash");
    expect(createGeneratedFeatureBranch("login timeout", "custom")).toBe("login-timeout");
    expect(createGeneratedFeatureBranch("/// ..", "custom")).toBe("kael/project-changes");
  });

  it("stays within Git's branch length limit", () => {
    const long = "word ".repeat(60);
    for (const naming of ["static", "semantic", "custom"] as const) {
      expect(createGeneratedFeatureBranch(long, naming).length).toBeLessThanOrEqual(120);
    }
  });
});

describe("isTemporaryThreadFeatureBranch", () => {
  it("knows the first branch of a thread, also one created before branches started with kael/", () => {
    const branch = createThreadFeatureBranch("New thread", "thread-abc123");
    expect(branch).toBe("kael/new-thread-abc123");
    expect(isTemporaryThreadFeatureBranch(branch, "thread-abc123")).toBe(true);
    expect(isTemporaryThreadFeatureBranch("multibox/new-thread-abc123", "thread-abc123")).toBe(true);
    expect(isTemporaryThreadFeatureBranch("kael/faster-dashboard", "thread-abc123")).toBe(false);
  });
});
