import { describe, expect, it } from "vite-plus/test";

import { cronOf, emptyForm, formOf, formReady, repeatOf, triggerLine, triggerOf } from "./automation-form";

const now = Date.parse("2026-01-05T08:30:00Z");

describe("schedules in the form", () => {
  it("turns each preset into cron and back", () => {
    for (const cron of ["0 * * * *", "5 7 * * *", "30 9 * * 1-5", "0 18 * * 0", "*/15 8-17 * * 1-5"]) {
      expect(cronOf(repeatOf(cron))).toBe(cron);
    }
    expect(repeatOf("30 9 * * 1-5")).toMatchObject({ repeat: "weekdays", time: "09:30" });
    expect(repeatOf("*/15 8-17 * * 1-5")).toMatchObject({ repeat: "custom" });
  });

  it("describes a trigger in words", () => {
    expect(triggerLine({ type: "schedule", cron: "0 9 * * 1", timeZone: "America/New_York" })).toBe("Every Monday at 09:00, America/New York time");
    expect(triggerLine({ type: "github", event: "push", branch: "main" })).toBe("When main is pushed");
  });
});

describe("the form", () => {
  it("is ready only when the schedule can run", () => {
    const form = { ...emptyForm({ projectId: "p1" }), name: "Triage", prompt: "Look", timeZone: "UTC" };
    expect(formReady(form, now)).toBe(true);
    expect(formReady({ ...form, timeZone: "Nowhere" }, now)).toBe(false);
    expect(formReady({ ...form, repeat: "custom", cron: "0 0 30 2 *" }, now)).toBe(false);
    expect(formReady({ ...form, kind: "push", branch: " " }, now)).toBe(false);
    expect(formReady({ ...form, prompt: " " }, now)).toBe(false);
  });

  it("edits what was saved", () => {
    const saved = { projectId: "p1", name: "Ship", prompt: "Go", target: "one_thread" as const, dailyLimit: 3 };
    for (const trigger of [
      { type: "schedule" as const, cron: "0 9 * * 1", timeZone: "Asia/Tokyo" },
      { type: "github" as const, event: "push" as const, branch: "release" },
      { type: "github" as const, event: "pull_request_opened" as const },
      { type: "webhook" as const },
    ]) {
      const form = formOf({ ...saved, trigger }, "main");
      expect(form).toMatchObject(saved);
      expect(triggerOf(form)).toEqual(trigger);
    }
  });
});
