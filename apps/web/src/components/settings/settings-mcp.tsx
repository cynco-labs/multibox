import { useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";

import { BloodScreen } from "#/blood/blood-screen";
import { isMcpSignInOutcome, MCP_SIGN_IN_OUTCOMES } from "#/lib/mcp-servers";

export function SettingsMcp() {
  const outcome = useRouterState({ select: (router) => new URLSearchParams(router.location.searchStr).get("mcp") });
  const facts = useMemo(() => ({
    outcome: { connected: outcome === "connected", text: isMcpSignInOutcome(outcome) ? MCP_SIGN_IN_OUTCOMES[outcome] : "" },
  }), [outcome]);
  return <BloodScreen name="settings.mcp" facts={facts} />;
}
