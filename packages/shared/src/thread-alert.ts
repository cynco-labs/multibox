export type ThreadAlertKind = "finished" | "failed" | "needs_you";

export const THREAD_ALERT_TEXT: Record<ThreadAlertKind, string> = {
  finished: "Finished. The reply is ready.",
  failed: "Stopped with an error.",
  needs_you: "Needs you.",
};
