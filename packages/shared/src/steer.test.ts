import type { UIMessage } from "ai";
import { describe, expect, it } from "vite-plus/test";

import { isSteerPart, splitAtSteers, STEER_PART } from "./steer";

type Parts = UIMessage["parts"];

const said = (text: string) => ({ type: "text", text }) as const;
const steer = (id: string, text = `Do ${id}`) => ({ type: STEER_PART, data: { id, text, files: [] } }) as const;
const step = { type: "step-start" } as const;

describe("splitAtSteers", () => {
  it("shows each steer message where the agent received it, and keeps the message's own id on the end of the reply", () => {
    const parts: Parts = [step, said("Looking."), steer("a"), step, said("Changed."), steer("b"), step, said("Done.")];
    expect(splitAtSteers("reply", parts)).toEqual([
      { id: "reply:before-a", role: "assistant", parts: [step, said("Looking.")] },
      { id: "a", role: "user", parts: [said("Do a")] },
      { id: "reply:before-b", role: "assistant", parts: [step, said("Changed.")] },
      { id: "b", role: "user", parts: [said("Do b")] },
      { id: "reply", role: "assistant", parts: [step, said("Done.")] },
    ]);
  });

  it("adds no empty replies between steer messages that arrived together, and keeps the one still to come", () => {
    expect(splitAtSteers("reply", [steer("a"), steer("b")]).map(({ id }) => id)).toEqual(["a", "b", "reply"]);
  });
});

describe("isSteerPart", () => {
  it("rejects a part in a shape it does not know", () => {
    expect(isSteerPart(steer("a"))).toBe(true);
    expect(isSteerPart({ type: STEER_PART })).toBe(false);
    const wrong = { type: STEER_PART, data: { id: 1, text: "x", files: [] } };
    expect(isSteerPart(wrong)).toBe(false);
  });
});
