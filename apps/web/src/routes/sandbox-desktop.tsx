import { SANDBOX_RELAY_PATH } from "@multibox/backend/convex/lib/sandboxRelayTicket";
import type RFB from "@novnc/novnc";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { relaySocketUrl } from "#/lib/sandbox-relay";

type ViewerState = "connecting" | "connected" | "ended";

const MESSAGES: Record<Exclude<ViewerState, "connected">, string> = {
  connecting: "Connecting to the desktop…",
  ended: "The desktop disconnected. Reconnect to open it again.",
};

function SandboxDesktopViewer() {
  const { ticket } = Route.useSearch();
  const screenRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<ViewerState>(ticket ? "connecting" : "ended");

  useEffect(() => {
    const screen = screenRef.current;
    if (!screen || !ticket) return;
    let client: RFB | undefined;
    let cancelled = false;
    void import("@novnc/novnc").then(({ default: Viewer }) => {
      if (cancelled) return;
      client = new Viewer(screen, relaySocketUrl(SANDBOX_RELAY_PATH, ticket), { wsProtocols: ["binary"] });
      client.scaleViewport = true;
      client.background = "#000";
      client.addEventListener("connect", () => setState("connected"));
      client.addEventListener("disconnect", () => setState("ended"));
    }, () => setState("ended"));
    return () => {
      cancelled = true;
      client?.disconnect();
    };
  }, [ticket]);

  return (
    <div className="relative h-dvh w-dvw overflow-hidden bg-black">
      <div ref={screenRef} className="h-full w-full" />
      {state === "connected" ? null : (
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white/70">
          {MESSAGES[state]}
        </div>
      )}
    </div>
  );
}

export const Route = createFileRoute("/sandbox-desktop")({
  validateSearch: (search: Record<string, unknown>) => ({ ticket: typeof search.ticket === "string" ? search.ticket : "" }),
  component: SandboxDesktopViewer,
});
