import { isTerminalStatus, type Task } from "./schema";

/** Time added to a plan's step estimates for verification. */
export const VERIFY_OVERHEAD_MINUTES = 0.5;
export const MIN_ETA_MINUTES = 1;
export const MAX_ETA_MINUTES = 480;

/** Whole-task ETA from the plan: the steps' estimates plus verification, rounded up to whole minutes and clamped. */
export function etaFromPlan(steps: ReadonlyArray<{ estimateMinutes: number }>): number {
  const sum = steps.reduce((acc, s) => acc + (Number.isFinite(s.estimateMinutes) ? Math.max(0, s.estimateMinutes) : 0), 0);
  return Math.min(MAX_ETA_MINUTES, Math.max(MIN_ETA_MINUTES, Math.ceil(sum + VERIFY_OVERHEAD_MINUTES)));
}

/** When the task should be done: from when it started running (or was created, while queued) plus its ETA. */
export function etaDeadline(task: Pick<Task, "createdAt" | "startedAt" | "etaMinutes">): Date {
  const from = Date.parse(task.startedAt ?? task.createdAt);
  return new Date(from + task.etaMinutes * 60_000);
}

/** Minutes left until the deadline (negative once overdue); null for a finished task or one waiting on its giver. */
export function remainingMinutes(task: Pick<Task, "status" | "createdAt" | "startedAt" | "etaMinutes">, now: Date): number | null {
  if (isTerminalStatus(task.status) || task.status === "needs_input") return null;
  return (etaDeadline(task).getTime() - now.getTime()) / 60_000;
}

/** "< 1 min", "~7 min", "~1 h", "~2 h 15 min". */
export function formatMinutes(minutes: number): string {
  if (minutes < 1) return "< 1 min";
  const whole = Math.round(minutes);
  if (whole < 60) return `~${whole} min`;
  const h = Math.floor(whole / 60);
  const m = whole % 60;
  return m === 0 ? `~${h} h` : `~${h} h ${m} min`;
}

/** "42s", "3m 05s", "1h 02m". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Default: a running or verifying task whose record has not moved for this long has lost its runner. */
export const STALL_AFTER_MS = 10 * 60_000;
/** A queued task no runner has picked up for this long will not be picked up. */
export const QUEUED_STALL_AFTER_MS = 15 * 60_000;

export function isStalled(task: Pick<Task, "status" | "updatedAt">, now: Date): boolean {
  const idle = now.getTime() - Date.parse(task.updatedAt);
  if (task.status === "running" || task.status === "verifying") return idle > STALL_AFTER_MS;
  if (task.status === "queued") return idle > QUEUED_STALL_AFTER_MS;
  return false;
}
