import { cn } from "@kael/ui/lib/utils";
import { Link } from "@tanstack/react-router";

import { CHATGPT_LIMIT_MESSAGE, CHATGPT_USAGE_URL } from "#/lib/chatgpt-usage";
import type { ModelConnectionIssue } from "#/lib/model-providers";

export type ConnectionIssue = ModelConnectionIssue | "missing-sandbox";

const notices: Record<ConnectionIssue, { text: string; section?: "models" | "sandboxes"; action?: string }> = {
  "plan-limit": { text: CHATGPT_LIMIT_MESSAGE },
  "missing-key": { text: "Connect a model provider before sending a prompt.", section: "models", action: "Connect a model" },
  "missing-sandbox": { text: "Connect a sandbox before sending a prompt. Threads run on your own account.", section: "sandboxes", action: "Connect a sandbox" },
  unavailable: { text: "Could not load models.", section: "models", action: "Check your connections" },
};

export function ConnectionNotice({ issue, className }: { issue?: ConnectionIssue; className?: string }) {
  if (!issue) return null;
  const unavailable = issue === "unavailable";
  const { text, section, action } = notices[issue];

  return (
    <div
      role={unavailable ? "alert" : "status"}
      className={cn(
        "flex min-h-7 items-center gap-2 border-b border-border/70 bg-muted/25 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground",
        unavailable && "bg-destructive/5 text-destructive",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 shrink-0",
          unavailable ? "bg-destructive" : "bg-[color:var(--cohere-coral)]",
        )}
      />
      <span className="min-w-0 leading-tight">{text}</span>
      {section ? (
        <Link to="/settings/$section" params={{ section }} className="shrink-0 underline">{action}</Link>
      ) : (
        <a href={CHATGPT_USAGE_URL} target="_blank" rel="noreferrer" className="shrink-0 underline">Manage usage</a>
      )}
    </div>
  );
}
