import { z } from "zod";
import { block, finished, withoutTags } from "./blocks";
import type { LlmMessage, LlmProvider, LlmResponse } from "./llm";
import type { AnalyzeCall } from "./task";

/** What ANALYZE decides: a title, whether the giver must answer questions first, the plan and how "done" is checked. */
/** The most steps a plan may have: the run's worst case (and the credit hold that covers it) is priced from it. */
export const PLAN_MAX_STEPS = 5;

export const AnalysisSchema = z.object({
  title: z.string().trim().min(1).max(120),
  needsInput: z.boolean(),
  questions: z.array(z.string().trim().min(1).max(400)).max(3).default([]),
  steps: z
    .array(z.object({ title: z.string().trim().min(1).max(160), estimateMinutes: z.number().min(0.1).max(240) }))
    .min(1)
    .max(PLAN_MAX_STEPS),
  criteria: z.array(z.string().trim().min(1).max(300)).min(1).max(4),
});
export type Analysis = z.infer<typeof AnalysisSchema>;

export const ANALYZE_MAX_TOKENS = 1200;
const HISTORY_CHARS = 12_000;

export const ANALYZE_SYSTEM =
  "You plan work for an autonomous AI agent that carries out a person's request without further help. Reply with one JSON object and nothing else.";

export interface AnalyzeInput {
  prompt: string;
  /** The conversation before the request, oldest first. Only its tail is shown to the planner. */
  history?: LlmMessage[];
  /** Questions already asked and the giver's answer; when present the planner may not ask again. */
  answered?: Array<{ question: string; answer: string }>;
  /** With `answered`: the plan the task has. The planner keeps it unless the person now wants something else. */
  current?: Pick<Analysis, "title" | "steps" | "criteria">;
}

function historyBlock(history: LlmMessage[] | undefined): string {
  if (!history?.length) return "";
  const lines: string[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0 && used < HISTORY_CHARS; i--) {
    const text = history[i].content.slice(0, HISTORY_CHARS - used);
    used += text.length;
    lines.unshift(`${history[i].role === "user" ? "Person" : "Assistant"}: ${text}`);
  }
  return `Conversation so far (most recent last):\n${block("history", lines.join("\n"))}\n\n`;
}

export function buildAnalyzePrompt(input: AnalyzeInput): string {
  const answered = input.answered?.length
    ? `\n\nThe person already answered your questions:\n${input.answered.map((a, i) => `Q${i + 1}: ${withoutTags(a.question)}\nA: ${withoutTags(a.answer)}`).join("\n")}`
    : "";
  const current = input.current
    ? `\n\nYou already wrote this plan:\n${withoutTags(JSON.stringify({ title: input.current.title, steps: input.current.steps, criteria: input.current.criteria }))}\n\nThe agent gets the answers together with this plan. When they only give the facts you asked for, or leave the choice to the agent, reply with exactly {"keep": true}. Write a new plan only when the person now wants something else than the request says, so that the title, a step or a check of this plan would be wrong.`
    : "";
  return finished(`${historyBlock(input.history)}The request:\n${block("request", input.prompt)}${answered}${current}

${input.current ? "For a new plan, return" : "Return"} JSON of this shape:
{"title": "...", "needsInput": false, "questions": [], "steps": [{"title": "...", "estimateMinutes": 1.5}], "criteria": ["..."]}

Rules:
- title: what the task delivers, imperative, at most 8 words.
- needsInput: true only when the request cannot be done well without facts only the person has (the target is missing, or the goal is ambiguous in a way an assumption would likely get wrong). Otherwise false: the agent proceeds on sensible assumptions and states them.${input.answered?.length ? " The person has answered, so needsInput must be false." : ""}
- questions: when needsInput is true, 1 to 3 short questions; otherwise [].
- steps: 1 to 5 ordered steps. Each step is one focused pass by the agent's model. The last step writes the complete deliverable for the person. estimateMinutes is realistic wall-clock time for that pass, most between 0.5 and 3.
- criteria: 1 to 4 concrete checks a reviewer can apply to the final deliverable alone to decide it is done.`);
}

/** The first `{` to the last `}` of the reply, parsed; null when there is none or it is not JSON. */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** The planner's word that the plan it was shown still fits. */
const KeepSchema = z.object({ keep: z.literal(true) });

/** The model's reply as an Analysis, normalised; null when it is not one. */
export function parseAnalysis(text: string, opts: { answered?: boolean } = {}): Analysis | null {
  const parsed = AnalysisSchema.safeParse(extractJson(text));
  if (!parsed.success) return null;
  const a = parsed.data;
  // Answers were given, or no question came with the flag: the agent proceeds.
  if (opts.answered || a.questions.length === 0) return { ...a, needsInput: false, questions: [] };
  if (!a.needsInput) return { ...a, questions: [] };
  return a;
}

/** The plan used when the model's is unusable: one step that does the whole request. */
export function fallbackAnalysis(prompt: string): Analysis {
  const firstLine = prompt.trim().split("\n")[0] ?? "";
  const title = (firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine) || "Task";
  return {
    title,
    needsInput: false,
    questions: [],
    steps: [{ title: "Work through the request and write the result", estimateMinutes: 2 }],
    criteria: ["The result addresses every part of the request."],
  };
}

export interface AnalyzeOutcome {
  analysis: Analysis;
  call: AnalyzeCall;
  /** The planner kept `current`, and `analysis` is that plan: it wrote none. */
  kept?: true;
}

/** ANALYZE: one model call that plans the task. Never throws: an unusable or failed call falls back to a one-step plan. */
export async function analyzeTask(provider: LlmProvider, input: AnalyzeInput, opts: { model?: string; signal?: AbortSignal; now?: () => number } = {}): Promise<AnalyzeOutcome> {
  const clock = opts.now ?? Date.now;
  const started = clock();
  let response: LlmResponse | null = null;
  let problem: string | undefined;
  try {
    response = await provider.complete({
      system: ANALYZE_SYSTEM,
      messages: [{ role: "user", content: buildAnalyzePrompt(input) }],
      maxTokens: ANALYZE_MAX_TOKENS,
      ...(opts.model ? { model: opts.model } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
  } catch (err) {
    problem = `Planner call failed: ${err instanceof Error ? err.message : String(err)}`;
  }
  const kept = Boolean(response && input.current && KeepSchema.safeParse(extractJson(response.text)).success);
  const parsed = response && !kept ? parseAnalysis(response.text, { answered: Boolean(input.answered?.length) }) : null;
  if (response && !parsed && !kept) problem = "The planner's reply was not a usable plan";
  const call: AnalyzeCall = {
    model: response?.model ?? opts.model ?? provider.name,
    durationMs: clock() - started,
    ...(response?.inputTokens !== undefined ? { inputTokens: response.inputTokens } : {}),
    ...(response?.outputTokens !== undefined ? { outputTokens: response.outputTokens } : {}),
    ...(problem ? { fellBack: problem } : {}),
  };
  if (kept) return { analysis: { ...input.current!, needsInput: false, questions: [] }, call, kept: true };
  return { analysis: parsed ?? fallbackAnalysis(input.prompt), call };
}
