import { describe, expect, it, vi } from "vitest";
import {
  addUsage,
  NOTES_MARKER,
  PLAN_MAX_STEPS,
  TaskSchema,
  analyzeTask,
  applyVerification,
  buildStepPrompt,
  createTask,
  etaDeadline,
  etaFromPlan,
  fallbackAnalysis,
  formatDuration,
  formatMinutes,
  isStalled,
  isTerminalStatus,
  markStalled,
  markStopped,
  normalizeMessages,
  openAICompatibleProvider,
  parseAnalysis,
  remainingMinutes,
  resumeWithAnswers,
  settleUsage,
  splitNotes,
  runTask,
  type Analysis,
  type LlmProvider,
  type LlmRequest,
  type Task,
} from "../index";

const T0 = new Date("2026-12-13T12:00:00.000Z");

/** A clock that moves one second per call, so durations and orderings are deterministic. */
function clock(start = T0) {
  let t = start.getTime();
  return () => new Date((t += 1000));
}

/** A provider that answers from a script: each call takes the next reply (a string, or an Error to throw). */
function scripted(replies: Array<string | Error>, model = "fake-model"): LlmProvider & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  return {
    name: "fake",
    calls,
    async complete(req) {
      calls.push(req);
      const next = replies.shift();
      if (next === undefined) throw new Error("script ran out");
      if (next instanceof Error) throw next;
      return { text: next, model: req.model ?? model, inputTokens: 100, outputTokens: 20 };
    },
  };
}

const plan2: Analysis = {
  title: "Write a haiku about rain",
  needsInput: false,
  questions: [],
  steps: [
    { title: "Draft three candidate haiku", estimateMinutes: 1 },
    { title: "Pick the best and polish it", estimateMinutes: 1.2 },
  ],
  criteria: ["It is a haiku (5-7-5)", "It is about rain"],
};

function queued(analysis: Analysis = plan2): Task {
  return createTask({ id: "t1", prompt: "a haiku about rain", analysis, runner: { kind: "cloud" }, model: "fake-model", now: T0 });
}

describe("ETA", () => {
  it("sums the step estimates, adds verification, rounds up and clamps", () => {
    expect(etaFromPlan([{ estimateMinutes: 1 }, { estimateMinutes: 1.2 }])).toBe(3);
    expect(etaFromPlan([])).toBe(1);
    expect(etaFromPlan([{ estimateMinutes: 10_000 }])).toBe(480);
    expect(etaFromPlan([{ estimateMinutes: Number.NaN }])).toBe(1);
  });
  it("counts from startedAt once running, from createdAt while queued", () => {
    const t = queued();
    expect(etaDeadline(t).toISOString()).toBe("2026-12-13T12:03:00.000Z");
    expect(remainingMinutes(t, new Date("2026-12-13T12:01:00.000Z"))).toBeCloseTo(2);
    const running = { ...t, status: "running" as const, startedAt: "2026-12-13T12:10:00.000Z" };
    expect(remainingMinutes(running, new Date("2026-12-13T12:14:00.000Z"))).toBeCloseTo(-1);
    expect(remainingMinutes({ ...t, status: "done" as const }, T0)).toBeNull();
    expect(remainingMinutes({ ...t, status: "needs_input" as const }, T0)).toBeNull();
  });
  it("formats minutes and durations", () => {
    expect(formatMinutes(0.4)).toBe("< 1 min");
    expect(formatMinutes(40)).toBe("~40 min");
    expect(formatMinutes(60)).toBe("~1 h");
    expect(formatMinutes(135)).toBe("~2 h 15 min");
    expect(formatDuration(42_000)).toBe("42s");
    expect(formatDuration(185_000)).toBe("3m 05s");
    expect(formatDuration(3_720_000)).toBe("1h 02m");
  });
  it("calls a task stalled only when its status should be moving", () => {
    const t = queued();
    const later = (ms: number) => new Date(Date.parse(t.updatedAt) + ms);
    expect(isStalled(t, later(14 * 60_000))).toBe(false);
    expect(isStalled(t, later(16 * 60_000))).toBe(true);
    expect(isStalled({ ...t, status: "running" }, later(11 * 60_000))).toBe(true);
    expect(isStalled({ ...t, status: "needs_input" }, later(99 * 60_000))).toBe(false);
    expect(isStalled({ ...t, status: "done" }, later(99 * 60_000))).toBe(false);
    const stalled = markStalled({ ...t, status: "running" }, later(11 * 60_000));
    expect(stalled.status).toBe("failed");
    expect(stalled.error).toMatch(/stopped responding/);
  });
});

