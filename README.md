# @codmir/task-engine

An LLM task as an executable unit. You give it a request; it plans the work, runs it step by step on any model, checks
the result against success criteria, and records a trace of every step so a UI can show what ran, for how long and at
what token cost.

```
ANALYZE -> PLAN -> EXECUTE -> VERIFY
```

- **ANALYZE** turns the request into a title, an ordered plan, success criteria and an ETA. If the request cannot be
  done well without facts only its giver has, the task waits in `needs_input` with up to three questions instead of
  guessing.
- **EXECUTE** runs each plan step as one focused model pass. Each step sees the earlier steps' results. A failed step
  does not stop the run.
- **VERIFY** checks the deliverable against every criterion. The task is `done` only if all of them pass; otherwise it
  is `failed`, with the reason. A verifier answer that cannot be read counts as a failure, never as a pass.

It runs on any LLM. A provider is one method, `complete({ system, messages, maxTokens })`. An adapter for the OpenAI
chat-completions format is included, which covers llama.cpp's server, Ollama, vLLM, LM Studio and most gateways, so a
team can run tasks on its own hardware. Hosted APIs fit the same interface.

The only dependency is [zod](https://zod.dev).

## Install

```sh
npm install @codmir/task-engine zod
```

## Use

```ts
import { analyzeTask, createTask, runTask, openAICompatibleProvider, formatMinutes } from "@codmir/task-engine";

// A local model served by llama.cpp (`llama-server -m model.gguf --port 8080`) or Ollama (`http://localhost:11434/v1`).
const llm = openAICompatibleProvider({ baseUrl: "http://127.0.0.1:8080/v1", model: "local" });

const prompt = "Write a release note for version 2.3 from these commits: ...";

// ANALYZE + PLAN
const { analysis, call } = await analyzeTask(llm, { prompt });
let task = createTask({
  id: crypto.randomUUID(),
  prompt,
  analysis,
  runner: { kind: "local", label: "my workstation" },
  model: "local",
  now: new Date(),
  analyzeCall: call,
});

if (task.status === "needs_input") {
  console.log("Questions:", task.questions.map((q) => q.question));
  // Ask the giver, then: re-run analyzeTask with `answered`, and resumeWithAnswers(task, { answer, analysis, now }).
} else {
  console.log(`${task.title}: ETA ${formatMinutes(task.etaMinutes)}`);

  // EXECUTE + VERIFY. onUpdate receives every new state: persist it, push it to a UI.
  const { task: finished, deliverable } = await runTask(task, {
    provider: llm,
    onUpdate: async (t) => console.log(t.status, t.trace.at(-1)?.label),
  });
  console.log(finished.status, finished.verdict?.summary);
  console.log(deliverable);
}
```

### Durable runs

`runTask` takes an optional `step(id, fn)` boundary. Each boundary returns plain JSON, and everything between
boundaries is a pure function of those results. So a workflow engine that memoises steps (Inngest's `step.run`,
Temporal activities, your own journal) can resume a task after a crash without calling the model again for the steps
that already finished:

```ts
await runTask(task, { provider, onUpdate, step: (id, fn) => step.run(id, fn) });
```

### Billing and pricing

Every model call adds its tokens to `task.usage`. Pass `price(model, inputTokens, outputTokens)` and the engine also
keeps `usage.costUsd`, so a hosted runner can bill after the run. A local runner can leave it out.

## The task

`TaskSchema` (zod) is the contract. A task carries its status, runner (`cloud` or `local`), model, ETA, plan steps (each
with status, timing and an output preview), criteria (each `pending`, `passed` or `failed`, with a note), the giver's
questions and answers, the verdict, its usage, and the trace.

The trace is a list of events: `{ at, phase, kind, label, status?, stepId?, model?, inputTokens?, outputTokens?,
durationMs?, detail? }`. `phase` is one of `analyze`, `plan`, `execute`, `verify` or `system`. `kind` is `status` for a
status change, or `started`, `finished`, `failed` or `note` for a unit of work. Any runner, in any language, that writes
these events can be shown by the same UI.

Helpers: `etaFromPlan`, `etaDeadline`, `remainingMinutes`, `formatMinutes`, `formatDuration`, `isStalled`,
`markStalled`, `isTerminalStatus`.

## License

Apache-2.0. See [LICENSE](./LICENSE).
