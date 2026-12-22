import { ArrowUp, CircleAlert, CornerDownRight, ListEnd, Pencil, Picture, X } from "@kael/ui/components/icons";
import type { MouseEvent } from "react";

import {
  type PromptInputMessage,
  usePromptInputController,
} from "#/components/ai-elements/prompt-input";
import { type DiffPromptContext, queuedPromptPreview } from "@kael/shared/queued-prompt";
import { useLatestRef } from "#/lib/use-latest-ref";
import { cn } from "@kael/ui/lib/utils";

export type QueuedPrompt = {
  id: string;
  text: string;
  files: PromptInputMessage["files"];
  contexts: DiffPromptContext[];
  saved?: boolean;
  error?: string;
  first?: boolean;
  interrupt?: boolean;
  steer?: "next_step" | "turn_end";
};

const actionClassName =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-muted-foreground/70 transition-colors hover:bg-muted/45 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45";

function keepComposerFocus(event: MouseEvent<HTMLButtonElement>) {
  event.preventDefault();
}

function waitingLabel({ steer }: QueuedPrompt, runActive: boolean) {
  if (!steer || !runActive) return { label: "Queued" };
  return steer === "next_step"
    ? { label: "At the next step", title: "The agent gets this after its current step, without stopping" }
    : { label: "When the turn ends", title: "This agent can't take messages during a turn, so this is sent when the turn ends" };
}

export function ThreadQueuedMessages({
  queue,
  runActive,
  pausedPromptId,
  held,
  handingOff,
  sendDisabled,
  onSendNow,
  onEdit,
  onDiscard,
}: {
  queue: QueuedPrompt[];
  runActive: boolean;
  pausedPromptId?: string;
  held: boolean;
  handingOff: boolean;
  sendDisabled: boolean;
  onSendNow: (prompt: QueuedPrompt) => void;
  onEdit: (prompt: QueuedPrompt) => Promise<boolean>;
  onDiscard: (prompt: QueuedPrompt) => void;
}) {
  const composer = usePromptInputController();
  const composerRef = useLatestRef(composer);

  if (queue.length === 0) return null;

  const couldNotSend = (prompt: QueuedPrompt) => Boolean(prompt.error) || prompt.id === pausedPromptId;
  const nextId = handingOff ? queue.find((prompt) => !couldNotSend(prompt))?.id : undefined;
  const notice = queue.find((prompt) => prompt.error)?.error
    ?? (held ? "The last run failed. Send a message to resume the queue." : undefined);

  const editQueuedPrompt = async (prompt: QueuedPrompt) => {
    if (!(await onEdit(prompt))) return;
    const { textInput, attachments } = composerRef.current;
    const draft = textInput.value;
    textInput.setInput([prompt.text, draft].filter((part) => part.trim()).join("\n\n"));
    attachments.restore(prompt.files.map(({ id: _id, ...part }) => part));
  };

  return (
    <section
      aria-label="Queued messages"
      className="kael-sub-agent-activity relative z-0 -mb-px mx-3 overflow-hidden rounded-t-[16px] border border-b-0"
    >
      {notice ? (
        <p role="status" className="flex items-center gap-1.5 px-3 pt-2 text-[11.5px] text-amber-600 dark:text-amber-400">
          <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{notice}</span>
        </p>
      ) : null}
      <ul className="max-h-36 list-none overflow-y-auto py-1">
        {queue.map((item) => {
          const waiting = waitingLabel(item, runActive);
          const Icon = item.steer === "next_step" && runActive ? CornerDownRight : ListEnd;
          return (
            <li key={item.id} className="flex min-h-8 min-w-0 items-center gap-2 pl-3 pr-1 text-[12px]">
              <Icon className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-foreground/90" title={item.text}>
                {queuedPromptPreview(item)}
              </span>
              {item.files.length > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] tabular-nums text-muted-foreground/70">
                  <Picture className="size-3" aria-hidden="true" />
                  {item.files.length}
                </span>
              ) : null}
              {couldNotSend(item) ? (
                <span role="status" className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-amber-600 dark:text-amber-400">
                  <CircleAlert className="size-3" aria-hidden="true" />
                  Couldn't send
                </span>
              ) : (
                <span className="shrink-0 text-[10.5px] text-muted-foreground/60" title={waiting.title}>
                  {item.id === nextId ? "Sending…" : waiting.label}
                </span>
              )}
              <button
                type="button"
                aria-label="Send queued message now"
                title={runActive ? "Stop the agent and send this now" : "Send now"}
                disabled={sendDisabled}
                className={cn(actionClassName, "disabled:pointer-events-none disabled:opacity-40")}
                onMouseDown={keepComposerFocus}
                onClick={() => onSendNow(item)}
              >
                <ArrowUp className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Edit queued message"
                title="Move back to the composer"
                className={actionClassName}
                onMouseDown={keepComposerFocus}
                onClick={() => void editQueuedPrompt(item)}
              >
                <Pencil className="size-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Discard queued message"
                title="Discard"
                className={actionClassName}
                onMouseDown={keepComposerFocus}
                onClick={() => onDiscard(item)}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
