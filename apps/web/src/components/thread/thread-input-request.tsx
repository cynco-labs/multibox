import type { InputRequest } from "@kael/backend/convex/lib/inputRequest";
import { EMPTY_INPUT_DRAFT, inputAnswerText, inputDraftAnswer, inputDraftAnswers, type InputDraft } from "@kael/shared/input-request";
import { Button } from "@kael/ui/components/button";
import { CircleAlert, X } from "@kael/ui/components/icons";
import { cn } from "@kael/ui/lib/utils";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

const CHOICE = "[data-input-choice]";

function composerIsIdle() {
  const { activeElement } = document;
  if (!activeElement || activeElement === document.body) return true;
  return activeElement instanceof HTMLTextAreaElement && !activeElement.value && activeElement.closest(".kael-chat-composer") !== null;
}

export function ThreadInputRequest({ request, disabled, onAnswer, onDismiss }: {
  request: Pick<InputRequest, "questions">;
  disabled: boolean;
  onAnswer: (text: string) => void;
  onDismiss: () => void;
}) {
  const { questions } = request;
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<InputDraft[]>(() => questions.map(() => EMPTY_INPUT_DRAFT));
  const listRef = useRef<HTMLDivElement>(null);
  const questionId = useId();
  const question = questions[index];
  const draft = drafts[index] ?? EMPTY_INPUT_DRAFT;
  const last = index === questions.length - 1;

  const choices = () => [...listRef.current?.querySelectorAll<HTMLElement>(CHOICE) ?? []];
  const shownIndex = useRef<number>(undefined);
  useEffect(() => {
    if (shownIndex.current === index) return;
    if (shownIndex.current !== undefined || composerIsIdle()) choices()[drafts[index]?.option ?? 0]?.focus();
    shownIndex.current = index;
  });

  if (!question) return null;

  const withDraft = (next: InputDraft) => drafts.map((current, position) => position === index ? next : current);
  const choose = (option: number) => {
    const next = withDraft({ ...draft, option });
    setDrafts(next);
    return next;
  };
  const send = (next: InputDraft[]) => {
    const answers = inputDraftAnswers(questions, next);
    if (!disabled && answers.some(Boolean)) onAnswer(inputAnswerText(questions, answers));
  };
  const advance = (next: InputDraft[]) => {
    if (!inputDraftAnswer(question, next[index])) return;
    if (last) send(next);
    else setIndex(index + 1);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const elements = choices();
    const focused = elements.findIndex((element) => element === event.target);
    if (focused < 0) return;
    const option = focused < question.options.length ? focused : undefined;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      elements[Math.min(elements.length - 1, Math.max(0, focused + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) send(drafts);
      else advance(option === undefined ? drafts : choose(option));
    } else if (option !== undefined && !event.metaKey && !event.ctrlKey && !event.altKey && /^[1-9]$/.test(event.key)) {
      const picked = Number(event.key) - 1;
      if (picked >= question.options.length) return;
      event.preventDefault();
      choose(picked);
      elements[picked]?.focus();
    }
  };

  return (
    <section
      aria-label="Needs you"
      className="kael-sub-agent-activity relative z-0 -mb-px mx-3 overflow-hidden rounded-t-[16px] border border-b-0 px-3 pb-3 pt-2 text-[13px]"
    >
      <div className="flex min-w-0 items-center gap-1.5 text-[12px]">
        <CircleAlert className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <span className="font-medium text-foreground/90">Needs you</span>
        {questions.length > 1 ? (
          <span className="tabular-nums text-muted-foreground/70">{index + 1} of {questions.length}</span>
        ) : null}
        <button
          type="button"
          aria-label="Dismiss the question"
          title="Dismiss"
          className="ml-auto inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-muted-foreground/70 transition-colors hover:bg-muted/45 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45"
          onClick={onDismiss}
        >
          <X className="size-3" aria-hidden="true" />
        </button>
      </div>
      <p id={questionId} className="max-h-32 overflow-y-auto whitespace-pre-wrap pb-2 text-foreground [overflow-wrap:anywhere]">{question.question}</p>
      <div ref={listRef} role="radiogroup" aria-labelledby={questionId} className="flex max-h-64 flex-col gap-1 overflow-y-auto p-0.5" onKeyDown={onKeyDown}>
        {question.options.map((option, position) => {
          const picked = draft.option === position;
          return (
            <button
              key={`${index}:${position}`}
              type="button"
              role="radio"
              data-input-choice=""
              aria-checked={picked}
              tabIndex={picked || (draft.option === undefined && position === 0) ? 0 : -1}
              className={cn(
                "flex w-full min-w-0 items-start gap-2 rounded-[var(--radius-md)] border px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45",
                picked ? "border-foreground/35 bg-muted/60" : "border-border/50 hover:bg-muted/35",
              )}
              onClick={() => choose(position)}
            >
              <kbd className="mt-px w-4 shrink-0 text-center font-mono text-[11px] text-muted-foreground/70">{position + 1}</kbd>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="text-foreground">{option.label}</span>
                {option.description ? <span className="block text-[12px] text-muted-foreground">{option.description}</span> : null}
              </span>
            </button>
          );
        })}
        <input
          key={`${index}:own`}
          data-input-choice=""
          aria-label="Your own answer"
          placeholder="Or type your own answer"
          value={draft.text}
          className="h-8 w-full min-w-0 shrink-0 rounded-[var(--radius-md)] border border-border/50 bg-transparent px-2 text-foreground outline-none placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-ring/45"
          onChange={(event) => setDrafts(withDraft({ text: event.target.value }))}
        />
      </div>
      <div className="flex items-center justify-end gap-1.5 pt-2">
        {index > 0 ? <Button type="button" size="sm" variant="ghost" onClick={() => setIndex(index - 1)}>Back</Button> : null}
        <Button
          type="button"
          size="sm"
          disabled={!inputDraftAnswer(question, draft) || (last && disabled)}
          onClick={() => advance(drafts)}
        >
          {last ? "Send" : "Next"}
        </Button>
      </div>
    </section>
  );
}