describe("ANALYZE", () => {
  it("parses a plan out of a reply with prose around the JSON", () => {
    const a = parseAnalysis(`Sure! ${JSON.stringify(plan2)} hope that helps`);
    expect(a?.steps).toHaveLength(2);
    expect(a?.needsInput).toBe(false);
  });
  it("keeps questions only when needsInput is set, and drops them once answered", () => {
    const asking = { ...plan2, needsInput: true, questions: ["Which language?"] };
    expect(parseAnalysis(JSON.stringify(asking))?.questions).toEqual(["Which language?"]);
    expect(parseAnalysis(JSON.stringify(asking), { answered: true })).toMatchObject({ needsInput: false, questions: [] });
    expect(parseAnalysis(JSON.stringify({ ...plan2, needsInput: true, questions: [] }))?.needsInput).toBe(false);
    expect(parseAnalysis(JSON.stringify({ ...plan2, needsInput: false, questions: ["x?"] }))?.questions).toEqual([]);
  });
  it("rejects a reply that is not a plan", () => {
    expect(parseAnalysis("no json here")).toBeNull();
    expect(parseAnalysis(JSON.stringify({ ...plan2, steps: [] }))).toBeNull();
  });
  it("a plan has at most PLAN_MAX_STEPS steps, the number a run's worst case is priced from", () => {
    const step = (n: number) => ({ title: `Step ${n}`, estimateMinutes: 1 });
    const steps = (n: number) => Array.from({ length: n }, (_, i) => step(i + 1));
    expect(PLAN_MAX_STEPS).toBe(5);
    expect(parseAnalysis(JSON.stringify({ ...plan2, steps: steps(PLAN_MAX_STEPS) }))?.steps).toHaveLength(PLAN_MAX_STEPS);
    expect(parseAnalysis(JSON.stringify({ ...plan2, steps: steps(PLAN_MAX_STEPS + 1) }))).toBeNull();
  });
  it("falls back to a one-step plan when the planner fails or answers garbage, and says why in the call", async () => {
    const broken = await analyzeTask(scripted([new Error("boom")]), { prompt: "Fix the login page\nmore detail" });
    expect(broken.analysis).toEqual(fallbackAnalysis("Fix the login page\nmore detail"));
    expect(broken.analysis.title).toBe("Fix the login page");
    expect(broken.call.fellBack).toMatch(/boom/);
    const garbage = await analyzeTask(scripted(["I cannot"]), { prompt: "x" });
    expect(garbage.call.fellBack).toMatch(/not a usable plan/);
    expect(garbage.call.inputTokens).toBe(100);
  });
  it("tells the planner about the answers and forbids new questions", async () => {
    const p = scripted([JSON.stringify(plan2)]);
    await analyzeTask(p, { prompt: "x", answered: [{ question: "Which?", answer: "TypeScript" }] }, { model: "planner" });
    expect(p.calls[0].model).toBe("planner");
    expect(p.calls[0].messages[0].content).toContain("A: TypeScript");
    expect(p.calls[0].messages[0].content).toContain("needsInput must be false");
    expect(p.calls[0].messages[0].content).not.toContain("You already wrote this plan");
  });
  it("shown the plan it has, the planner keeps it, or writes a new one", async () => {
    const input = { prompt: "x", answered: [{ question: "Which?", answer: "TypeScript" }], current: { title: "Old", steps: plan2.steps, criteria: plan2.criteria } };
    const p = scripted(['Sure: {"keep": true}', JSON.stringify(plan2), '{"keep": false}']);
    const kept = await analyzeTask(p, input);
    expect(p.calls[0].messages[0].content).toContain('You already wrote this plan:\n{"title":"Old"');
    expect(kept).toMatchObject({ kept: true, analysis: { title: "Old", steps: plan2.steps, needsInput: false, questions: [] } });
    expect(kept.call.fellBack).toBeUndefined();
    const changed = await analyzeTask(p, input);
    expect(changed.kept).toBeUndefined();
    expect(changed.analysis.title).toBe(plan2.title);
    expect((await analyzeTask(p, input)).call.fellBack).toMatch(/not a usable plan/);
    // Without a plan to keep the word means nothing.
    expect((await analyzeTask(scripted(['{"keep": true}']), { prompt: "x" })).call.fellBack).toMatch(/not a usable plan/);
  });
});

