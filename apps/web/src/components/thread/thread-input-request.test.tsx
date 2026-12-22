// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ThreadInputRequest } from "./thread-input-request";

afterEach(cleanup);

const database = { question: "Which database?", options: [{ label: "Postgres", description: "Runs anywhere" }, { label: "SQLite" }] };
const migrate = { question: "Migrate now?", options: [{ label: "Yes" }, { label: "Later" }] };

function show(questions = [database]) {
  const onAnswer = vi.fn();
  const onDismiss = vi.fn();
  render(<ThreadInputRequest request={{ questions }} disabled={false} onAnswer={onAnswer} onDismiss={onDismiss} />);
  return { onAnswer, onDismiss };
}

const press = (key: string, extra: Record<string, unknown> = {}) => fireEvent.keyDown(document.activeElement!, { key, ...extra });

describe("ThreadInputRequest", () => {
  it("is answered from the keyboard: arrows move, Enter sends the focused option", () => {
    const { onAnswer } = show();
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /Postgres/ }));
    press("ArrowDown");
    press("Enter");
    expect(onAnswer).toHaveBeenCalledWith("> Which database?\n\nSQLite");
  });

  it("goes through several questions and sends the answers together", () => {
    const { onAnswer } = show([database, migrate]);
    press("1");
    expect(screen.getByRole("radio", { name: /Postgres/ }).getAttribute("aria-checked")).toBe("true");
    press("Enter");
    expect(screen.getByText("Migrate now?")).toBeTruthy();
    expect(onAnswer).not.toHaveBeenCalled();
    press("2");
    press("Enter");
    expect(onAnswer).toHaveBeenCalledWith("> Which database?\n\nPostgres\n\n> Migrate now?\n\nLater");
  });

  it("sends the answers given so far with Ctrl or Cmd and Enter", () => {
    const { onAnswer } = show([database, migrate]);
    press("Enter");
    press("Enter", { metaKey: true });
    expect(onAnswer).toHaveBeenCalledWith("> Which database?\n\nPostgres\n\n> Migrate now?\n\nNo answer.");
  });

  it("takes a typed answer, digits included, over a picked option", () => {
    const { onAnswer } = show();
    press("1");
    const own = screen.getByLabelText("Your own answer");
    own.focus();
    press("2");
    expect(screen.getByRole("radio", { name: /SQLite/ }).getAttribute("aria-checked")).toBe("false");
    fireEvent.change(own, { target: { value: "MySQL 8" } });
    press("Enter");
    expect(onAnswer).toHaveBeenCalledWith("> Which database?\n\nMySQL 8");
  });

  it("does not send an empty answer, and can be dismissed", () => {
    const { onAnswer, onDismiss } = show();
    screen.getByLabelText("Your own answer").focus();
    press("Enter");
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Dismiss the question"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("leaves the focus alone while the user types somewhere else", () => {
    const field = document.body.appendChild(document.createElement("textarea"));
    field.focus();
    show();
    expect(document.activeElement).toBe(field);
    field.remove();
  });
});
