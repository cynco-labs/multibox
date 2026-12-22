import { describe, expect, it } from "vite-plus/test";

import { automationRunMetadata, automationRunOf, nextOccurrence } from "./automation";

const at = (iso: string) => new Date(iso).getTime();
const next = (cron: string, timeZone: string, after: string) => {
  const time = nextOccurrence(cron, timeZone, at(after));
  return time === undefined ? undefined : new Date(time).toISOString();
};

describe("nextOccurrence", () => {
  it("reads the schedule in its own time zone, across a clock change", () => {
    expect(next("0 9 * * 1-5", "Asia/Kuala_Lumpur", "2026-10-23T02:00:00Z")).toBe("2026-10-26T01:00:00.000Z");
    expect(next("0 9 * * *", "Europe/Berlin", "2026-10-24T08:00:00Z")).toBe("2026-10-25T08:00:00.000Z");
  });

  it("never returns the time it was given, so one occurrence cannot fire twice", () => {
    expect(next("0 9 * * *", "UTC", "2026-10-24T09:00:00Z")).toBe("2026-10-25T09:00:00.000Z");
  });

  it("refuses what it cannot run: bad fields, seconds, unknown time zones and dates that never come", () => {
    expect(next("every day", "UTC", "2026-10-24T09:00:00Z")).toBeUndefined();
    expect(next("0 0 9 * * *", "UTC", "2026-10-24T09:00:00Z")).toBeUndefined();
    expect(next("0 9 * * *", "Mars/Base", "2026-10-24T09:00:00Z")).toBeUndefined();
    expect(next("0 0 30 2 *", "UTC", "2026-10-24T09:00:00Z")).toBeUndefined();
  });
});

describe("automationRunOf", () => {
  it("reads back its own metadata and nothing else", () => {
    const run = { automationId: "a1", runId: "r1", name: "Triage" };
    expect(automationRunOf(automationRunMetadata(run))).toEqual(run);
    expect(automationRunOf({ automation: { automationId: "a1" } })).toBeUndefined();
    expect(automationRunOf(undefined)).toBeUndefined();
  });
});