describe("createTask / resumeWithAnswers", () => {
  it("a settled call stays in the usage and is named apart, also when more calls follow", () => {
    const price = (_m: string, i: number, o: number) => (i + o) / 1000;
    const call = { model: "planner", inputTokens: 50, outputTokens: 10 };
    let t = createTask({ id: "t1", prompt: "x", analysis: plan2, runner: { kind: "cloud" }, model: "m", now: T0, analyzeCall: { ...call, durationMs: 1 }, price });
    t = settleUsage(t, call, price);
    t = addUsage(t, { model: "m", inputTokens: 100, outputTokens: 100 }, price);
    expect(t.usage).toEqual({ calls: 2, inputTokens: 150, outputTokens: 110, costUsd: 0.26, settled: { inputTokens: 50, outputTokens: 10, costUsd: 0.06 } });
    expect(settleUsage(t, call, price).usage.settled).toEqual({ inputTokens: 100, outputTokens: 20, costUsd: 0.12 });
    expect(TaskSchema.parse(t).usage).toEqual(t.usage);
  });
  it("queues a clear request with its plan, criteria, ETA, usage and trace", () => {
    const t = createTask({
      id: "t1",
      prompt: "a haiku about rain",
      analysis: plan2,
      runner: { kind: "local", label: "team gpu" },
      model: "m",
      now: T0,
      analyzeCall: { model: "planner", durationMs: 1234, inputTokens: 50, outputTokens: 10 },
      price: (_m, i, o) => (i + o) / 1000,
    });
    expect(TaskSchema.safeParse(t).success).toBe(true);
    expect(t.status).toBe("queued");
    expect(t.etaMinutes).toBe(3);
    expect(t.plan.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(t.criteria.map((c) => c.status)).toEqual(["pending", "pending"]);
    expect(t.usage).toEqual({ calls: 1, inputTokens: 50, outputTokens: 10, costUsd: 0.06 });
    expect(t.trace.map((e) => `${e.phase}:${e.kind}`)).toEqual(["system:note", "analyze:finished", "plan:status"]);
    expect(t.trace[1]).toMatchObject({ model: "planner", durationMs: 1234 });
  });
  it("waits for the giver when analysis asked questions, then re-plans from the answers", () => {
    const asking = createTask({ id: "t2", prompt: "build it", analysis: { ...plan2, needsInput: true, questions: ["Build what?"] }, runner: { kind: "cloud" }, model: "m", now: T0 });
    expect(asking.status).toBe("needs_input");
    expect(asking.questions).toEqual([{ question: "Build what?" }]);
    const resumed = resumeWithAnswers(asking, { answer: "A todo app", analysis: { ...plan2, title: "Build a todo app" }, now: new Date(T0.getTime() + 60_000) });
    expect(resumed.status).toBe("queued");
    expect(resumed.title).toBe("Build a todo app");
    expect(resumed.questions).toEqual([{ question: "Build what?", answer: "A todo app" }]);
    expect(resumed.trace.at(-1)).toMatchObject({ kind: "status", status: "queued" });
  });
});

describe("runTask (EXECUTE -> VERIFY)", () => {
  const passAll = JSON.stringify({ criteria: [{ index: 1, passed: true }, { index: 2, passed: true, note: "rain" }], summary: "Good haiku." });

  it("runs every step in order, feeds earlier results forward, verifies, and ends done", async () => {
    const provider = scripted(["three drafts", "Rain on tin roofs / ...", passAll]);
    const updates: Task[] = [];
    const { task, deliverable } = await runTask(queued(), {
      provider,
      history: [{ role: "assistant", content: "hello" }, { role: "user", content: "earlier" }],
      onUpdate: async (t) => void updates.push(t),
      now: clock(),
      price: () => 0.01,
    });
    expect(task.status).toBe("done");
    expect(deliverable).toBe("Rain on tin roofs / ...");
    expect(task.plan.map((s) => s.status)).toEqual(["done", "done"]);
    expect(task.criteria.map((c) => c.status)).toEqual(["passed", "passed"]);
    expect(task.verdict).toEqual({ passed: true, summary: "Good haiku." });
    expect(task.usage.calls).toBe(3);
    expect(task.usage.costUsd).toBeCloseTo(0.03);
    expect(task.startedAt).toBeDefined();
    expect(task.completedAt).toBeDefined();
    // step 2 saw step 1's output; the leading assistant turn was dropped from history
    expect(provider.calls[1].messages.at(-1)?.content).toContain("three drafts");
    expect(provider.calls[0].messages[0]).toEqual({ role: "user", content: expect.stringContaining("earlier") });
    // every status change is observable, in order
    const statuses = updates.map((u) => u.status).filter((s, i, a) => s !== a[i - 1]);
    expect(statuses).toEqual(["running", "verifying", "done"]);
    // the trace records each step with model, tokens and duration
    const finished = task.trace.filter((e) => e.phase === "execute" && e.kind === "finished");
    expect(finished).toHaveLength(2);
    expect(finished[0]).toMatchObject({ model: "fake-model", inputTokens: 100, outputTokens: 20, durationMs: 1000 });
    expect(TaskSchema.safeParse(task).success).toBe(true);
  });

  it("a failed step does not stop the run; verification still decides", async () => {
    const provider = scripted([new Error("rate limited"), "Final haiku", passAll]);
    const { task } = await runTask(queued(), { provider, onUpdate: async () => {}, now: clock() });
    expect(task.plan.map((s) => s.status)).toEqual(["failed", "done"]);
    expect(task.plan[0].error).toBe("rate limited");
    expect(task.status).toBe("done");
  });

  it("fails when a criterion fails", async () => {
    const half = JSON.stringify({ criteria: [{ index: 1, passed: true }, { index: 2, passed: false, note: "about snow" }], summary: "Off topic." });
    const { task } = await runTask(queued(), { provider: scripted(["a", "b", half]), onUpdate: async () => {}, now: clock() });
    expect(task.status).toBe("failed");
    expect(task.criteria[1]).toMatchObject({ status: "failed", note: "about snow" });
    expect(task.verdict?.passed).toBe(false);
  });

  it("fails without calling the verifier when every step failed", async () => {
    const provider = scripted([new Error("x"), new Error("y")]);
    const { task, deliverable } = await runTask(queued(), { provider, onUpdate: async () => {}, now: clock() });
    expect(deliverable).toBe("");
    expect(provider.calls).toHaveLength(2);
    expect(task.status).toBe("failed");
    expect(task.error).toBe("Every step failed.");
  });

  it("fails when the verifier's answer cannot be read or leaves a criterion out (never assumed passed)", async () => {
    const { task } = await runTask(queued(), { provider: scripted(["a", "b", "looks fine to me"]), onUpdate: async () => {}, now: clock() });
    expect(task.status).toBe("failed");
    const partial = JSON.stringify({ criteria: [{ index: 1, passed: true }], summary: "ok" });
    const second = await runTask(queued(), { provider: scripted(["a", "b", partial]), onUpdate: async () => {}, now: clock() });
    expect(second.task.status).toBe("failed");
  });

  it("a verifier error longer than the error field still ends the task failed, with the error cut to fit", async () => {
    // A rate-limit error from a hosted API carries its whole JSON body in the message: well past the field's 500.
    const rateLimited = new Error(`429 ${'{"type":"error","error":{"type":"rate_limit_error"}} '.repeat(20)}`);
    const states: string[] = [];
    const { task } = await runTask(queued(), {
      provider: scripted(["a", "b"]),
      verifier: scripted([rateLimited]),
      onUpdate: async (t) => void states.push(t.status),
      now: clock(),
    });
    expect(task.status).toBe("failed");
    expect(task.error?.startsWith("Verification failed: 429")).toBe(true);
    expect(task.error?.length).toBeLessThanOrEqual(500);
    expect(TaskSchema.safeParse(task).success).toBe(true);
    expect(states.at(-1)).toBe("failed");
  });

  it("uses a separate verifier and model when given", async () => {
    const verifier = scripted([passAll], "small-model");
    const { task } = await runTask(queued(), { provider: scripted(["a", "b"]), verifier, verifierModel: "small", onUpdate: async () => {}, now: clock() });
    expect(verifier.calls[0].model).toBe("small");
    expect(task.trace.find((e) => e.phase === "verify" && e.kind === "finished")?.model).toBe("small");
  });

  it("a runner that loses the claim runs nothing; the winner runs through onUpdate", async () => {
    const loser = scripted([]);
    const onUpdate = vi.fn(async () => {});
    const lost = await runTask(queued(), { provider: loser, onUpdate, claim: async () => false, now: clock() });
    expect(lost.claimed).toBe(false);
    expect(lost.task.status).toBe("queued");
    expect(loser.calls).toHaveLength(0);
    expect(onUpdate).not.toHaveBeenCalled();
    const claims: string[] = [];
    const won = await runTask(queued(), { provider: scripted(["a", "b", passAll]), onUpdate, claim: async (t) => (claims.push(t.status), true), now: clock() });
    expect(won.claimed).toBe(true);
    expect(claims).toEqual(["running"]);
    expect(won.task.status).toBe("done");
    expect(onUpdate.mock.calls.map((c) => (c as unknown as [Task])[0].status)).not.toContain(undefined);
  });

  it("does nothing to a task that is not queued", async () => {
    const asking = createTask({ id: "t3", prompt: "x", analysis: { ...plan2, needsInput: true, questions: ["?"] }, runner: { kind: "cloud" }, model: "m", now: T0 });
    const onUpdate = vi.fn();
    const r = await runTask(asking, { provider: scripted([]), onUpdate });
    expect(r.task).toBe(asking);
    expect(r.claimed).toBe(false);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("replays from durable step results without calling the model again", async () => {
    const memo = new Map<string, unknown>();
    const durable = async <T,>(id: string, fn: () => Promise<T>): Promise<T> => {
      if (memo.has(id)) return JSON.parse(JSON.stringify(memo.get(id))) as T;
      const v = await fn();
      memo.set(id, v);
      return v;
    };
    const first = scripted(["a", "b", passAll]);
    const one = await runTask(queued(), { provider: first, onUpdate: async () => {}, step: durable, now: clock() });
    const replay = scripted([]);
    const two = await runTask(queued(), { provider: replay, onUpdate: async () => {}, step: durable, now: clock() });
    expect(replay.calls).toHaveLength(0);
    expect(two.task).toEqual(one.task);
    expect(two.deliverable).toBe("b");
  });
});

describe("helpers", () => {
  it("normalizes history for any backend", () => {
    expect(
      normalizeMessages([
        { role: "assistant", content: "greeting" },
        { role: "user", content: "a" },
        { role: "user", content: "b" },
        { role: "assistant", content: "  " },
        { role: "assistant", content: "c" },
      ]),
    ).toEqual([
      { role: "user", content: "a\n\nb" },
      { role: "assistant", content: "c" },
    ]);
  });
  it("applies a verification only when every criterion is judged", () => {
    const criteria = queued().criteria;
    expect(applyVerification(criteria, "{}")).toBeNull();
    expect(applyVerification(criteria, JSON.stringify({ criteria: [{ index: 2, passed: true }, { index: 1, passed: false }], summary: "s" }))?.criteria.map((c) => c.status)).toEqual(["failed", "passed"]);
  });
  it("caps the trace and keeps the creation event", async () => {
    let t = queued();
    const { appendTrace } = await import("../task");
    for (let i = 0; i < 250; i++) t = appendTrace(t, { at: T0.toISOString(), phase: "system", kind: "note", label: `n${i}` });
    expect(t.trace).toHaveLength(200);
    expect(t.trace[0].label).toMatch(/Task created/);
    expect(t.trace.at(-1)?.label).toBe("n249");
  });
});

describe("openAICompatibleProvider (local runners: llama.cpp, Ollama, vLLM)", () => {
  it("posts chat-completions with the system turn first and reads text and usage", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify({ model: "qwen2.5", choices: [{ message: { content: "hi" } }], usage: { prompt_tokens: 7, completion_tokens: 2 } }), { status: 200 }),
    );
    const p = openAICompatibleProvider({ baseUrl: "http://127.0.0.1:8080/v1/", model: "qwen2.5", apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch });
    const r = await p.complete({ system: "sys", messages: [{ role: "user", content: "yo" }], maxTokens: 64 });
    expect(r).toEqual({ text: "hi", model: "qwen2.5", inputTokens: 7, outputTokens: 2 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:8080/v1/chat/completions");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer k");
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: "qwen2.5", max_tokens: 64, messages: [{ role: "system" }, { role: "user", content: "yo" }] });
  });
  it("throws on an HTTP error or a reply with no content", async () => {
    const bad = openAICompatibleProvider({ baseUrl: "http://x/v1", model: "m", fetchImpl: (async () => new Response("", { status: 503 })) as unknown as typeof fetch });
    await expect(bad.complete({ messages: [], maxTokens: 1 })).rejects.toThrow(/503/);
    const empty = openAICompatibleProvider({ baseUrl: "http://x/v1", model: "m", fetchImpl: (async () => new Response(JSON.stringify({ choices: [] }), { status: 200 })) as unknown as typeof fetch });
    await expect(empty.complete({ messages: [], maxTokens: 1 })).rejects.toThrow(/no message content/);
  });
});

