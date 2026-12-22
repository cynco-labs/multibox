import { api } from "@kael/backend/convex/_generated/api";
import { DEFAULT_THREAD_TITLE } from "@kael/backend/convex/lib/threadWorktree";
import { userPreferencesFrom } from "@kael/backend/convex/lib/userPreferences";
import { promptFilePart, type PromptFilePart } from "@kael/shared/prompt-file-part";
import { appendDiffPromptContexts } from "@kael/shared/queued-prompt";
import { rateLimitedMessage } from "@kael/shared/rate-limit";
import type { RunStreamError } from "@kael/shared/run-stream";
import { activeRun } from "@kael/shared/thread-run";
import { useUploadFile } from "@convex-dev/r2/react";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { UIMessage } from "ai";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useConvex, useMutation, useQuery } from "convex/react";
import { Cause, Effect, Exit, Option, Schema, Stream, type Fiber } from "effect";
import { FileDiff, MoreHorizontal, X } from "lucide-react-native";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  FlatList,
  InteractionManager,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { threadApi } from "@kael/shared/web-api";
import { GeneratedTitle } from "../api/schemas";
import { WebApi } from "../api/WebApi";
import { ErrorNotice, LoadingState } from "../components/ui";
import { Composer } from "../components/Composer";
import { KeyboardAvoidingScreen } from "../components/KeyboardAvoidingScreen";
import { GitHubIcon } from "../components/GitHubIcon";
import { GitMenu } from "../components/git/GitMenu";
import { GlassSurface } from "../components/GlassSurface";
import type { MenuAnchor } from "../components/MenuSheet";
import { ModelMenu, ReasoningMenu } from "../components/ModelMenu";
import { InputRequestCard } from "../components/thread/InputRequestCard";
import { QueuedMessages, type QueuedPrompt } from "../components/thread/QueuedMessages";
import { ThreadMessage } from "../components/thread/ThreadMessage";
import { ThreadWaits } from "../components/thread/ThreadWaits";
import { useAppTheme } from "../hooks/useAppTheme";
import { useThreadData } from "../hooks/useThreadData";
import { useThreadGitStatus } from "../hooks/useThreadGit";
import { MODEL_ISSUE_COPY, useAgentModelChoice } from "../hooks/useAgentModelChoice";
import { extractDiffEntries } from "../lib/diff";
import { agentRunMessages, startAgentRun } from "../lib/agentStream";
import { reconcileThreadMessages, shouldReconnectAfterStreamError, withSteersInPlace } from "../lib/threadStreamState";
import {
  firstUserMessageForTitle,
  MAX_THREAD_TITLE_ATTEMPTS,
  threadTitleRetryDelayMs,
} from "@kael/shared/thread-title";
import { type ReasoningEffort } from "@kael/backend/convex/lib/projectSettings";
import { formatReasoningEffort } from "@kael/backend/convex/lib/agentModels";
import { newId } from "../lib/newId";
import { useAppRuntime } from "../runtime";
import { ThreadStorage } from "../storage/ThreadStorage";
import type { RootStackParamList } from "../types";
import {
  ConversationToolsModal,
  GitOperationBanner,
  MessageFeed,
  RenameConversationModal,
  ThreadErrorBanner,
} from "./ThreadScreenParts";

type Props = NativeStackScreenProps<RootStackParamList, "Thread">;

type PendingImage = {
  id: string;
  uri: string;
  fileName: string;
  mediaType: string;
};

type Submission = {
  text: string;
  files: PromptFilePart[];
  images: PendingImage[];
  first?: boolean;
};

type OptimisticMessage = {
  messageId: string;
  role: "user";
  parts: UIMessage["parts"];
  createdAt: number;
};

type StreamingAssistantMessage = {
  messageId: string;
  role: "assistant";
  parts: UIMessage["parts"];
  createdAt: number;
};

type AgentStreamStatus = "idle" | "connecting" | "reconnecting" | "streaming";

type AgentStreamHandle = {
  fiber?: Fiber.Fiber<void, RunStreamError>;
  stopped: boolean;
};

type ComposerAttachment = {
  key: string;
  uri: string;
  filename: string;
  source: "pending" | "handoff";
  identity: string;
};

const attachmentKey = (attachment: ComposerAttachment) => attachment.key;

const ComposerAttachmentItem = memo(function ComposerAttachmentItem({
  attachment,
  onRemove,
}: {
  attachment: ComposerAttachment;
  onRemove: (source: ComposerAttachment["source"], identity: string) => void;
}) {
  const theme = useAppTheme();
  const remove = useCallback(
    () => onRemove(attachment.source, attachment.identity),
    [attachment.identity, attachment.source, onRemove],
  );
  return (
    <View style={styles.attachment}>
      <Image source={{ uri: attachment.uri }} style={styles.attachmentImage} />
      <Pressable
        accessibilityLabel={`Remove ${attachment.filename}`}
        onPress={remove}
        style={[styles.removeAttachment, { backgroundColor: theme.code }]}
      >
        <X color={theme.codeInk} size={13} />
      </Pressable>
    </View>
  );
});

type Thread = ReturnType<typeof useThreadData>["thread"];

function initialSubmitPendingFor(messageCount: number, params: Props["route"]["params"]) {
  return messageCount === 0 && Boolean(params.initialPrompt || params.initialFiles?.length);
}

