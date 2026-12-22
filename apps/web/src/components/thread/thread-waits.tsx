import { type ThreadWait, waitDetail } from "@kael/shared/thread-wait";
import { Clock, X } from "@kael/ui/components/icons";

export function ThreadWaits({ waits, onStop }: { waits: ReadonlyArray<ThreadWait>; onStop: (waitIds: string[]) => void }) {
  const now = Date.now();
  return (
    <section
      aria-label="Waiting"
      className="kael-sub-agent-activity relative z-0 -mb-px mx-3 overflow-hidden rounded-t-[16px] border border-b-0"
    >
      <ul className="max-h-36 list-none overflow-y-auto py-1">
        {waits.map((wait) => (
          <li key={wait.waitId} className="flex min-h-8 min-w-0 items-center gap-2 pl-3 pr-1 text-[12px]">
            <Clock className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
            <span className="shrink-0 font-medium text-foreground/90">Waiting</span>
            <span className="min-w-0 flex-1 truncate text-foreground/90" title={wait.note}>{wait.note}</span>
            <span className="max-w-[45%] shrink-0 truncate text-[10.5px] tabular-nums text-muted-foreground/70">{waitDetail(wait, now)}</span>
            <button
              type="button"
              aria-label={`Stop waiting: ${wait.note}`}
              title="Stop waiting"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-md)] px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted/45 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45"
              onClick={() => onStop([wait.waitId])}
            >
              <X className="size-3" aria-hidden="true" />
              Stop
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