describe("notes after the deliverable", () => {
  const sentence = "Waves fold the light into foam.";
  const assumption = "Assumption: I read short as under ten words.";
  const finalText = `${sentence}\n\n${NOTES_MARKER}\n${assumption}`;
  const oneSentence = {
    criteria: [{ index: 1, passed: true }, { index: 2, passed: true }],
    summary: "ok",
  };

  /** A verifier that fails any deliverable of more than one sentence, as the one in the field did. */
  function strictVerifier() {
    const calls: LlmRequest[] = [];
    const verifier: LlmProvider = {
      name: "strict",
      async complete(req) {
        calls.push(req);
        const text = /<deliverable>\n([\s\S]*?)\n<\/deliverable>/.exec(req.messages[0].content)?.[1] ?? "";
        const sentences = text.split(/[.!?]+/).filter((p) => p.trim()).length;
        const passed = sentences <= 1;
        return { text: JSON.stringify({ ...oneSentence, criteria: oneSentence.criteria.map((c) => ({ ...c, passed })) }), model: "v" };
      },
    };
    return Object.assign(verifier, { calls });
  }

  it("the final step's prompt names the marker and asks for the deliverable alone", () => {
    const t = queued();
    const last = buildStepPrompt(t, 1, ["draft"]);
    expect(last).toContain(NOTES_MARKER);
    expect(last).toMatch(/deliverable first and put nothing else in it/);
    expect(buildStepPrompt(t, 0, [])).not.toContain(NOTES_MARKER);
  });

  it("splits into the deliverable and the notes, or keeps the whole text without a marker", () => {
    expect(splitNotes(finalText)).toEqual({ deliverable: sentence, notes: assumption });
    expect(splitNotes("no marker here")).toEqual({ deliverable: "no marker here", notes: "" });
    expect(splitNotes(`text with ${NOTES_MARKER} inline`)).toEqual({ deliverable: `text with ${NOTES_MARKER} inline`, notes: "" });
  });

  it("an empty deliverable falls back to the steps' text, as before", async () => {
    const verifier = strictVerifier();
    const res = await runTask(queued(), {
      provider: scripted(["first draft", `${NOTES_MARKER}\nonly notes`]),
      verifier,
      onUpdate: async () => {},
      now: clock(),
    });
    expect(res.deliverable).toContain("first draft");
    expect(res.notes).toBe("");
  });

  it("judges the deliverable without the notes, so a one-sentence answer with an assumption ends done", async () => {
    const verifier = strictVerifier();
    const res = await runTask(queued(), {
      provider: scripted(["a draft", finalText]),
      verifier,
      onUpdate: async () => {},
      now: clock(),
    });
    const prompt = verifier.calls[0].messages[0].content;
    expect(prompt).toContain(sentence);
    expect(prompt).not.toContain(assumption);
    expect(prompt).not.toContain(NOTES_MARKER);
    expect(res.task.status).toBe("done");
    expect(res.deliverable).toBe(sentence);
    expect(res.notes).toBe(assumption);
  });
});

