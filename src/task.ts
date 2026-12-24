import { etaFromPlan } from "./eta";
import type { LlmResponse } from "./llm";
import {
  STEP_OUTPUT_PREVIEW_CHARS,
  TRACE_MAX_EVENTS,
  TaskSchema,
  type Task,
  type TaskRunner,
  type TaskStatus,
  type TaskStep,
  type TraceEvent,
} from "./schema";
import type { Analysis } from "./analyze";

/** Appends one trace event. Past TRACE_MAX_EVENTS the oldest go, except the first (the task's creation). */
export function appendTrace(task: Task, event: TraceEvent): Task {
  const trace = [...task.trace, event];
  const capped = trace.length > TRACE_MAX_EVENTS ? [trace[0], ...trace.slice(trace.length - TRACE_MAX_EVENTS + 1)] : trace;
  return { ...task, trace: capped, updatedAt: event.at };
}

/** Moves the task to `status` and records the change in the trace. */
export function withStatus(task: Task, status: TaskStatus, at: string, label?: string, phase: TraceEvent["phase"] = "system"): Task {
  return appendTrace({ ...task, status }, { at, phase, kind: "status", status, label: label ?? `Status: ${status.replace("_", " ")}` });
}

export function updateStep(task: Task, stepId: string, patch: Partial<TaskStep>): Task {
  return { ...task, plan: task.plan.map((s) => (s.id === stepId ? { ...s, ...patch } : s)) };
}

export type PriceFn = (model: string, inputTokens: number, outputTokens: number) => number;

/** Adds one model call's tokens (and its price, when the runner knows prices) to the task's usage. */
export function addUsage(task: Task, response: Pick<LlmResponse, "model" | "inputTokens" | "outputTokens">, price?: PriceFn): Task {
  const inputTokens = response.inputTokens ?? 0;
  const outputTokens = response.outputTokens ?? 0;
  const cost = price ? price(response.model, inputTokens, outputTokens) : undefined;
  const usage = {
    ...task.usage,
    calls: task.usage.calls + 1,
    inputTokens: task.usage.inputTokens + inputTokens,
    outputTokens: task.usage.outputTokens + outputTokens,
    ...(cost !== undefined || task.usage.costUsd !== undefined
      ? { costUsd: (task.usage.costUsd ?? 0) + (cost !== undefined && Number.isFinite(cost) ? cost : 0) }
      : {}),
  };
  return { ...task, usage };
}

