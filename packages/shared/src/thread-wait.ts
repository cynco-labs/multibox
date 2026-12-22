const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export const MAX_TIMER_WAIT_MS = 7 * 24 * HOUR_MS;
export const MAX_PROCESS_WAIT_MS = 6 * HOUR_MS;
export const MIN_WAIT_MS = MINUTE_MS;
export const MAX_OPEN_WAITS = 5;
export const MAX_WAIT_TURNS = 20;

export interface ThreadWait {
  waitId: string;
  note: string;
  startedAt: number;
  dueAt: number;
  process?: { name: string; sandboxId: string; ended?: { at: number; exitCode?: number } };
}

export function isWaitDue(wait: ThreadWait, now: number) {
  return wait.process?.ended !== undefined || wait.dueAt <= now;
}

export function waitWakeMetadata(waits: ReadonlyArray<Pick<ThreadWait, "waitId">>) {
  return { wait: { waitIds: waits.map(({ waitId }) => waitId) } };
}

export function waitWakeOf(metadata: unknown): string[] | undefined {
  const field = (value: unknown, key: string): unknown =>
    typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  const waitIds = field(field(metadata, "wait"), "waitIds");
  return Array.isArray(waitIds) ? waitIds.filter((id): id is string => typeof id === "string") : undefined;
}

export function waitTimeLabel(at: number, now: number) {
  const date = new Date(at);
  const sameDay = date.toDateString() === new Date(now).toDateString();
  return new Intl.DateTimeFormat(undefined, {
    ...(sameDay ? {} : { weekday: "short", month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function waitDetail(wait: ThreadWait, now: number) {
  if (isWaitDue(wait, now)) return "Resuming";
  const time = waitTimeLabel(wait.dueAt, now);
  return wait.process ? `${wait.process.name} to finish, until ${time} at most` : `Until ${time}`;
}