describe("markStopped", () => {
  it("ends the task, keeps what finished, and puts the running step back with no start time", async () => {
    const seen: Task[] = [];
    const queued = createTask({ id: "t", prompt: "p", analysis: plan2, runner: { kind: "cloud" }, model: "m", now: T0 });
    await runTask(queued, { provider: scripted(["draft", "final", "x"]), now: clock(), onUpdate: async (t) => void seen.push(t) });
    const midway = seen.find((t) => t.plan[0].status === "done" && t.plan[1].status === "running")!;
    const stopped = markStopped(midway, new Date("2026-12-13T13:00:00.000Z"));

    expect(stopped.status).toBe("stopped");
    expect(isTerminalStatus(stopped.status)).toBe(true);
    expect(stopped.completedAt).toBe("2026-12-13T13:00:00.000Z");
    expect(stopped.plan[0]).toEqual(midway.plan[0]);
    expect(stopped.plan[1]).toMatchObject({ status: "pending" });
    expect(stopped.plan[1]).not.toHaveProperty("startedAt");
    expect(stopped.usage).toEqual(midway.usage);
    expect(stopped.trace.slice(0, -1)).toEqual(midway.trace);
    expect(stopped.trace.at(-1)).toMatchObject({ kind: "status", status: "stopped", label: "Stopped by the person who asked for it" });
    expect(remainingMinutes(stopped, T0)).toBeNull();
  });
});
