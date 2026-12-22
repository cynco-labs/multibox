import { Button } from "@kael/ui/components/button";
import { Input } from "@kael/ui/components/input";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, Copy } from "@kael/ui/components/icons";
import { useEffect, useState, type SubmitEvent } from "react";

import { OpenAILogo } from "#/components/icons/openai-logo";
import { formatPlanReset, PlanMeter, usePlanWindows } from "#/components/plan-limits";
import type { DeviceChallenge, DevicePoll } from "#/lib/chatgpt-usage";
import { fetchJson, FetchJsonError } from "#/lib/fetch-json";
import { HARNESS_STATUS_QUERY_KEY } from "#/lib/model-providers";

type EmailCheck = { id: string; email: string };

function deviceRequest<T>(action: "start" | "poll" | "cancel" | "confirm", id?: string, code?: string) {
  return fetchJson<T>("/api/harness/chatgpt", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, id, code }),
    errorMessage: "Could not connect to ChatGPT. Try again.",
  });
}

export function ChatGPTLogin({ device, disabled, hint }: { device: boolean; disabled: boolean; hint: string }) {
  const client = useQueryClient();
  const [step, setStep] = useState<"idle" | "consent" | "starting" | "cancelling" | DeviceChallenge | EmailCheck>("idle");
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState("");
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (typeof step === "string" || "email" in step) return;
    const { interval, id } = step;
    let stopped = false;
    const delay = interval * 1000;
    let timer = window.setTimeout(poll, delay);
    async function poll() {
      try {
        const { connected, confirm } = await deviceRequest<DevicePoll>("poll", id);
        if (connected) await client.invalidateQueries({ queryKey: HARNESS_STATUS_QUERY_KEY });
        if (stopped) return;
        if (connected) setStep("idle");
        else if (confirm) {
          setCode("");
          setError(undefined);
          setStep({ id, email: confirm });
        } else timer = window.setTimeout(poll, delay);
      } catch (cause) {
        if (stopped) return;
        setError(cause instanceof Error ? cause.message : "Sign-in failed. Request a new code.");
        setStep("consent");
      }
    }
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [client, step]);

  async function start() {
    setStep("starting");
    setError(undefined);
    setCopied(false);
    try {
      setStep(await deviceRequest<DeviceChallenge>("start"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start sign-in.");
      setStep("consent");
    }
  }

  async function confirmEmail(event: SubmitEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    setConfirming(true);
    setError(undefined);
    try {
      await deviceRequest<DevicePoll>("confirm", id, code);
      await client.invalidateQueries({ queryKey: HARNESS_STATUS_QUERY_KEY });
      setStep("idle");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not check that code. Try again.");
      setCode("");
      if (cause instanceof FetchJsonError && cause.status !== 400) setStep("consent");
    } finally {
      setConfirming(false);
    }
  }

  function cancel() {
    setError(undefined);
    if (typeof step === "string") return setStep("idle");
    setStep("cancelling");
    void deviceRequest("cancel", step.id)
      .catch(() => setError("Could not confirm cancellation. Check your connection before retrying."))
      .finally(async () => {
        await client.invalidateQueries({ queryKey: HARNESS_STATUS_QUERY_KEY });
        setStep("idle");
      });
  }

  if (step === "cancelling") return <p role="status" className="text-sm">Checking connection…</p>;

  if (step === "idle") {
    return (
      <form method="post" action="/api/harness/chatgpt" className="flex flex-wrap items-center gap-x-3 gap-y-2"
        onSubmit={(event) => {
          if (!device) return;
          event.preventDefault();
          setStep("consent");
        }}>
        <Button data-oai-siwc-button="" type="submit" disabled={disabled} className="h-9 bg-white px-4 text-black hover:bg-white/90">
          <OpenAILogo className="size-4" /> Continue with ChatGPT
        </Button>
        <p className="text-[13px] text-muted-foreground">{hint}</p>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </form>
    );
  }

  return (
    <div className="space-y-3 border-t border-border/70 pt-4 text-[13px] leading-relaxed">
      {typeof step === "string" ? (
        <>
          <h3 className="text-sm font-medium">Connect ChatGPT through Codex</h3>
          <p>Kael encrypts and stores your Codex credentials. Cloud agents send prompts and files to OpenAI and can use your plan or credits until you disconnect.</p>
          <p className="text-muted-foreground">Enable device code login in ChatGPT security settings. You can use a ChatGPT account with a different email; we send a code to that address to confirm it is yours.</p>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" disabled={step === "starting"} onClick={() => void start()}>
              {step === "starting" ? "Requesting code…" : "Get sign-in code"}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={step === "starting"} onClick={cancel}>Cancel</Button>
          </div>
        </>
      ) : "email" in step ? (
        <form className="space-y-3" onSubmit={(event) => void confirmEmail(event, step.id)}>
          <h3 role="status" className="text-sm font-medium">Check your email</h3>
          <p>That ChatGPT account uses a different email from your Kael account. Enter the code we sent to {step.email} to connect it.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input autoFocus aria-label="Email code" autoComplete="one-time-code" inputMode="numeric" maxLength={12}
              placeholder="6-digit code" className="w-36 font-mono" value={code} disabled={confirming}
              onChange={(event) => setCode(event.target.value)} />
            <Button type="submit" size="sm" disabled={confirming || !code.trim()}>{confirming ? "Connecting…" : "Connect"}</Button>
            <Button type="button" variant="ghost" size="sm" disabled={confirming} onClick={cancel}>Cancel</Button>
          </div>
          <p className="text-muted-foreground">The code expires in 10 minutes. Check spam if it has not arrived.</p>
        </form>
      ) : (
        <>
          <h3 role="status" className="text-sm font-medium">Waiting for approval in ChatGPT</h3>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" aria-label={copied ? "Code copied" : "Copy sign-in code"}
              className="flex cursor-pointer items-center gap-2 font-mono text-lg tracking-wider select-all"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(step.userCode);
                  setCopied(true);
                } catch {
                  setError("Select the code to copy it manually.");
                }
              }}>
              {step.userCode} {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            </button>
            <a className="inline-flex items-center gap-1 underline underline-offset-4" href={step.verificationUrl} target="_blank" rel="noreferrer">
              Open ChatGPT <ArrowUpRight className="size-3.5" aria-hidden />
            </a>
            <Button type="button" variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
          </div>
          <p className="text-muted-foreground">Enter this code only at auth.openai.com. Keep this window open. The code expires in 15 minutes.</p>
        </>
      )}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

export function CodexLimits() {
  const query = usePlanWindows();
  if (query.isPending) return <p role="status">Checking limits…</p>;
  if (query.isError || !query.data.length) return <p className="text-muted-foreground">Remaining limits unavailable. Check usage in ChatGPT.</p>;
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-3">
      {query.data.map(({ label, remaining, resetAt }) => (
        <div key={label} className="grid grid-cols-[auto_auto] items-center gap-x-3 gap-y-1">
          <dt>{label} left</dt>
          <dd className="flex items-center gap-2 tabular-nums">
            <PlanMeter remaining={remaining} />
            {Number(remaining.toFixed(1))}%
          </dd>
          {resetAt ? (
            <dd className="col-span-2 text-xs text-muted-foreground">
              {formatPlanReset(resetAt)}
            </dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}
