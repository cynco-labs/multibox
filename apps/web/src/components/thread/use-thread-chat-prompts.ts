import type { UseChatHelpers } from "@ai-sdk/react";
import { api } from "@kael/backend/convex/_generated/api";
import type { ChatStatus, UIMessage } from "ai";
import { useMutation, useQuery } from "convex/react";
import {
  type Dispatch,
  type FormEvent,
  type RefObject,
  type SetStateAction,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { PromptInputMessage } from "#/components/ai-elements/prompt-input";
import type { PromptImageUploadManager } from "#/components/thread/prompt-image-uploads";
import type { QueuedPrompt } from "#/components/thread/thread-queued-messages";
import { appendDiffPromptContexts, type DiffPromptContext } from "@kael/shared/queued-prompt";
import { reloadForStaleChunk, staleChunkReloadPending } from "#/lib/stale-chunk-reload";
import {
  consumeThreadPromptHandoff,
  readThreadPromptHandoff,
  releaseThreadPromptHandoff,
} from "#/lib/thread-start-navigation";
import type { AgentChatClientInput } from "#/lib/trigger-agent-contract";
import { useLatestRef } from "#/lib/use-latest-ref";

type PromptSendResult = "sent" | "failed" | "superseded";

type SendPrompt = (
  text: string,
  files: PromptInputMessage["files"],
  contexts: DiffPromptContext[],
  accept?: () => boolean,
) => Promise<PromptSendResult>;

function submitIntent(event: FormEvent<HTMLFormElement>) {
  const submitter = (event.nativeEvent as SubmitEvent).submitter;
  return submitter instanceof HTMLElement ? submitter.dataset.composerIntent : undefined;
}


export function useDiffPromptContexts() {
  const [diffPromptContexts, setDiffPromptContexts] = useState<DiffPromptContext[]>([]);
  const addDiffPromptContext = useCallback((context: DiffPromptContext) => {
    setDiffPromptContexts((current) => current.some((item) => item.id === context.id)
      ? current
      : [...current, context]);
  }, []);
  const removeDiffPromptContext = useCallback((id: string) => {
    setDiffPromptContexts((current) => current.filter((context) => context.id !== id));
  }, []);

  return { diffPromptContexts, setDiffPromptContexts, addDiffPromptContext, removeDiffPromptContext };
}

export function usePromptSender({
  disabled,
  serverStreaming,
  status,
  imageUploads,
  clearError,
  sendMessage,
  startNewRun,
  pendingStopRef,
  diffPromptContexts,
  setDiffPromptContexts,
}: {
  disabled: boolean;
  serverStreaming: boolean;
  status: ChatStatus;
  imageUploads: PromptImageUploadManager;
  clearError: UseChatHelpers<UIMessage>["clearError"];
  sendMessage: UseChatHelpers<UIMessage>["sendMessage"];
  startNewRun: (timestamp: number) => void;
  pendingStopRef: RefObject<Promise<void> | null>;
  diffPromptContexts: DiffPromptContext[];
  setDiffPromptContexts: Dispatch<SetStateAction<DiffPromptContext[]>>;
}) {
  const sendingPromptRef = useRef(false);
  const [sendingPrompt, setSendingPrompt] = useState(false);

  const preparePrompt = useCallback(async (
    nextMessage: string,
    files: PromptInputMessage["files"],
    accept: () => boolean,
  ): Promise<PromptSendResult> => {
    if ((!nextMessage && files.length === 0) || disabled || serverStreaming) {
      return "failed";
    }

    if (pendingStopRef.current) {
      await pendingStopRef.current;
    }

    if (status !== "ready" && status !== "error") {
      return "failed";
    }

    const hasFiles = files.length > 0;

    const uploadedFiles = hasFiles ? await imageUploads.resolveMessageImages(files) : [];

    if (uploadedFiles.length === 0 && !nextMessage) {
      return "failed";
    }

    if (!accept()) {
      return "superseded";
    }

    clearError();
    startNewRun(Date.now());
    if (uploadedFiles.length === 0) {
      await sendMessage({ text: nextMessage });
    } else if (nextMessage) {
      await sendMessage({ text: nextMessage, files: uploadedFiles });
    } else {
      await sendMessage({ files: uploadedFiles });
    }
    return "sent";
  }, [clearError, disabled, imageUploads, sendMessage, serverStreaming, startNewRun, status]);

  const sendPrompt = useCallback<SendPrompt>(async (
    text,
    files,
    contexts,
    accept = () => true,
  ) => {
    if (sendingPromptRef.current) return "failed";
    sendingPromptRef.current = true;
    setSendingPrompt(true);
    let accepted = false;

    try {
      return await preparePrompt(appendDiffPromptContexts(text, contexts), files, () => {
        if (!accept()) return false;
        accepted = true;
        const sentContexts = new Set(contexts);
        setDiffPromptContexts((current) => current.filter((context) => !sentContexts.has(context)));
        return true;
      });
    } catch (sendError) {
      if (accepted) throw sendError;
      return "failed";
    } finally {
      sendingPromptRef.current = false;
      setSendingPrompt(false);
    }
  }, [preparePrompt]);

  const submitMessage = useCallback(async (message: string | PromptInputMessage) => {
    const text = typeof message === "string" ? message : message.text;
    const files = typeof message === "string" ? [] : message.files;
    await sendPrompt(text, files, diffPromptContexts);
  }, [diffPromptContexts, sendPrompt]);

  return { sendPrompt, sendingPrompt, submitMessage };
}

export function usePromptQueue({
  threadId,
  currentRunId,
  runIssue,
  clientData,
  imageUploads,
  queuedPrompts,
  setQueuedPrompts,
  steerReaches,
  diffPromptContexts,
  setDiffPromptContexts,
  sendPrompt,
  stopGeneration,
  clearError,
  status,
  busy,
  serverStreaming,
  runActive,
  disabled,
}: {
  threadId: string;
  currentRunId?: string;
  runIssue: boolean;
  clientData: AgentChatClientInput;
  imageUploads: PromptImageUploadManager;
  queuedPrompts: QueuedPrompt[];
  setQueuedPrompts: Dispatch<SetStateAction<QueuedPrompt[]>>;
  steerReaches: "next_step" | "turn_end";
  diffPromptContexts: DiffPromptContext[];
  setDiffPromptContexts: Dispatch<SetStateAction<DiffPromptContext[]>>;
  sendPrompt: SendPrompt;
  stopGeneration: () => void;
  clearError: UseChatHelpers<UIMessage>["clearError"];
  status: ChatStatus;
  busy: boolean;
  serverStreaming: boolean;
  runActive: boolean;
  disabled: boolean;
}) {
  const [pausedPromptId, setPausedPromptId] = useState<string>();
  const queuedPromptsRef = useLatestRef(queuedPrompts);
  const serverStreamingRef = useLatestRef(serverStreaming);
  const stopGenerationRef = useLatestRef(stopGeneration);

  const savedPrompts = useQuery(api.promptQueue.list, { threadId });
  const savePrompt = useMutation(api.promptQueue.enqueue);
  const discardSavedPrompt = useMutation(api.promptQueue.remove);
  const moveSavedPromptToFront = useMutation(api.promptQueue.moveToFront);
  const [savingPromptId, setSavingPromptId] = useState<string>();
  const [refusedPrompt, setRefusedPrompt] = useState<string>();
  const [answered, setAnswered] = useState<{ requestId: string; promptId: string }>();
  const handingOff = !runActive && !runIssue && Boolean(savedPrompts?.some((prompt) => !prompt.error));
  const refusalKey = (prompt: QueuedPrompt) => `${currentRunId ?? "idle"}:${prompt.id}`;

  const prompts = useMemo<QueuedPrompt[]>(() => {
    const saved = (savedPrompts ?? []).map(({ promptId, ...prompt }) => ({ ...prompt, id: promptId, saved: true }));
    const savedIds = new Set(saved.map((prompt) => prompt.id));
    return [...saved, ...queuedPrompts.filter((prompt) => !savedIds.has(prompt.id))];
  }, [queuedPrompts, savedPrompts]);

  const handleComposerSubmit = useCallback((message: PromptInputMessage, event: FormEvent<HTMLFormElement>) => {
    if (!message.text.trim() && message.files.length === 0 && diffPromptContexts.length === 0) {
      return;
    }

    const intent = submitIntent(event);
    const interrupt = intent === "interrupt";
    const prompt = {
      id: crypto.randomUUID(),
      text: message.text,
      files: message.files,
      contexts: diffPromptContexts,
      ...(interrupt && serverStreaming ? { interrupt } : {}),
      ...(intent === "steer" ? { steer: steerReaches } : {}),
    };
    setQueuedPrompts((current) => interrupt ? [prompt, ...current] : [...current, prompt]);
    setDiffPromptContexts([]);
    setPausedPromptId(undefined);
    if (interrupt && busy && !serverStreaming) stopGeneration();
    if (status === "error" && !busy) clearError();
  }, [busy, clearError, diffPromptContexts, serverStreaming, setQueuedPrompts, status, steerReaches, stopGeneration]);

  const removeQueuedPrompt = useCallback((id: string) => {
    setQueuedPrompts((current) => current.filter((prompt) => prompt.id !== id));
  }, [setQueuedPrompts]);

  const sendAnswer = useCallback((requestId: string, text: string) => {
    const promptId = crypto.randomUUID();
    setAnswered({ requestId, promptId });
    setQueuedPrompts((current) => [{ id: promptId, text, files: [], contexts: [], first: true }, ...current]);
    setPausedPromptId(undefined);
    if (status === "error" && !busy) clearError();
  }, [busy, clearError, setQueuedPrompts, status]);

  const takeQueuedPrompt = useCallback(async (prompt: QueuedPrompt) => {
    if (prompt.saved) return await discardSavedPrompt({ threadId, promptId: prompt.id }).catch(() => false);
    removeQueuedPrompt(prompt.id);
    return true;
  }, [discardSavedPrompt, removeQueuedPrompt, threadId]);

  const discardQueuedPrompt = useCallback(async (prompt: QueuedPrompt) => {
    const taken = await takeQueuedPrompt(prompt);
    if (taken) setAnswered((current) => current?.promptId === prompt.id ? undefined : current);
    return taken;
  }, [takeQueuedPrompt]);

  const editQueuedPrompt = useCallback(async (prompt: QueuedPrompt) => {
    if (!(await discardQueuedPrompt(prompt))) return false;
    setDiffPromptContexts((current) => [
      ...prompt.contexts,
      ...current.filter((context) => !prompt.contexts.some((restored) => restored.id === context.id)),
    ]);
    return true;
  }, [discardQueuedPrompt, setDiffPromptContexts]);

  const holdPrompt = useCallback((prompt: QueuedPrompt) => {
    setQueuedPrompts((current) => current.some((item) => item.id === prompt.id) ? current : [prompt, ...current]);
    setPausedPromptId(prompt.id);
  }, [setQueuedPrompts]);

  const dispatchQueuedPrompt = useCallback(async (prompt: QueuedPrompt) => {
    const result = await sendPrompt(prompt.text, prompt.files, prompt.contexts, () => {
      if (serverStreamingRef.current || queuedPromptsRef.current[0]?.id !== prompt.id) return false;
      removeQueuedPrompt(prompt.id);
      return true;
    }).catch(() => "failed" as const);
    if (result === "failed") holdPrompt(prompt);
  }, [holdPrompt, removeQueuedPrompt, sendPrompt]);

  const savePromptToQueue = useCallback(async (prompt: QueuedPrompt, refusal: string) => {
    const { id, text, contexts, interrupt, steer } = prompt;
    const waiting = () => queuedPromptsRef.current.some((item) => item.id === id);
    setSavingPromptId(id);
    try {
      const files = await imageUploads.resolveMessageImages(prompt.files);
      if (!waiting()) return;
      const saved = await savePrompt({ threadId, promptId: id, text, files, contexts, model: clientData, ...(prompt.first || interrupt ? { first: true } : {}), ...(steer ? { steer: true } : {}) });
      if (!waiting()) {
        if (saved) await discardSavedPrompt({ threadId, promptId: id });
        return;
      }
      if (saved) removeQueuedPrompt(id);
      else setRefusedPrompt(refusal);
      if (interrupt) stopGenerationRef.current();
    } catch {
      if (waiting()) setPausedPromptId(id);
    } finally {
      if (interrupt && waiting()) {
        setQueuedPrompts((current) => current.map((item) => item.id === id ? { ...item, interrupt: undefined } : item));
      }
      setSavingPromptId(undefined);
    }
  }, [clientData, discardSavedPrompt, imageUploads, queuedPromptsRef, removeQueuedPrompt, savePrompt, setQueuedPrompts, stopGenerationRef, threadId]);

  const sendQueuedPromptNow = useCallback(async (prompt: QueuedPrompt) => {
    const { id } = prompt;
    if (prompt.saved && (busy || serverStreaming)) {
      if (await moveSavedPromptToFront({ threadId, promptId: id }).catch(() => false)) {
        stopGenerationRef.current();
        return;
      }
    }
    if (prompt.saved && !(await takeQueuedPrompt(prompt))) return;

    setPausedPromptId(undefined);
    setQueuedPrompts((current) => [
      { id, text: prompt.text, files: prompt.files, contexts: prompt.contexts, first: true, ...(serverStreaming ? { interrupt: true } : {}) },
      ...current.filter((item) => item.id !== id),
    ]);
    if (busy) {
      if (!serverStreaming) stopGeneration();
    } else if (status === "error") {
      clearError();
    }
  }, [busy, clearError, takeQueuedPrompt, moveSavedPromptToFront, serverStreaming, setQueuedPrompts, status, stopGeneration, stopGenerationRef, threadId]);

  const nextQueuedPrompt = queuedPrompts[0];
  const nextRefusalKey = nextQueuedPrompt && refusalKey(nextQueuedPrompt);
  const refused = nextRefusalKey !== undefined && nextRefusalKey === refusedPrompt;
  const saveNext = (serverStreaming || handingOff) && !refused;
  useLayoutEffect(() => {
    if (disabled || savingPromptId || !nextQueuedPrompt || !nextRefusalKey || nextQueuedPrompt.id === pausedPromptId) return;
    if (saveNext) {
      void savePromptToQueue(nextQueuedPrompt, nextRefusalKey);
      return;
    }
    if (status !== "ready" || runActive) return;
    void dispatchQueuedPrompt(nextQueuedPrompt);
  }, [disabled, dispatchQueuedPrompt, nextQueuedPrompt, nextRefusalKey, pausedPromptId, runActive, saveNext, savePromptToQueue, savingPromptId, status]);

  const unsentText = useMemo(
    () => queuedPrompts.map((prompt) => appendDiffPromptContexts(prompt.text, prompt.contexts)).filter(Boolean).join("\n\n"),
    [queuedPrompts],
  );

  return {
    prompts,
    unsentText,
    pausedPromptId,
    handingOff,
    held: status === "error" || (runIssue && !runActive && prompts.length > 0),
    answeredRequestId: status === "error" ? undefined : answered?.requestId,
    sendAnswer,
    handleComposerSubmit,
    holdPrompt,
    discardQueuedPrompt,
    editQueuedPrompt,
    sendQueuedPromptNow,
  };
}

export function useInitialPromptAutoSubmit({
  threadId,
  initialPrompt,
  ready,
  messageCount,
  submitMessage,
  holdPrompt,
}: {
  threadId: string;
  initialPrompt?: string;
  ready: boolean;
  messageCount: number;
  submitMessage: (message: string | PromptInputMessage) => Promise<void>;
  holdPrompt: (prompt: QueuedPrompt) => void;
}) {
  const hasAutoSubmittedInitialPromptRef = useRef(false);

  useLayoutEffect(() => {
    if (hasAutoSubmittedInitialPromptRef.current || !ready) {
      return;
    }

    const handoff = readThreadPromptHandoff(threadId);
    const linkedPrompt = initialPrompt ?? "";

    if (!handoff && !linkedPrompt) {
      return;
    }

    hasAutoSubmittedInitialPromptRef.current = true;
    if (messageCount > 0) {
      return;
    }

    if (!handoff) {
      holdPrompt({ id: crypto.randomUUID(), text: linkedPrompt, files: [], contexts: [] });
      return;
    }
    if (!consumeThreadPromptHandoff(threadId)) {
      return;
    }

    submitMessage(handoff.files.length > 0 ? handoff : handoff.text).catch((error: unknown) => {
      reloadForStaleChunk(error);
      if (staleChunkReloadPending()) {
        releaseThreadPromptHandoff(threadId, handoff);
        return;
      }
      holdPrompt({ id: crypto.randomUUID(), text: handoff.text, files: handoff.files, contexts: [] });
    });
  }, [holdPrompt, initialPrompt, messageCount, ready, submitMessage, threadId]);
}
