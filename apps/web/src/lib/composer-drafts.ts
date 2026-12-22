import { Predicate } from "effect";
import { useCallback, useEffect, useRef } from "react";

import { useLatestRef } from "#/lib/use-latest-ref";

const STORAGE_KEY = "multibox-composer-drafts";
const MAX_DRAFTS = 50;
const SAVE_DELAY_MS = 250;

type Draft = { text: string; updatedAt: number };

export const newThreadDraftKey = (projectId: string) => `new:${projectId}`;

function readDrafts(): Record<string, Draft> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!Predicate.isObject(stored)) return {};
    return Object.fromEntries(Object.entries(stored).flatMap(([key, draft]: [string, unknown]) =>
      Predicate.isObject(draft) && Predicate.isString(draft.text) && Predicate.isNumber(draft.updatedAt)
        ? [[key, { text: draft.text, updatedAt: draft.updatedAt }] as const]
        : []));
  } catch {
    return {};
  }
}

export function readComposerDraft(key: string) {
  return readDrafts()[key]?.text ?? "";
}

export function writeComposerDraft(key: string, text: string) {
  const { [key]: _previous, ...others } = readDrafts();
  const drafts = text.trim() ? { ...others, [key]: { text, updatedAt: Date.now() } } : others;
  const kept = Object.entries(drafts)
    .sort(([, left], [, right]) => right.updatedAt - left.updatedAt)
    .slice(0, MAX_DRAFTS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {}
}

export function clearComposerDrafts() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {}
}

export function useComposerDraft(key: string, value: string, setValue: (value: string) => void, unsent = "") {
  const latestRef = useLatestRef({ value, setValue, text: [unsent, value].filter((part) => part.trim()).join("\n\n") });
  const savedRef = useRef("");
  const restoringRef = useRef(false);

  const save = useCallback(() => {
    const { text } = latestRef.current;
    if (text === savedRef.current || (restoringRef.current && !text)) return;
    savedRef.current = text;
    writeComposerDraft(key, text);
  }, [key, latestRef]);

  useEffect(() => {
    const draft = readComposerDraft(key);
    savedRef.current = draft;
    if (draft && !latestRef.current.value) {
      restoringRef.current = true;
      latestRef.current.setValue(draft);
    }
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [key, latestRef, save]);

  useEffect(() => {
    if (value) restoringRef.current = false;
    const timer = setTimeout(save, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [save, unsent, value]);

  return useCallback(() => {
    savedRef.current = latestRef.current.text;
    writeComposerDraft(key, "");
  }, [key, latestRef]);
}
