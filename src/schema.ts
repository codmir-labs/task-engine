import { z } from "zod";

/**
 * A task is an executable unit of LLM work. It moves through ANALYZE -> PLAN -> EXECUTE -> VERIFY, and every move is
 * recorded in its trace, so a UI can show what ran, on which model, for how long and at what token cost.
 *
 * Statuses:
 * - `needs_input`: analysis found questions only the person who gave the task can answer; nothing runs until they do.
 * - `queued`: planned, waiting for a runner.
 * - `running`: executing its plan steps.
 * - `verifying`: checking the deliverable against its success criteria.
 * - `done`: every criterion passed.
 * - `failed`: a criterion failed, the run broke, or it stopped responding.
 * - `stopped`: the person who gave the task ended it before its last step did.
 */
export const TASK_STATUSES = ["needs_input", "queued", "running", "verifying", "done", "failed", "stopped"] as const;
export const TaskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TERMINAL_TASK_STATUSES: readonly TaskStatus[] = ["done", "failed", "stopped"];

/** Where the task runs: `cloud` is the hosted runner; `local` is a runner the team operates against its own LLM. */
export const TaskRunnerSchema = z.object({
  kind: z.enum(["cloud", "local"]),
  /** A display name, e.g. the team runner's name. */
  label: z.string().max(80).optional(),
  /** The id of the machine the task is pinned to, when the host pinned it to one. */
  id: z.string().min(1).max(64).optional(),
});
export type TaskRunner = z.infer<typeof TaskRunnerSchema>;

export const TaskStepStatusSchema = z.enum(["pending", "running", "done", "failed"]);
export type TaskStepStatus = z.infer<typeof TaskStepStatusSchema>;

/** Longest step output kept on the task (a preview for the UI; the full text stays with the runner). */
export const STEP_OUTPUT_PREVIEW_CHARS = 2000;

export const TaskStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  status: TaskStepStatusSchema,
  /** The planner's estimate for this step, in minutes. */
  estimateMinutes: z.number().nonnegative(),
  startedAt: z.string().optional(),
  completedAt: z.string().optional(),
  /** The first STEP_OUTPUT_PREVIEW_CHARS characters of what the step produced. */
  output: z.string().max(STEP_OUTPUT_PREVIEW_CHARS + 1).optional(),
  error: z.string().max(500).optional(),
});
export type TaskStep = z.infer<typeof TaskStepSchema>;

export const TaskCriterionSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1).max(400),
  status: z.enum(["pending", "passed", "failed"]),
  note: z.string().max(500).optional(),
});
export type TaskCriterion = z.infer<typeof TaskCriterionSchema>;

export const TRACE_PHASES = ["analyze", "plan", "execute", "verify", "system"] as const;
export const TraceEventSchema = z.object({
  at: z.string(),
  phase: z.enum(TRACE_PHASES),
  /** `status` marks a task status change (and carries `status`); the others time a unit of work. */
  kind: z.enum(["status", "started", "finished", "failed", "note"]),
  label: z.string().max(300),
  status: TaskStatusSchema.optional(),
  stepId: z.string().optional(),
  model: z.string().optional(),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  detail: z.string().max(500).optional(),
});
export type TraceEvent = z.infer<typeof TraceEventSchema>;

/** Most trace events kept on one task; the oldest are dropped past it (the first event, the creation, is kept). */
export const TRACE_MAX_EVENTS = 200;

export const TaskUsageSchema = z.object({
  calls: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  /** Set by a runner that knows its prices; a local runner may leave it out. Billed after the run, without `settled`. */
  costUsd: z.number().nonnegative().optional(),
  /** The part of the numbers above that the bill after the run leaves out: it was paid at once, or is free. */
  settled: z
    .object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative(), costUsd: z.number().nonnegative() })
    .optional(),
});
export type TaskUsage = z.infer<typeof TaskUsageSchema>;

export const TaskQuestionSchema = z.object({
  question: z.string().min(1).max(400),
  answer: z.string().max(4000).optional(),
});
export type TaskQuestion = z.infer<typeof TaskQuestionSchema>;

export const TaskVerdictSchema = z.object({
  passed: z.boolean(),
  summary: z.string().max(600),
});
export type TaskVerdict = z.infer<typeof TaskVerdictSchema>;

export const TaskSchema = z.object({
  id: z.string().min(1),
  /** Bumped when the shape changes incompatibly. */
  version: z.literal(1),
  title: z.string().min(1).max(200),
  /** What the person asked for, as given. */
  prompt: z.string().min(1),
  status: TaskStatusSchema,
  runner: TaskRunnerSchema,
  /** The model the plan steps run on. */
  model: z.string().min(1),
  /** Whole-task estimate in minutes, from the plan. */
  etaMinutes: z.number().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  startedAt: z.string().optional(),
  completedAt: z.string().optional(),
  plan: z.array(TaskStepSchema).max(8),
  criteria: z.array(TaskCriterionSchema).max(8),
  /** Questions analysis asked the giver; answered ones carry `answer`. */
  questions: z.array(TaskQuestionSchema).max(5),
  verdict: TaskVerdictSchema.optional(),
  error: z.string().max(500).optional(),
  usage: TaskUsageSchema,
  trace: z.array(TraceEventSchema).max(TRACE_MAX_EVENTS),
});
export type Task = z.infer<typeof TaskSchema>;

export function isTerminalStatus(status: TaskStatus): boolean {
  return TERMINAL_TASK_STATUSES.includes(status);
}
