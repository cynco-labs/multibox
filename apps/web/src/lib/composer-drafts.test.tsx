// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { readComposerDraft, useComposerDraft, writeComposerDraft } from "#/lib/composer-drafts";

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const mount = (key = "thread-1", initial = "", unsent = "") => renderHook(() => {
  const [value, setValue] = useState(initial);
  const discard = useComposerDraft(key, value, setValue, unsent);
  return { value, setValue, discard };
}, { wrapper: StrictMode });

describe("composer drafts", () => {
  it("brings back what was typed, per thread, after the composer goes away", () => {
    const first = mount();
    act(() => first.result.current.setValue("Half a thought"));
    first.unmount();
    expect(mount().result.current.value).toBe("Half a thought");
    expect(mount("thread-2").result.current.value).toBe("");
  });

  it("saves while typing and when the page is closed", () => {
    const { result } = mount();
    act(() => result.current.setValue("Typed"));
    act(() => void vi.advanceTimersByTime(300));
    expect(readComposerDraft("thread-1")).toBe("Typed");
    act(() => result.current.setValue("Typed more"));
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(readComposerDraft("thread-1")).toBe("Typed more");
  });

  it("forgets a draft that was sent, and does not write it back on the way out", () => {
    writeComposerDraft("thread-1", "Ship it");
    const sent = mount();
    act(() => sent.result.current.setValue(""));
    sent.unmount();
    expect(readComposerDraft("thread-1")).toBe("");

    const started = mount("new:project-1");
    act(() => started.result.current.setValue("Build a page"));
    act(() => started.result.current.discard());
    started.unmount();
    expect(readComposerDraft("new:project-1")).toBe("");
  });

  it("keeps a message that was submitted but not sent yet, ahead of what is being typed", () => {
    const { result, unmount } = mount("thread-1", "", "Follow up");
    act(() => result.current.setValue("And then"));
    unmount();
    expect(readComposerDraft("thread-1")).toBe("Follow up\n\nAnd then");
  });

  it("does not replace text the composer already has", () => {
    writeComposerDraft("thread-1", "Old draft");
    expect(mount("thread-1", "From a link").result.current.value).toBe("From a link");
  });

  it("keeps the 50 most recent drafts and survives broken storage", () => {
    window.localStorage.setItem("multibox-composer-drafts", "{broken");
    for (let index = 0; index <= 50; index += 1) {
      vi.setSystemTime(index);
      writeComposerDraft(`thread-${index}`, `Draft ${index}`);
    }
    expect(readComposerDraft("thread-0")).toBe("");
    expect(readComposerDraft("thread-50")).toBe("Draft 50");
  });
});
