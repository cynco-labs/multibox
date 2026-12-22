import { assert, describe, it } from "@effect/vitest";
import { Option } from "effect";

import { decodeAlertedThread } from "./alertedThread";

describe("decodeAlertedThread", () => {
  it("reads the thread a notification is about", () => {
    assert.deepStrictEqual(
      decodeAlertedThread({ projectId: "project", threadId: "thread", title: "Fix parser" }),
      Option.some({ projectId: "project", threadId: "thread", title: "Fix parser" }),
    );
  });

  it("ignores notifications that are not about a thread", () => {
    assert.isTrue(Option.isNone(decodeAlertedThread({ projectId: "project" })));
    assert.isTrue(Option.isNone(decodeAlertedThread(undefined)));
  });
});