/** Marks one call that `addUsage` counted as settled: the bill after the run leaves it out. */
export function settleUsage(task: Task, response: Pick<LlmResponse, "model" | "inputTokens" | "outputTokens">, price: PriceFn): Task {
  const inputTokens = response.inputTokens ?? 0;
  const outputTokens = response.outputTokens ?? 0;
  const before = task.usage.settled ?? { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const settled = {
    inputTokens: before.inputTokens + inputTokens,
    outputTokens: before.outputTokens + outputTokens,
    costUsd: before.costUsd + price(response.model, inputTokens, outputTokens),
  };
  return { ...task, usage: { ...task.usage, settled } };
}

export function previewOf(text: string): string {
  return text.length > STEP_OUTPUT_PREVIEW_CHARS ? `${text.slice(0, STEP_OUTPUT_PREVIEW_CHARS)}…` : text;
}

/** The analysis call as the trace records it. */
export interface AnalyzeCall {
  model: string;
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Set when the model's plan could not be used and a one-step default stood in. */
  fellBack?: string;
}

export interface CreateTaskInput {
  id: string;
  prompt: string;
  analysis: Analysis;
  runner: TaskRunner;
  /** The model the plan steps run on. */
  model: string;
  now: Date;
  analyzeCall?: AnalyzeCall;
  price?: PriceFn;
}

function analysisTrace(at: string, call: AnalyzeCall | undefined, label: string): TraceEvent {
  return {
    at,
    phase: "analyze",
    kind: call?.fellBack ? "failed" : "finished",
    label,
    ...(call
      ? {
          model: call.model,
          durationMs: Math.max(0, Math.round(call.durationMs)),
          ...(call.inputTokens !== undefined ? { inputTokens: call.inputTokens } : {}),
          ...(call.outputTokens !== undefined ? { outputTokens: call.outputTokens } : {}),
          ...(call.fellBack ? { detail: call.fellBack.slice(0, 500) } : {}),
        }
      : {}),
  };
}

function planOf(analysis: Analysis): Pick<Task, "plan" | "criteria" | "etaMinutes"> {
  const plan = analysis.steps.map((s, i) => ({
    id: `s${i + 1}`,
    title: s.title,
    status: "pending" as const,
    estimateMinutes: s.estimateMinutes,
  }));
  const criteria = analysis.criteria.map((description, i) => ({ id: `c${i + 1}`, description, status: "pending" as const }));
  return { plan, criteria, etaMinutes: etaFromPlan(plan) };
}

/** A new task from its analysis: `needs_input` when analysis asked questions, otherwise `queued` for a runner. */
export function createTask(input: CreateTaskInput): Task {
  const at = input.now.toISOString();
  const needsInput = input.analysis.needsInput && input.analysis.questions.length > 0;
  const status: TaskStatus = needsInput ? "needs_input" : "queued";
  let task: Task = {
    id: input.id,
    version: 1,
    title: input.analysis.title,
    prompt: input.prompt,
    status,
    runner: input.runner,
    model: input.model,
    ...planOf(input.analysis),
    createdAt: at,
    updatedAt: at,
    questions: needsInput ? input.analysis.questions.map((question) => ({ question })) : [],
    usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
    trace: [{ at, phase: "system", kind: "note", label: `Task created on the ${input.runner.kind} runner` }],
  };
  if (input.analyzeCall) task = addUsage(task, input.analyzeCall, input.price);
  task = appendTrace(task, analysisTrace(at, input.analyzeCall, `Analyzed: ${task.plan.length} step${task.plan.length === 1 ? "" : "s"}, ETA ${task.etaMinutes} min`));
  task = needsInput
    ? withStatus(task, "needs_input", at, `Waiting for answers to ${task.questions.length} question${task.questions.length === 1 ? "" : "s"}`, "analyze")
    : withStatus(task, "queued", at, "Queued for a runner", "plan");
  return TaskSchema.parse(task);
}

/**
 * The giver answered a `needs_input` task: record the answer on every open question, take the plan from the
 * re-analysis (which saw the answers) and queue the task. `kept`: that plan is the one the task had.
 */
export function resumeWithAnswers(task: Task, input: { answer: string; analysis: Analysis; now: Date; analyzeCall?: AnalyzeCall; price?: PriceFn; kept?: boolean }): Task {
  const at = input.now.toISOString();
  const answer = input.answer.slice(0, 4000);
  let next: Task = {
    ...task,
    title: input.analysis.title,
    ...planOf(input.analysis),
    questions: task.questions.map((q) => (q.answer === undefined ? { ...q, answer } : q)),
  };
  next = appendTrace(next, { at, phase: "analyze", kind: "note", label: "Answers received" });
  if (input.analyzeCall) next = addUsage(next, input.analyzeCall, input.price);
  next = appendTrace(next, analysisTrace(at, input.analyzeCall, `${input.kept ? "Plan kept" : "Re-planned"}: ${next.plan.length} step${next.plan.length === 1 ? "" : "s"}, ETA ${next.etaMinutes} min`));
  next = withStatus(next, "queued", at, "Queued for a runner", "plan");
  return TaskSchema.parse(next);
}

/** Ends a task that stopped responding. */
export function markStalled(task: Task, now: Date): Task {
  const at = now.toISOString();
  const failed = withStatus({ ...task, error: "The task stopped responding.", completedAt: at }, "failed", at, "Stopped responding: no runner progress");
  return TaskSchema.parse(failed);
}

/**
 * Ends a task because the person who gave it asked for that. What its finished steps produced stays; a step that was
 * still running goes back to `pending`, since its result will not be kept.
 */
export function markStopped(task: Task, now: Date): Task {
  const at = now.toISOString();
  const plan = task.plan.map((s) => {
    if (s.status !== "running") return s;
    const { startedAt: _startedAt, ...rest } = s;
    return { ...rest, status: "pending" as const };
  });
  return TaskSchema.parse(withStatus({ ...task, plan, completedAt: at }, "stopped", at, "Stopped by the person who asked for it"));
}