function gitStatusEnabled(thread: Thread, initialSubmitPending: boolean) {
  return Boolean(
    thread?.sandboxRuntimeStatus === "started"
    && !activeRun(thread)
    && !initialSubmitPending
  );
}

function threadModelPreference(thread: Thread) {
  return thread?.agentModel && thread.agentProvider ? {
    modelId: thread.agentModel,
    provider: thread.agentProvider,
    reasoningEffort: thread.agentReasoningEffort,
  } : undefined;
}

function titleAttemptFor(titleGeneration: { threadId: string; attempt: number }, threadId: string) {
  return titleGeneration.threadId === threadId
    ? titleGeneration.attempt
    : 0;
}

function agentActivity({
  thread,
  sending,
  stopping,
  streamStatus,
  pendingRunStartedAt,
  completedStreamRunId,
  stoppedRunIds,
  activeStreamRunId,
  lastRole,
}: {
  thread: Thread;
  sending: boolean;
  stopping: boolean;
  streamStatus: AgentStreamStatus;
  pendingRunStartedAt: number | null;
  completedStreamRunId: string | null;
  stoppedRunIds: Set<string> | null;
  activeStreamRunId: string | null;
  lastRole: string | undefined;
}) {
  const currentRunId = activeRun(thread)?.runId;
  const currentRunCompletedLocally = Boolean(currentRunId && completedStreamRunId === currentRunId);
  const currentRunStoppedLocally = Boolean(currentRunId && stoppedRunIds?.has(currentRunId));
  const agentWorking = Boolean(
    !stopping
    && (
      (sending && pendingRunStartedAt !== null)
      || streamStatus !== "idle"
      || (currentRunId && !currentRunCompletedLocally && !currentRunStoppedLocally)
    ),
  );
  const running = Boolean(currentRunId || sending || stopping || streamStatus !== "idle");
  const activeRunId = currentRunId ?? activeStreamRunId;
  const canStop = Boolean(activeRunId && agentWorking);
  const awaitingAssistant = agentWorking && lastRole !== "assistant";
  return { agentWorking, running, canStop, awaitingAssistant };
}

function composerState({
  modelConnected,
  modelIssue,
  hasMessages,
  prompt,
  attachmentCount,
  queueing,
  steering,
  sending,
  canStop,
  stopping,
  reasoningEffort,
  hasReasoningOptions,
  openReasoningMenu,
}: {
  modelConnected: boolean | undefined;
  modelIssue: keyof typeof MODEL_ISSUE_COPY | undefined;
  hasMessages: boolean;
  prompt: string;
  attachmentCount: number;
  queueing: boolean;
  steering: boolean;
  sending: boolean;
  canStop: boolean;
  stopping: boolean;
  reasoningEffort: ReasoningEffort | undefined;
  hasReasoningOptions: boolean;
  openReasoningMenu: (anchor: MenuAnchor) => void;
}) {
  const canChat = Boolean(modelConnected);
  const placeholder = canChat
    ? hasMessages ? "Add a follow-up…" : "Describe a task…"
    : modelIssue ? MODEL_ISSUE_COPY[modelIssue] : "Workspace unavailable";
  const hasComposerContent = Boolean(prompt.trim()) || attachmentCount > 0;
  return {
    canChat,
    placeholder,
    canSend: hasComposerContent && canChat && !sending,
    sendLabel: queueing ? steering ? "Steer the agent" : "Queue message" : "Send message",
    showStop: canStop || stopping,
    reasoningLabel: reasoningEffort ? formatReasoningEffort(reasoningEffort) : "Default",
    onPressReasoning: hasReasoningOptions ? openReasoningMenu : undefined,
  };
}

