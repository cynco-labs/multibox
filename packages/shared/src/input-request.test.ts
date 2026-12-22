import { describe, expect, it } from "vite-plus/test";

import { inputAnswerText } from "./input-request";

const options = [{ label: "Yes" }, { label: "No" }];

describe("inputAnswerText", () => {
  it("carries every question with its answer, and says which ones were left open", () => {
    expect(inputAnswerText(
      [{ question: "Which database?\nIt is hard to change later.", options }, { question: "Drop the old table?", options }],
      [" Postgres ", undefined],
    )).toBe("> Which database?\n> It is hard to change later.\n\nPostgres\n\n> Drop the old table?\n\nNo answer.");
  });
});
