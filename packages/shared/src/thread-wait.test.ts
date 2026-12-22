import { describe, expect, it } from "vite-plus/test";

import { isWaitDue, waitDetail, waitWakeMetadata, waitWakeOf } from "./thread-wait";

const timer = { waitId: "w1", note: "Check the deploy", startedAt: 0, dueAt: 1_000 };
const build = { ...timer, waitId: "w2", process: { name: "build", sandboxId: "s1" } };

describe("thread waits", () => {
  it("is due at its time, or as soon as its process ends", () => {
    expect(isWaitDue(timer, 999)).toBe(false);
    expect(isWaitDue(timer, 1_000)).toBe(true);
    expect(isWaitDue(build, 999)).toBe(false);
    expect(isWaitDue({ ...build, process: { ...build.process, ended: { at: 5 } } }, 10)).toBe(true);
  });

  it("names what the thread waits for", () => {
    expect(waitDetail(timer, 0)).toMatch(/^Until /);
    expect(waitDetail(build, 0)).toMatch(/^build to finish, until /);
    expect(waitDetail(timer, 2_000)).toBe("Resuming");
  });

  it("reads back the waits a wake message carries, and nothing from other messages", () => {
    expect(waitWakeOf(waitWakeMetadata([timer, build]))).toEqual(["w1", "w2"]);
    expect(waitWakeOf({ wait: { waitIds: ["w1", 2] } })).toEqual(["w1"]);
    expect(waitWakeOf(undefined)).toBeUndefined();
    expect(waitWakeOf({ subagent: { kind: "report" } })).toBeUndefined();
  });
});