export function ThreadScreen({ navigation, route }: Props) {
  const { projectId, threadId } = route.params;
  const theme = useAppTheme();
  const runtime = useAppRuntime();
  const { project, thread, messages, loading, hydrationError } = useThreadData(projectId, threadId);
  const initialSubmitPending = initialSubmitPendingFor(messages.length, route.params);
  const git = useThreadGitStatus(projectId, threadId, {
    enabled: gitStatusEnabled(thread, initialSubmitPending),
  });
  const refetchGit = git.refetch;
  const updateTitle = useMutation(api.threads.updateTitle);
  const latestGitOperation = useQuery(api.threads.getLatestGitOperation, { threadId });
  const uploadImage = useUploadFile(api.imageUploads);
  const queuedPrompts = useQuery(api.promptQueue.list, { threadId }) ?? [];
  const userSettings = useQuery(api.userSettings.get);
  const enqueuePrompt = useMutation(api.promptQueue.enqueue);
  const removeQueuedPrompt = useMutation(api.promptQueue.remove);
  const moveQueuedPromptToFront = useMutation(api.promptQueue.moveToFront);
  const dismissInputRequest = useMutation(api.inputRequests.dismiss);
  const cancelWaits = useMutation(api.waits.cancel);
  const [answeredRequestId, setAnsweredRequestId] = useState<string>();
  const convex = useConvex();
  const [prompt, setPrompt] = useState(() => route.params.initialPrompt ?? "");
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [handoffFiles, setHandoffFiles] = useState<PromptFilePart[]>(() => route.params.initialFiles ?? []);
  const [optimisticMessage, setOptimisticMessage] = useState<OptimisticMessage | null>(null);
  const [streamingAssistant, setStreamingAssistant] = useState<StreamingAssistantMessage | null>(null);
  const [streamStatus, setStreamStatus] = useState<AgentStreamStatus>("idle");
  const [activeRunStartedAt, setActiveRunStartedAt] = useState<number | undefined>();
  const [streamReconnectTick, setStreamReconnectTick] = useState(0);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [modelMenuAnchor, setModelMenuAnchor] = useState<MenuAnchor | null>(null);
  const [reasoningMenuAnchor, setReasoningMenuAnchor] = useState<MenuAnchor | null>(null);
  const [toolsVisible, setToolsVisible] = useState(false);
  const [gitMenuVisible, setGitMenuVisible] = useState(false);
  const [renameVisible, setRenameVisible] = useState(false);
  const [renameTitle, setRenameTitle] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const listRef = useRef<FlatList>(null);
  const autoSubmitRef = useRef(false);
  const sentAnyMessageRef = useRef(false);
  const appIsActiveRef = useRef(
    AppState.currentState !== "background" && AppState.currentState !== "inactive",
  );
  const streamRef = useRef<AgentStreamHandle | null>(null);
  const activeStreamRunIdRef = useRef<string | null>(null);
  const completedStreamRunIdRef = useRef<string | null>(null);
  const failedStreamRunIdRef = useRef<string | null>(null);
  const timedRunIdRef = useRef<string | null>(null);
  const pendingRunStartedAtRef = useRef<number | null>(null);
  const assistantMessageIdsByRunRef = useRef<Map<string, string> | null>(null);
  assistantMessageIdsByRunRef.current ??= new Map<string, string>();
  const stoppedRunIdsRef = useRef<Set<string> | null>(null);
  stoppedRunIdsRef.current ??= new Set<string>();
  const messagesRef = useRef(messages);
  const pendingStreamMessageRef = useRef<StreamingAssistantMessage | null>(null);
  const streamRenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentRunId = activeRun(thread)?.runId;
  const currentRunIdRef = useRef(currentRunId);
  const {
    provider: selectedProvider,
    model: selectedModel,
    modelKey: selectedModelKey,
    modelLabel,
    modelOptions,
    reasoningOptions,
    defaultReasoningEffort,
    reasoningEffort,
    connected: modelConnected,
    issue: modelIssue,
    setModelChoice: setSelectedModelChoice,
    setReasoningChoice: setReasoningEffort,
  } = useAgentModelChoice(threadModelPreference(thread));
  const displayMessages = useMemo(() => {
    return reconcileThreadMessages({
      persistedMessages: messages,
      optimisticUserMessage: optimisticMessage,
      streamingAssistantMessage: streamingAssistant,
      allowPersistedPartRemoval: !currentRunId,
    });
  }, [messages, optimisticMessage, streamingAssistant, currentRunId]);
  const feedMessages = useMemo(() => withSteersInPlace(displayMessages), [displayMessages]);
  const firstTitleMessage = useMemo(() => firstUserMessageForTitle(messages), [messages]);
  const [titleGeneration, setTitleGeneration] = useState({ threadId, attempt: 0 });
  const titleGenerationAttempt = titleAttemptFor(titleGeneration, threadId);
  const diffs = useMemo(() => extractDiffEntries(displayMessages), [displayMessages]);
  const { agentWorking, running, canStop, awaitingAssistant } = agentActivity({
    thread,
    sending,
    stopping,
    streamStatus,
    pendingRunStartedAt: pendingRunStartedAtRef.current,
    completedStreamRunId: completedStreamRunIdRef.current,
    stoppedRunIds: stoppedRunIdsRef.current,
    activeStreamRunId: activeStreamRunIdRef.current,
    lastRole: displayMessages.at(-1)?.role,
  });
  const runFailed = Boolean(thread?.lastRun?.issue) && !running;
  const handingOff = !running && !runFailed && queuedPrompts.some((queued) => !queued.error);
  const queueing = running || handingOff;
  const steering = running && userPreferencesFrom(userSettings).enterBehavior === "steer";
  const composerAttachments = useMemo<ComposerAttachment[]>(() => [
    ...pendingImages.map((image) => ({
      key: `pending:${image.id}`,
      uri: image.uri,
      filename: image.fileName,
      source: "pending" as const,
      identity: image.id,
    })),
    ...handoffFiles.map((file) => ({
      key: `handoff:${file.providerMetadata.multibox.r2Key}`,
      uri: file.url,
      filename: file.filename,
      source: "handoff" as const,
      identity: file.providerMetadata.multibox.r2Key,
    })),
  ], [handoffFiles, pendingImages]);
  const removeComposerAttachment = useCallback((
    source: ComposerAttachment["source"],
    identity: string,
  ) => {
    if (source === "pending") {
      setPendingImages((current) => current.filter((image) => image.id !== identity));
    } else {
      setHandoffFiles((current) => current.filter(
        (file) => file.providerMetadata.multibox.r2Key !== identity,
      ));
    }
  }, []);
  const renderComposerAttachment = useCallback(
    ({ item }: { item: ComposerAttachment }) => (
      <ComposerAttachmentItem attachment={item} onRemove={removeComposerAttachment} />
    ),
    [removeComposerAttachment],
  );

  const renderMessage = useCallback(({ item, index }: {
    item: (typeof feedMessages)[number];
    index: number;
  }) => (
    <ThreadMessage
      message={item}
      isLast={index === feedMessages.length - 1}
      isLive={agentWorking}
      runStartedAt={activeRunStartedAt}
    />
  ), [activeRunStartedAt, agentWorking, feedMessages.length]);

  const updateLatestPosition = useCallback((nativeEvent: {
    contentSize: { height: number };
    layoutMeasurement: { height: number };
    contentOffset: { y: number };
  }) => {
    const distance = nativeEvent.contentSize.height
      - nativeEvent.layoutMeasurement.height
      - nativeEvent.contentOffset.y;
    setAwayFromLatest(distance > 120);
  }, []);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useLayoutEffect(() => {
    currentRunIdRef.current = currentRunId;
  }, [currentRunId]);

  useEffect(() => {
    for (const runId of stoppedRunIdsRef.current ?? []) {
      if (runId !== currentRunId) stoppedRunIdsRef.current?.delete(runId);
    }
    for (const runId of assistantMessageIdsByRunRef.current?.keys() ?? []) {
      if (runId !== currentRunId) assistantMessageIdsByRunRef.current?.delete(runId);
    }
  }, [currentRunId]);

  useEffect(() => {
    const fiber = runtime.runFork(ThreadStorage.use((storage) => storage.draft(threadId)).pipe(
      Effect.matchEffect({
        onSuccess: Option.match({
          onNone: () => Effect.void,
          onSome: (draft) => Effect.sync(() => {
            if (!sentAnyMessageRef.current) setPrompt((current) => current.trim() ? current : draft);
          }),
        }),
        onFailure: () => Effect.sync(() => setSendError("The saved message draft could not be restored.")),
      }),
    ));
    return () => fiber.interruptUnsafe();
  }, [runtime, threadId]);

  const reviewDraft = route.params.reviewDraft;
  const [appliedReviewDraft, setAppliedReviewDraft] = useState<string>();
  if (reviewDraft !== appliedReviewDraft) {
    setAppliedReviewDraft(reviewDraft);
    if (reviewDraft) setPrompt((current) => current.trim() ? `${current}\n\n${reviewDraft}` : reviewDraft);
  }
  useEffect(() => {
    if (reviewDraft) navigation.setParams({ reviewDraft: undefined });
  }, [navigation, reviewDraft]);

  useEffect(() => {
    const timer = setTimeout(() => {
      runtime.runFork(ThreadStorage.use((storage) => storage.saveDraft(threadId, prompt)).pipe(Effect.ignore));
    }, 250);
    return () => clearTimeout(timer);
  }, [prompt, runtime, threadId]);

  useEffect(() => {
    if (displayMessages.length > 0) {
      const timer = setTimeout(() => {
        if (!awayFromLatest) listRef.current?.scrollToEnd({ animated: true });
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [awayFromLatest, feedMessages.length]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: thread?.title ?? route.params.title ?? "Conversation",
      headerTitle: () => (
        <View style={styles.headerTitle}>
          <Text numberOfLines={1} style={[styles.headerTitleText, { color: theme.ink }]}>
            {thread?.title ?? route.params.title ?? "Conversation"}
          </Text>
          <Text numberOfLines={1} style={[styles.headerSubtitle, { color: theme.muted }]}>
            {[project?.repoName, thread?.featureBranch ?? thread?.baseBranch].filter(Boolean).join(" · ")}
          </Text>
        </View>
      ),
      headerRight: () => (
        <GlassSurface radius={20} style={styles.headerActions} translucent>
          <Pressable
            accessibilityLabel="Review changes"
            onPress={() => navigation.navigate("Changes", { projectId, threadId, title: thread?.title })}
            style={({ pressed }) => [styles.headerButton, { opacity: pressed ? 0.55 : 1 }]}
          >
            <FileDiff color={theme.ink} size={18} />
            {diffs.length > 0 ? (
              <View style={[styles.headerBadge, { backgroundColor: theme.accent }]}>
                <Text style={[styles.headerBadgeText, { color: theme.accentInk }]}>{diffs.length}</Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable
            accessibilityLabel="Git actions"
            onPress={() => setGitMenuVisible(true)}
            style={({ pressed }) => [styles.headerButton, { opacity: pressed ? 0.55 : 1 }]}
          >
            <GitHubIcon size={17} />
          </Pressable>
          <Pressable
            accessibilityLabel="More conversation actions"
            onPress={() => setToolsVisible(true)}
            style={({ pressed }) => [styles.headerButton, { opacity: pressed ? 0.55 : 1 }]}
          >
            <MoreHorizontal color={theme.ink} size={19} />
          </Pressable>
        </GlassSurface>
      ),
    });
  }, [
    diffs.length,
    navigation,
    project?.repoName,
    projectId,
    route.params.title,
    theme,
    thread,
    threadId,
  ]);

  const publishStreamingMessage = useCallback((message: StreamingAssistantMessage) => {
    pendingStreamMessageRef.current = message;
    if (streamRenderTimerRef.current) return;
    streamRenderTimerRef.current = setTimeout(() => {
      streamRenderTimerRef.current = null;
      const latest = pendingStreamMessageRef.current;
      if (latest) setStreamingAssistant(latest);
    }, 48);
  }, []);

  const stopAgentStream = useCallback(() => {
    const handle = streamRef.current;
    streamRef.current = null;
    if (!handle) return;
    handle.stopped = true;
    handle.fiber?.interruptUnsafe();
  }, []);

  const beginAgentStream = useCallback((
    runId: string,
    startedAt?: number,
    assistantMessageId?: string,
  ) => {
    if (
      activeStreamRunIdRef.current === runId
      || completedStreamRunIdRef.current === runId
      || failedStreamRunIdRef.current === runId
      || stoppedRunIdsRef.current?.has(runId)
    ) {
      return;
    }

    stopAgentStream();
    if (streamReconnectTimerRef.current) {
      clearTimeout(streamReconnectTimerRef.current);
      streamReconnectTimerRef.current = null;
    }
    const handle: AgentStreamHandle = { stopped: false };
    const isCurrent = () => streamRef.current === handle && !handle.stopped;
    streamRef.current = handle;
    activeStreamRunIdRef.current = runId;
    if (timedRunIdRef.current !== runId) {
      timedRunIdRef.current = runId;
      setActiveRunStartedAt(pendingRunStartedAtRef.current ?? startedAt ?? Date.now());
      pendingRunStartedAtRef.current = null;
    }
    if (assistantMessageId) {
      assistantMessageIdsByRunRef.current?.set(runId, assistantMessageId);
    }
    setStreamStatus("connecting");

    const lastMessage = messagesRef.current.at(-1);
    const lastAssistant = lastMessage?.role === "assistant"
      ? lastMessage
      : undefined;
    const resolvedAssistantMessageId = assistantMessageId
      ?? assistantMessageIdsByRunRef.current?.get(runId)
      ?? lastAssistant?.messageId;
    const initialMessage = resolvedAssistantMessageId
      ? {
          id: resolvedAssistantMessageId,
          role: "assistant" as const,
          parts: [] as UIMessage["parts"],
        }
      : undefined;

    const fiber = runtime.runFork(agentRunMessages({
      projectId,
      threadId,
      runId,
      initialMessage,
      onStatus: (status) => Effect.sync(() => {
        if (isCurrent()) setStreamStatus(status);
      }),
    }).pipe(Stream.runForEach((message) => Effect.sync(() => {
      if (!isCurrent()) return;
      setSendError(null);
      publishStreamingMessage({
        messageId: message.id || resolvedAssistantMessageId || `stream:${runId}`,
        role: "assistant",
        parts: message.parts,
        createdAt: Date.now(),
      });
    }))));
    handle.fiber = fiber;

    fiber.addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        if (isCurrent()) {
          if (streamRenderTimerRef.current) {
            clearTimeout(streamRenderTimerRef.current);
            streamRenderTimerRef.current = null;
          }
          const latest = pendingStreamMessageRef.current;
          if (latest) setStreamingAssistant(latest);
          completedStreamRunIdRef.current = runId;
        }
      } else if (!Cause.hasInterruptsOnly(exit.cause)) {
        const error = Cause.findErrorOption(exit.cause);
        if (Option.isSome(error) && !shouldReconnectAfterStreamError(error.value)) failedStreamRunIdRef.current = runId;
        if (isCurrent()) {
          const cause = Cause.squash(exit.cause);
          setSendError(cause instanceof Error ? cause.message : "The live response disconnected.");
        }
      }

      if (streamRef.current === handle && activeStreamRunIdRef.current === runId) {
        const shouldReconnect = (
          !handle.stopped
          && completedStreamRunIdRef.current !== runId
          && failedStreamRunIdRef.current !== runId
          && !stoppedRunIdsRef.current?.has(runId)
          && appIsActiveRef.current
          && currentRunIdRef.current === runId
        );
        streamRef.current = null;
        activeStreamRunIdRef.current = null;
        setStreamStatus("idle");
        if (shouldReconnect) {
          streamReconnectTimerRef.current = setTimeout(() => {
            streamReconnectTimerRef.current = null;
            setStreamReconnectTick((value) => value + 1);
          }, 1_000);
        }
      }
    });
  }, [projectId, publishStreamingMessage, runtime, stopAgentStream, threadId]);

  useEffect(() => {
    if (thread && currentRunId) {
      if (!appIsActiveRef.current) return;
      if (streamReconnectTimerRef.current) return;
      beginAgentStream(currentRunId, activeRun(thread)?.startedAt ?? thread.updatedAt);
      return;
    }
    if (activeStreamRunIdRef.current) return;
    stopAgentStream();
    activeStreamRunIdRef.current = null;
    setStreamStatus("idle");
    if (!sending && !stopping) {
      timedRunIdRef.current = null;
      pendingRunStartedAtRef.current = null;
      setActiveRunStartedAt(undefined);
    }
  }, [
    beginAgentStream,
    currentRunId,
    sending,
    stopAgentStream,
    stopping,
    streamReconnectTick,
    streamStatus,
    thread?.updatedAt,
  ]);

  useEffect(() => {
    if (
      thread?.title !== DEFAULT_THREAD_TITLE
      || !firstTitleMessage
      || titleGenerationAttempt >= MAX_THREAD_TITLE_ATTEMPTS
    ) {
      return;
    }

    const fiber = runtime.runFork(Effect.gen(function* () {
      yield* Effect.sleep(threadTitleRetryDelayMs(titleGenerationAttempt));
      const outcome = yield* WebApi.use((api) => api.post(
        threadApi(projectId, threadId),
        { action: "generate_title", message: firstTitleMessage },
        GeneratedTitle,
        { timeout: null },
      )).pipe(
        Effect.map((body) => body.title ? "titled" : "retry"),
        Effect.catchTag("WebApiError", (error) => Effect.succeed(
          error.reason._tag === "ErrorResponse" && error.reason.code === "THREAD_MACHINE_PREPARING"
            ? "machine-preparing"
            : error.retryable ? "retry" : "give-up",
        )),
      );
      if (outcome === "titled" || outcome === "machine-preparing") return;
      yield* Effect.sync(() => setTitleGeneration({
        threadId,
        attempt: outcome === "retry" ? titleGenerationAttempt + 1 : MAX_THREAD_TITLE_ATTEMPTS,
      }));
    }));

    return () => fiber.interruptUnsafe();
  }, [
    firstTitleMessage,
    projectId,
    runtime,
    thread?.title,
    threadId,
    titleGenerationAttempt,
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      const isActive = state === "active";
      appIsActiveRef.current = isActive;
      if (isActive && currentRunId) {
        failedStreamRunIdRef.current = null;
        setStreamReconnectTick((value) => value + 1);
        return;
      }
      if (!isActive && activeStreamRunIdRef.current) {
        stopAgentStream();
        activeStreamRunIdRef.current = null;
        setStreamStatus("idle");
      }
    });
    return () => subscription.remove();
  }, [currentRunId, stopAgentStream]);

  useEffect(() => () => {
    stopAgentStream();
    if (streamRenderTimerRef.current) clearTimeout(streamRenderTimerRef.current);
    if (streamReconnectTimerRef.current) clearTimeout(streamReconnectTimerRef.current);
  }, [stopAgentStream]);

  const chooseImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.85,
      allowsMultipleSelection: true,
      selectionLimit: Math.max(1, 6 - pendingImages.length),
    });
    if (result.canceled) return;
    setPendingImages((current) => [
      ...current,
      ...result.assets.map((asset, index) => ({
        id: `${Date.now()}:${index}:${asset.assetId ?? asset.uri}`,
        uri: asset.uri,
        fileName: asset.fileName ?? `image-${Date.now()}-${index + 1}.jpg`,
        mediaType: asset.mimeType ?? "image/jpeg",
      })),
    ].slice(0, 6));
  };

  const startRun = async (messageId: string, parts: UIMessage["parts"]) => {
    setStreamingAssistant(null);
    pendingStreamMessageRef.current = null;
    if (streamRenderTimerRef.current) {
      clearTimeout(streamRenderTimerRef.current);
      streamRenderTimerRef.current = null;
    }
    const runStartedAt = Date.now();
    pendingRunStartedAtRef.current = runStartedAt;
    setActiveRunStartedAt(runStartedAt);
    setOptimisticMessage({ messageId, role: "user", parts, createdAt: runStartedAt });
    try {
      const run = await runtime.runPromise(startAgentRun(projectId, threadId, {
        message: { id: messageId, role: "user", parts },
        provider: selectedProvider,
        ...(selectedModel ? { model: selectedModel } : {}),
        reasoningEffort,
      }));
      beginAgentStream(run.runId, runStartedAt, Option.getOrUndefined(run.assistantMessageId));
    } catch (error) {
      pendingRunStartedAtRef.current = null;
      timedRunIdRef.current = null;
      setActiveRunStartedAt(undefined);
      setOptimisticMessage(null);
      throw error;
    }
  };

  const uploadPendingImage = async (image: PendingImage) => {
    const imageResponse = await fetch(image.uri);
    if (!imageResponse.ok) throw new Error(`The selected image ${image.fileName} could not be read.`);
    const blob = await imageResponse.blob();
    const file = Object.assign(blob, {
      name: image.fileName,
      lastModified: Date.now(),
    }) as File;
    const key = await uploadImage(file);
    const url = await convex.query(api.imageUploads.getUrl, { key });
    return promptFilePart({ filename: image.fileName, mediaType: image.mediaType, url, r2Key: key });
  };

  const submit = async ({ text, files, images, first }: Submission, restore: () => void) => {
    setSending(true);
    setSendError(null);
    try {
      const allFiles = [...files, ...await Promise.all(images.map(uploadPendingImage))];
      const messageId = newId();
      const queued = queueing && await enqueuePrompt({
        threadId,
        promptId: messageId,
        text,
        files: allFiles,
        contexts: [],
        ...(first ? { first } : steering ? { steer: true } : {}),
        model: {
          provider: selectedProvider,
          ...(selectedModel ? { model: selectedModel } : {}),
          ...(reasoningEffort ? { reasoningEffort } : {}),
        },
      });
      if (!queued) await startRun(messageId, [...(text ? [{ type: "text" as const, text }] : []), ...allFiles]);
    } catch (error) {
      setSendError(rateLimitedMessage(error) ?? (error instanceof Error ? error.message : "Could not send the message."));
      restore();
    } finally {
      setSending(false);
    }
  };

  const sendComposer = async (submission: Submission) => {
    if (sending || !thread || !project) return;
    if (!submission.text && submission.files.length === 0 && submission.images.length === 0) return;
    sentAnyMessageRef.current = true;
    setPrompt("");
    setPendingImages([]);
    setHandoffFiles([]);
    runtime.runFork(ThreadStorage.use((storage) => storage.saveDraft(threadId, "")).pipe(Effect.ignore));
    await submit(submission, () => {
      setPrompt((current) => current.trim() ? current : submission.text);
      setPendingImages((current) => current.length > 0 ? current : submission.images);
      setHandoffFiles((current) => current.length > 0 ? current : submission.files);
    });
  };

  const answerInputRequest = async (requestId: string, text: string) => {
    if (sending) return;
    setAnsweredRequestId(requestId);
    await submit({ text, files: [], images: [], first: true }, () => setAnsweredRequestId(undefined));
  };

  const restoreToComposer = (queued: QueuedPrompt) => {
    const text = appendDiffPromptContexts(queued.text, queued.contexts);
    setPrompt((current) => [text, current].filter((part) => part.trim()).join("\n\n"));
    setHandoffFiles((current) => [...queued.files, ...current]);
  };

  const takeFromQueue = async (queued: QueuedPrompt) => {
    try {
      return await removeQueuedPrompt({ threadId, promptId: queued.promptId });
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "The queued message could not be changed.");
      return false;
    }
  };

  const editQueued = async (queued: QueuedPrompt) => {
    if (await takeFromQueue(queued)) restoreToComposer(queued);
  };

  const sendQueuedNow = async (queued: QueuedPrompt) => {
    try {
      if (running && await moveQueuedPromptToFront({ threadId, promptId: queued.promptId })) {
        await stop();
        return;
      }
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "The queued message could not be sent.");
      return;
    }
    if (!(await takeFromQueue(queued))) return;
    await submit(
      { text: appendDiffPromptContexts(queued.text, queued.contexts), files: queued.files, images: [], first: true },
      () => restoreToComposer(queued),
    );
  };

  const stop = async () => {
    const runId = currentRunId ?? activeStreamRunIdRef.current;
    if (!runId || stopping) return;
    setStopping(true);
    setSendError(null);
    stoppedRunIdsRef.current?.add(runId);
    stopAgentStream();
    if (activeStreamRunIdRef.current === runId) {
      activeStreamRunIdRef.current = null;
      setStreamStatus("idle");
    }
    if (streamReconnectTimerRef.current) {
      clearTimeout(streamReconnectTimerRef.current);
      streamReconnectTimerRef.current = null;
    }
    if (streamRenderTimerRef.current) {
      clearTimeout(streamRenderTimerRef.current);
      streamRenderTimerRef.current = null;
    }
    const finalAssistant = pendingStreamMessageRef.current ?? streamingAssistant;
    if (finalAssistant) setStreamingAssistant(finalAssistant);
    try {
      await runtime.runPromise(WebApi.use((api) => api.post(
        threadApi(projectId, threadId, `/agent/${encodeURIComponent(runId)}`),
        finalAssistant ? { assistantMessage: { id: finalAssistant.messageId, parts: finalAssistant.parts } } : {},
        Schema.Unknown,
        { timeout: null },
      )));
    } catch (error) {
      stoppedRunIdsRef.current?.delete(runId);
      if (currentRunId) {
        beginAgentStream(runId, activeRunStartedAt);
      }
      setSendError(error instanceof Error ? error.message : "The active run could not be stopped.");
    } finally {
      setStopping(false);
    }
  };

  useEffect(() => {
    if (
      autoSubmitRef.current
      || loading
      || messages.length > 0
      || !thread
      || !project
      || modelConnected !== true
      || (!route.params.initialPrompt && !route.params.initialFiles?.length)
    ) {
      return;
    }
    autoSubmitRef.current = true;
    const fiber = runtime.runFork(ThreadStorage.use((storage) => storage.claimInitialSubmit(threadId)).pipe(
      Effect.flatMap((claimed) => claimed
        ? Effect.sync(() => void sendComposer({
            text: (route.params.initialPrompt ?? "").trim(),
            files: route.params.initialFiles ?? [],
            images: pendingImages,
          }))
        : Effect.void),
    ));
    return () => fiber.interruptUnsafe();
  }, [modelConnected, loading, messages.length, project, route.params.initialFiles, route.params.initialPrompt, runtime, thread, threadId]);

  if (loading) return <LoadingState label="Loading conversation…" />;
  if (!project || !thread || thread.projectId !== projectId) {
    return <ErrorNotice message="This conversation was not found." />;
  }

  const {
    canChat,
    placeholder,
    canSend,
    sendLabel,
    showStop,
    reasoningLabel,
    onPressReasoning,
  } = composerState({
    modelConnected,
    modelIssue,
    hasMessages: messages.length > 0,
    prompt,
    attachmentCount: pendingImages.length + handoffFiles.length,
    queueing,
    steering,
    sending,
    canStop,
    stopping,
    reasoningEffort,
    hasReasoningOptions: reasoningOptions.length > 0,
    openReasoningMenu: setReasoningMenuAnchor,
  });
  const inputRequest = thread.inputRequest?.requestId === answeredRequestId ? undefined : thread.inputRequest;
  const saveRename = () => {
    setRenameSaving(true);
    void updateTitle({ threadId, title: renameTitle.trim() })
      .then(() => setRenameVisible(false))
      .catch((cause) => setSendError(
        cause instanceof Error ? cause.message : "Could not rename the conversation.",
      ))
      .finally(() => setRenameSaving(false));
  };
  return (
    <KeyboardAvoidingScreen style={[styles.screen, { backgroundColor: theme.screen }]}>
      <ThreadErrorBanner
        gitError={git.error}
        hydrationError={hydrationError}
        sendError={sendError}
        thread={thread}
      />

      <MessageFeed
        activeRunStartedAt={activeRunStartedAt}
        awaitingAssistant={awaitingAssistant}
        awayFromLatest={awayFromLatest}
        listRef={listRef}
        messages={feedMessages}
        renderMessage={renderMessage}
        setAwayFromLatest={setAwayFromLatest}
        updateLatestPosition={updateLatestPosition}
      />

      <View style={[styles.composerWrap, { backgroundColor: theme.screen }]}>
        {thread.waiting ? (
          <ThreadWaits onStop={(waitIds) => void cancelWaits({ threadId, waitIds })} waits={thread.waiting.waits} />
        ) : null}
        {inputRequest ? (
          <InputRequestCard
            disabled={!canChat || sending || stopping}
            key={inputRequest.requestId}
            onAnswer={(text) => void answerInputRequest(inputRequest.requestId, text)}
            onDismiss={() => void dismissInputRequest({ threadId, requestId: inputRequest.requestId })}
            request={inputRequest}
          />
        ) : null}
        <QueuedMessages
          disabled={sending || stopping}
          handingOff={handingOff}
          held={runFailed}
          onDiscard={(queued) => void takeFromQueue(queued)}
          onEdit={(queued) => void editQueued(queued)}
          onSendNow={(queued) => void sendQueuedNow(queued)}
          prompts={queuedPrompts}
          running={running}
        />
        <Composer
          attachments={composerAttachments.length > 0 ? (
            <FlatList
              horizontal
              data={composerAttachments}
              keyExtractor={attachmentKey}
              renderItem={renderComposerAttachment}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.attachments}
              style={styles.attachmentList}
            />
          ) : null}
          canSend={canSend}
          editable={canChat}
          hasAttachments={composerAttachments.length > 0}
          modelLabel={modelLabel}
          onAddImage={() => void chooseImage()}
          onChangeText={setPrompt}
          onPressModel={setModelMenuAnchor}
          onPressReasoning={onPressReasoning}
          onSend={() => void sendComposer({ text: prompt.trim(), files: handoffFiles, images: pendingImages })}
          onStop={() => void stop()}
          placeholder={placeholder}
          provider={selectedProvider}
          reasoningLabel={reasoningLabel}
          sendLabel={sendLabel}
          sending={sending}
          showStop={showStop}
          stopping={stopping}
          value={prompt}
        />
        <GitOperationBanner operation={latestGitOperation} />

      </View>
      <GitMenu
        onClose={() => setGitMenuVisible(false)}
        onOpenCommit={() => navigation.navigate("GitCommit", { projectId, threadId, title: thread.title })}
        onOpenOverview={() => navigation.navigate("GitActions", { projectId, threadId, title: thread.title })}
        onOpenReview={() => navigation.navigate("Changes", { projectId, threadId, title: thread.title })}
        projectId={projectId}
        threadId={threadId}
        title={thread.featureBranch ?? thread.baseBranch}
        visible={gitMenuVisible}
      />
      <ModelMenu
        anchor={modelMenuAnchor}
        models={modelOptions}
        onClose={() => setModelMenuAnchor(null)}
        onSelectModel={setSelectedModelChoice}
        selectedModel={selectedModelKey}
        visible={modelMenuAnchor !== null}
      />
      <ReasoningMenu
        anchor={reasoningMenuAnchor}
        defaultEffort={defaultReasoningEffort}
        efforts={reasoningOptions}
        onClose={() => setReasoningMenuAnchor(null)}
        onSelectEffort={setReasoningEffort}
        selectedEffort={reasoningEffort}
        visible={reasoningMenuAnchor !== null}
      />
      <ConversationToolsModal
        onClose={() => setToolsVisible(false)}
        onOpenEnvironment={() => navigation.navigate("Environment", { projectId, title: project?.repoName })}
        onOpenTerminal={() => navigation.navigate("Terminal", { projectId, threadId, title: thread?.title })}
        onRefreshGit={() => void refetchGit()}
        onRename={() => InteractionManager.runAfterInteractions(() => {
          setRenameTitle(thread?.title ?? "");
          setRenameVisible(true);
        })}
        visible={toolsVisible}
      />
      <RenameConversationModal
        onChangeTitle={setRenameTitle}
        onClose={() => setRenameVisible(false)}
        onSave={saveRename}
        saving={renameSaving}
        title={renameTitle}
        visible={renameVisible}
      />
    </KeyboardAvoidingScreen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  headerTitle: { width: 136, minWidth: 0 },
  headerTitleText: { fontFamily: "DMSans_700Bold", fontSize: 15, letterSpacing: -0.25 },
  headerSubtitle: { fontFamily: "DMSans_400Regular", fontSize: 11, marginTop: 1 },
  headerActions: { paddingHorizontal: 2, flexDirection: "row", alignItems: "center", gap: 1 },
  headerButton: { width: 34, height: 36, alignItems: "center", justifyContent: "center" },
  headerBadge: {
    position: "absolute",
    right: 1,
    top: 1,
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  headerBadgeText: { fontFamily: "DMSans_700Bold", fontSize: 8 },
  composerWrap: { paddingHorizontal: 12, paddingTop: 7, paddingBottom: 8 },
  attachmentList: { flexGrow: 0 },
  attachments: { gap: 8, paddingRight: 4, paddingBottom: 11 },
  attachment: { marginRight: 2 },
  attachmentImage: { width: 64, height: 64, borderRadius: 8 },
  removeAttachment: { position: "absolute", right: -5, top: -5, width: 22, height: 22, borderRadius: 999, alignItems: "center", justifyContent: "center" },
});
