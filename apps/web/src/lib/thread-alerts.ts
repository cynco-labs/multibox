import { THREAD_ALERT_TEXT, type ThreadAlertKind } from "@kael/shared/thread-alert";
import { activeRun, type ThreadRun } from "@kael/shared/thread-run";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { createStoredState } from "#/lib/stored-state";

const APP_NAME = "Kael";
const MAX_ALERT_AGE_MS = 5 * 60_000;

export interface AlertingThread {
  threadId: string;
  projectId: string;
  title?: string;
  unreadAt?: number;
  run?: ThreadRun;
  alert?: { kind: ThreadAlertKind; at: number };
}

const browserAlerts = createStoredState<{ enabled: boolean }>("multibox-browser-alerts", (stored) => ({ enabled: stored.enabled === true }));

export function pageTitle(threads: readonly AlertingThread[] | undefined, activeThreadId: string | undefined) {
  const active = threads?.find((thread) => thread.threadId === activeThreadId);
  const unread = threads?.filter((thread) => thread.unreadAt).length ?? 0;
  const name = active?.title ? `${active.title} · ${APP_NAME}` : APP_NAME;
  return `${unread > 0 ? `(${unread}) ` : ""}${activeRun(active) ? "● " : ""}${name}`;
}

export function newAlerts<T extends AlertingThread>(threads: readonly T[], seen: ReadonlyMap<string, number>, now: number) {
  return threads.filter(({ threadId, alert }) => alert && alert.at !== seen.get(threadId) && now - alert.at < MAX_ALERT_AGE_MS);
}

const alertTimes = (threads: readonly AlertingThread[]) =>
  new Map(threads.flatMap(({ threadId, alert }) => alert ? [[threadId, alert.at] as const] : []));

export function useThreadAlerts(threads: readonly AlertingThread[] | undefined, activeThreadId: string | undefined) {
  const navigate = useNavigate();
  const title = pageTitle(threads, activeThreadId);
  useEffect(() => {
    document.title = title;
    return () => {
      document.title = APP_NAME;
    };
  }, [title]);

  const seenRef = useRef<Map<string, number>>(undefined);
  useEffect(() => {
    if (!threads) return;
    const seen = seenRef.current;
    seenRef.current = new Map([...(seen ?? []), ...alertTimes(threads)]);
    if (!seen || document.hasFocus() || !browserAlerts.read().enabled || notificationPermission() !== "granted") return;
    for (const thread of newAlerts(threads, seen, Date.now())) {
      if (!thread.alert) continue;
      try {
        const notification = new Notification(thread.title ?? "Untitled thread", {
          body: THREAD_ALERT_TEXT[thread.alert.kind],
          tag: `kael-thread-${thread.threadId}`,
          icon: "/favicon.svg",
        });
        notification.onclick = () => {
          window.focus();
          notification.close();
          void navigate({
            to: "/project/$projectId/thread/$threadId",
            params: { projectId: thread.projectId, threadId: thread.threadId },
          });
        };
      } catch (error) {
        console.warn("This browser could not show a notification", error);
      }
    }
  }, [navigate, threads]);
}

function notificationPermission(): NotificationPermission | "unsupported" {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

export function useBrowserAlerts() {
  const { enabled } = useSyncExternalStore(browserAlerts.subscribe, browserAlerts.read, () => browserAlerts.initial);
  const [permission, setPermission] = useState(notificationPermission);
  const setEnabled = async (next: boolean) => {
    const granted = next && permission === "default" ? await Notification.requestPermission() : permission;
    setPermission(granted);
    browserAlerts.update({ enabled: next && granted === "granted" });
  };
  return { enabled: enabled && permission === "granted", permission, setEnabled };
}
