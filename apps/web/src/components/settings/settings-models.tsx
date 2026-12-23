import { PROVIDER_KEYS, PROVIDER_LABELS } from "@kael/backend/convex/lib/agentModels";
import { AGENT_PROVIDERS } from "@kael/backend/convex/lib/projectSettings";
import { useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";

import { BloodScreen } from "#/blood/blood-screen";
import { formatPlanReset, usePlanWindows } from "#/components/plan-limits";
import { CHATGPT_USAGE_URL, CODEX_USAGE_URL } from "#/lib/chatgpt-usage";
import { HARNESS_STATUS_QUERY_KEY, useHarnessStatus } from "#/lib/model-providers";

export function SettingsModels() {
  const queryClient = useQueryClient();
  const chatgpt = useRouterState({
    select: (router) => new URLSearchParams(router.location.searchStr).get("chatgpt") ?? "",
  });
  const { data, error, isPending } = useHarnessStatus(true, 0);
  const device = Boolean(data?.chatgptDevice);
  const plan = data?.chatgpt;
  const limits = usePlanWindows(device && plan !== undefined && plan !== "available");
  const facts = useMemo(() => ({
    chatgpt,
    models: {
      providers: AGENT_PROVIDERS.map((id) => ({
        id, label: PROVIDER_LABELS[id], url: PROVIDER_KEYS[id].url, hint: data?.keys[id]?.hint ?? null,
      })),
      loading: isPending,
      error: error?.message ?? "",
      plan: plan ?? null,
      device,
      usageUrl: device ? CODEX_USAGE_URL : CHATGPT_USAGE_URL,
    },
    limits: {
      loading: limits.isPending,
      windows: limits.isError ? [] : (limits.data ?? []).map(({ label, remaining, resetAt }) => ({
        label, remaining, resets: resetAt ? formatPlanReset(resetAt) : "",
      })),
    },
  }), [chatgpt, data, device, error, isPending, limits.data, limits.isError, limits.isPending, plan]);
  const asks = {
    modelsChanged: () => queryClient.invalidateQueries({ queryKey: HARNESS_STATUS_QUERY_KEY }),
    copy: (text: string) => navigator.clipboard.writeText(text),
  };
  return <BloodScreen name="settings.models" facts={facts} asks={asks} />;
}
