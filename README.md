<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg">
    <img alt="Codmir Task Engine: analyze, plan, execute, verify, Apache 2.0" src="docs/assets/hero-light.svg" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@codmir/task-engine"><img alt="npm version" src="https://img.shields.io/npm/v/@codmir/task-engine?style=for-the-badge&logo=npm&logoColor=white&label=npm&color=171717"></a>
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-171717?style=for-the-badge"></a>
  <a href="#requirements"><img alt="Node.js 20 or later, tested on 20, 22, 24 and 26" src="https://img.shields.io/badge/node-%3E%3D20-171717?style=for-the-badge&logo=nodedotjs&logoColor=white"></a>
  <a href="#typescript"><img alt="Types included" src="https://img.shields.io/badge/types-included-171717?style=for-the-badge&logo=typescript&logoColor=white"></a>
  <a href="#typescript"><img alt="ESM and CommonJS" src="https://img.shields.io/badge/ESM%20%2B%20CJS-dual%20build-171717?style=for-the-badge"></a>
</p>

<p align="center">
  <a href="#typescript"><img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-171717?style=flat-square&logo=typescript&logoColor=white"></a>
  <a href="#the-task"><img alt="Zod 4" src="https://img.shields.io/badge/Zod-4-171717?style=flat-square&logo=zod&logoColor=white"></a>
  <a href="#openai-compatible-servers"><img alt="OpenAI-compatible servers" src="https://img.shields.io/badge/OpenAI-compatible-171717?style=flat-square"></a>
  <a href="#openai-compatible-servers"><img alt="llama.cpp server" src="https://img.shields.io/badge/llama.cpp-server-171717?style=flat-square"></a>
  <a href="#openai-compatible-servers"><img alt="Ollama" src="https://img.shields.io/badge/Ollama-%2Fv1-171717?style=flat-square&logo=ollama&logoColor=white"></a>
  <a href="#openai-compatible-servers"><img alt="vLLM" src="https://img.shields.io/badge/vLLM-OpenAI%20server-171717?style=flat-square"></a>
  <a href="#durable-runs"><img alt="Durable step boundaries" src="https://img.shields.io/badge/durable-step%20boundaries-171717?style=flat-square"></a>
  <a href="#the-trace"><img alt="A trace of up to 200 events" src="https://img.shields.io/badge/trace-200%20events-171717?style=flat-square"></a>
</p>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a> ·
  <a href="#the-task"><b>The task</b></a> ·
  <a href="#runners"><b>Runners</b></a> ·
  <a href="#providers"><b>Providers</b></a> ·
  <a href="#configuration"><b>Configuration</b></a> ·
  <a href="#faq"><b>FAQ</b></a> ·
  <a href="https://codmir.com"><b>codmir.com</b></a>
</p>

An LLM task as an executable unit, from the [Codmir](https://codmir.com) platform. You give it a request: it plans the
work, runs it step by step on any model, checks the result against success criteria and records a trace of every step,
so a UI can show what ran, for how long and at what token cost. A task is `done` only when the check passes.

```bash
npm install @codmir/task-engine zod
```

> [!NOTE]
> This page documents the `main` branch. If something below is missing from the version you installed, compare
> `npm view @codmir/task-engine version` with the `version` in [`package.json`](package.json) and read
> [CHANGELOG.md](CHANGELOG.md).

<details>
<summary><b>Contents</b></summary>

- [Why Codmir Task Engine](#why-codmir-task-engine)
- [Quick start](#quick-start)
- [How it works](#how-it-works): [the loop](#the-loop), [one `runTask` call](#one-runtask-call), [statuses](#statuses)
- [The task](#the-task): [the trace](#the-trace), [the ETA](#the-eta)
- [Runners](#runners): [durable runs](#durable-runs), [racing runners](#racing-runners), [stalled tasks](#stalled-tasks), [questions first](#questions-first), [billing after the run](#billing-after-the-run)
- [Providers](#providers): [OpenAI-compatible servers](#openai-compatible-servers), [your own provider](#your-own-provider)
- [Configuration](#configuration): [`runTask`](#runtask-options), [`analyzeTask`](#analyzetask-options), [`createTask`](#createtask-input), [limits](#limits)
- [API](#api)
- [TypeScript](#typescript)
- [Requirements](#requirements)
- [FAQ](#faq)
- [Repository layout](#repository-layout)
- [Development](#development): [releasing](#releasing)
- [License](#license)

</details>

## Why Codmir Task Engine

<table>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/analyze.svg" width="40" height="40" alt=""><br>
<b>Analyze</b><br>
One model call turns a request into a title, up to 5 steps with minute estimates, up to 4 success criteria and an ETA. A reply it cannot read becomes a one-step plan; it never throws.
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/questions.svg" width="40" height="40" alt=""><br>
<b>Asks before guessing</b><br>
When the request needs facts only its giver has, the task waits in <code>needs_input</code> with up to 3 questions; <code>resumeWithAnswers</code> plans again with the answers.
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/execute.svg" width="40" height="40" alt=""><br>
<b>Execute</b><br>
Each plan step is one model call that sees the earlier steps' results. A failed step is recorded and the run goes on; the check decides.
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/verify.svg" width="40" height="40" alt=""><br>
<b>Verify</b><br>
The result is checked against every criterion, and the task is <code>done</code> only when all pass. Nothing produced, or a verdict that cannot be read, is a failure, never a pass.
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/tracing.svg" width="40" height="40" alt=""><br>
<b>Trace</b><br>
Every status change and model call is an event with its phase, model, tokens and duration, up to 200 per task, so any UI can draw the run.
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/eta.svg" width="40" height="40" alt=""><br>
<b>ETA</b><br>
The plan's estimates plus half a minute for the check, from 1 to 480 minutes, with <code>remainingMinutes</code>, <code>formatMinutes</code> and <code>isStalled</code> for a live card.
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/durable.svg" width="40" height="40" alt=""><br>
<b>Durable runs</b><br>
Pass your workflow engine's <code>step(id, fn)</code>: after a crash the run resumes after the last finished step without calling the model for it again.
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/claim.svg" width="40" height="40" alt=""><br>
<b>One runner per task</b><br>
<code>claim</code> stores <code>running</code> only if the task is still <code>queued</code>. A runner that loses the race returns <code>claimed: false</code> without calling a model.
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/providers.svg" width="40" height="40" alt=""><br>
<b>Any LLM</b><br>
A provider is one method, <code>complete()</code>. The included adapter speaks the OpenAI format of llama.cpp, Ollama, vLLM, LM Studio and most gateways.
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/usage.svg" width="40" height="40" alt=""><br>
<b>Billed after the run</b><br>
Every call's tokens add up in <code>task.usage</code>; pass <code>price(model, input, output)</code> and the engine keeps <code>costUsd</code> as well.
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/typescript.svg" width="40" height="40" alt=""><br>
<b>Typed contract</b><br>
<code>TaskSchema</code> and <code>TraceEventSchema</code> in Zod 4: check a task you read back from storage, whatever runner wrote it.
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/package.svg" width="40" height="40" alt=""><br>
<b>Small</b><br>
One dependency, <code>zod</code>. ES module and CommonJS builds with type declarations; nothing runs on import, and nothing is stored or sent but through your callbacks.
</td>
</tr>
</table>

## Quick start

**1. Install.**

```bash
npm install @codmir/task-engine zod
```

**2. Point it at a model.** Any server that speaks the OpenAI chat-completions format works as it is:

```ts
import { openAICompatibleProvider } from "@codmir/task-engine";

// llama.cpp: `llama-server -m model.gguf --port 8080`. Ollama: http://localhost:11434/v1
const llm = openAICompatibleProvider({ baseUrl: "http://127.0.0.1:8080/v1", model: "local" });
```

**3. Analyze the request and create the task.**

```ts
import { analyzeTask, createTask, formatMinutes } from "@codmir/task-engine";

const prompt = "Write a release note for version 2.3 from these commits: ...";
const { analysis, call } = await analyzeTask(llm, { prompt });
const task = createTask({
  id: crypto.randomUUID(),
  prompt,
  analysis,
  runner: { kind: "local", label: "my workstation" },
  model: "local",
  now: new Date(),
  analyzeCall: call,
});
console.log(`${task.title}: ETA ${formatMinutes(task.etaMinutes)}`); // Release note for version 2.3: ETA ~4 min
```

If the request needs facts only its giver has, `task.status` is `needs_input` and `task.questions` holds them: see
[Questions first](#questions-first).

**4. Run it.** `onUpdate` receives every new state of the task: store it, and push it to a UI.

```ts
import { runTask } from "@codmir/task-engine";

const { task: finished, deliverable } = await runTask(task, {
  provider: llm,
  onUpdate: async (t) => saveTask(t),
});
console.log(finished.status, finished.verdict?.summary); // "done" or "failed", and why
console.log(deliverable);
```

**5. Show it.** The task carries everything a card needs: its status, plan, criteria, [trace](#the-trace) and usage.
While it runs, `remainingMinutes(task, new Date())` counts down to its ETA.

## How it works

### The loop

One request becomes one task. ANALYZE is one model call that returns a plan, EXECUTE is one call per plan step, and
VERIFY is one more. Nothing else calls a model, and nothing in the package stores or sends anything: storage is your
`onUpdate`, transport is your provider.

```mermaid
flowchart LR
    R["A request<br/>prompt and history"] --> A["analyzeTask()<br/>one model call"]
    A --> C["createTask()"]
    C -->|"questions"| N["needs_input<br/>up to 3 questions"]
    N -->|"the giver answers,<br/>analyzeTask() again"| RA["resumeWithAnswers()"]
    C -->|"no questions"| Q["queued"]
    RA --> Q
    subgraph run["runTask()"]
        direction TB
        S0["start<br/>claim() or onUpdate()"] --> S1["step-s1 … step-sN<br/>one model call each"] --> V["verify<br/>one model call"]
    end
    Q --> S0
    V -->|"every criterion passed"| D["done"]
    V -->|"a criterion failed, nothing produced,<br/>or a verdict that cannot be read"| F["failed"]
```

### One `runTask` call

The step ids below are the ones `runTask` passes to `step(id, fn)`, as named in [`src/run.ts`](src/run.ts).

```mermaid
sequenceDiagram
    autonumber
    participant W as Your runner
    participant RT as runTask()
    participant S as step(id, fn)
    participant P as provider
    participant V as verifier
    participant DB as claim() and onUpdate()

    W->>RT: runTask(task, options)
    RT->>S: step("start")
    S->>DB: claim(running), or onUpdate(running) with no claim
    alt another runner claimed it first
        DB-->>RT: false
        RT-->>W: claimed false, nothing ran
    else claimed
        loop each plan step s1 to sN
            RT->>S: step("step-sN")
            S->>DB: onUpdate(step running)
            S->>P: complete(system, history and the step prompt)
            P-->>S: text, model, tokens
            S->>DB: onUpdate(step done, or failed with its error)
        end
        RT->>S: step("verify")
        S->>DB: onUpdate(verifying)
        S->>V: complete(the criteria and the deliverable)
        V-->>S: a verdict per criterion and a summary, as JSON
        S->>DB: onUpdate(done or failed, with the verdict)
        RT-->>W: claimed true, the task and the deliverable
    end
```

When every step failed there is nothing to check: the task fails with `Every step failed.` and the verifier is not
called.

### Statuses

```mermaid
stateDiagram-v2
    [*] --> needs_input: analysis asked questions
    [*] --> queued: analysis asked none
    needs_input --> queued: resumeWithAnswers()
    queued --> running: runTask() claims it
    running --> verifying: every plan step ran
    verifying --> done: every criterion passed
    verifying --> failed: a criterion failed, or the check failed
    running --> failed: stalled 10 min
    queued --> failed: stalled 15 min
    queued --> stopped: the giver stops it
    running --> stopped: the giver stops it
    verifying --> stopped: the giver stops it
    done --> [*]
    failed --> [*]
    stopped --> [*]
```

| Status | Meaning | Set by |
| --- | --- | --- |
| `needs_input` | Waits for the giver's answers | `createTask`, when analysis asked questions |
| `queued` | Ready for a runner | `createTask`, `resumeWithAnswers` |
| `running` | A runner claimed it and runs the plan | `runTask` |
| `verifying` | The result is checked against the criteria | `runTask` |
| `done` | Every criterion passed | `runTask` |
| `failed` | A criterion failed, nothing was produced, the check failed or could not be read, or the task stalled | `runTask`, `markStalled` |
| `stopped` | The giver ended it before its last step did | `markStopped` |

## The task

`TaskSchema` (Zod) is the contract. A task is plain JSON: store it anywhere, and check one you read back with
`TaskSchema.parse`, whatever runner wrote it.

| Field | Type | What it holds |
| --- | --- | --- |
| `id` | string | Yours: the id you give `createTask` |
| `version` | `1` | The shape's version, raised on an incompatible change |
| `title` | string | From the analysis |
| `prompt` | string | The request, as given |
| `status` | `needs_input` … `failed` | See [Statuses](#statuses) |
| `runner` | `{ kind: "cloud" \| "local", label? }` | Where it runs; `label` is for display |
| `model` | string | The model the plan steps run on |
| `etaMinutes` | number | From the plan: see [The ETA](#the-eta) |
| `createdAt`, `updatedAt`, `startedAt?`, `completedAt?` | ISO 8601 strings | `updatedAt` moves with every trace event |
| `plan` | up to 8 steps | `{ id, title, status, estimateMinutes, startedAt?, completedAt?, output?, error? }`, ids `s1`, `s2`, …; `output` keeps the first 2,000 characters |
| `criteria` | up to 8 | `{ id, description, status: "pending" \| "passed" \| "failed", note? }`, ids `c1`, `c2`, … |
| `questions` | up to 5 | `{ question, answer? }` |
| `verdict` | optional | `{ passed, summary }`, set by VERIFY |
| `error` | optional | Why it failed |
| `usage` | object | `{ calls, inputTokens, outputTokens, costUsd? }` |
| `trace` | up to 200 events | See [The trace](#the-trace) |

### The trace

| Field | When | What it holds |
| --- | --- | --- |
| `at` | always | ISO 8601 time |
| `phase` | always | `analyze`, `plan`, `execute`, `verify` or `system` |
| `kind` | always | `status` for a status change; `started`, `finished`, `failed` or `note` for a unit of work |
| `label` | always | A line for people |
| `status` | `kind` is `status` | The new status |
| `stepId` | a plan step's events | `s1`, `s2`, … |
| `model`, `inputTokens`, `outputTokens`, `durationMs` | a model call | What answered, its tokens and how long it took |
| `detail` | a failure | The error |

The trace below was printed by the built package, by [`examples/trace.mjs`](examples/trace.mjs): a two-step task on a
scripted model, on a clock that moves by fixed amounts. CI runs the script on every push.

```text
status: done, ETA 4 min, usage {"calls":4,"inputTokens":1883,"outputTokens":258}
```

```json
[
  {"at":"2026-12-13T12:00:02.400Z","phase":"system","kind":"note","label":"Task created on the local runner"},
  {"at":"2026-12-13T12:00:02.400Z","phase":"analyze","kind":"finished","label":"Analyzed: 2 steps, ETA 4 min","model":"local","inputTokens":412,"outputTokens":96,"durationMs":2400},
  {"at":"2026-12-13T12:00:02.400Z","phase":"plan","kind":"status","label":"Queued for a runner","status":"queued"},
  {"at":"2026-12-13T12:00:03.000Z","phase":"execute","kind":"status","label":"Running","status":"running"},
  {"at":"2026-12-13T12:00:03.000Z","phase":"execute","kind":"started","label":"Group the commits into features and fixes","stepId":"s1"},
  {"at":"2026-12-13T12:00:09.100Z","phase":"execute","kind":"finished","label":"Group the commits into features and fixes","stepId":"s1","model":"local","inputTokens":498,"outputTokens":41,"durationMs":6100},
  {"at":"2026-12-13T12:00:09.100Z","phase":"execute","kind":"started","label":"Write the release note","stepId":"s2"},
  {"at":"2026-12-13T12:00:20.900Z","phase":"execute","kind":"finished","label":"Write the release note","stepId":"s2","model":"local","inputTokens":571,"outputTokens":63,"durationMs":11800},
  {"at":"2026-12-13T12:00:20.900Z","phase":"verify","kind":"status","label":"Verifying against the success criteria","status":"verifying"},
  {"at":"2026-12-13T12:00:24.100Z","phase":"verify","kind":"finished","label":"Every criterion passed","model":"local","inputTokens":402,"outputTokens":58,"durationMs":3200},
  {"at":"2026-12-13T12:00:24.100Z","phase":"verify","kind":"status","label":"Done","status":"done"}
]
```

Past 200 events the oldest are dropped, except the first one, the task's creation. Any runner, in any language, that
writes these events can be shown by the same UI.

### The ETA

`etaFromPlan` adds up the steps' estimates, adds half a minute for the check and rounds up, between 1 and 480 minutes.
The deadline counts from `startedAt` once the task runs, and from `createdAt` while it is queued.

| Function | Returns |
| --- | --- |
| `etaFromPlan(steps)` | Whole minutes |
| `etaDeadline(task)` | A `Date` |
| `remainingMinutes(task, now)` | Minutes to the deadline, negative once overdue; `null` for a finished task or one waiting on its giver |
| `formatMinutes(minutes)` | `"< 1 min"`, `"~7 min"`, `"~1 h"`, `"~2 h 15 min"` |
| `formatDuration(ms)` | `"42s"`, `"3m 05s"`, `"1h 02m"` |

## Runners

A runner is whatever calls `runTask`: a worker process, a workflow engine, a serverless function, a team's own
machine. The engine keeps no state between calls, so a task can move between them.

### Durable runs

`runTask` takes `step(id, fn)`. Each call returns plain JSON, and everything between the calls is a pure function of
what they returned. So a workflow engine that memoizes steps can resume a task after a crash without calling the model
again for the steps that finished. The ids are `start`, `step-s1` to `step-sN`, and `verify`.

```ts
// Inside an Inngest function, a Temporal workflow or a journal of your own: anything with a memoized step.
await runTask(task, { provider: llm, onUpdate: saveTask, step: (id, fn) => step.run(id, fn) });
```

Read the task inside a step as well, so that a replay sees it as it was when the run began.

### Racing runners

When more than one runner may pick up a task, such as a pool of workers, or a workflow engine with a fallback, pass
`claim`. It replaces the first `onUpdate`: it must store the `running` state only if the stored task is still
`queued`, and say whether it did. A runner that loses gets `claimed: false` back, and nothing ran.

```ts
const claim = async (running: Task) => {
  const result = await db.query(
    "UPDATE tasks SET body = $2 WHERE id = $1 AND body->>'status' = 'queued'",
    [running.id, JSON.stringify(running)],
  );
  return result.rowCount === 1;
};

const { claimed } = await runTask(task, { provider: llm, onUpdate: saveTask, claim });
```

### Stalled tasks

A runner can die in the middle of a task. `isStalled(task, now)` is true for a `running` or `verifying` task whose
`updatedAt` has not moved for 10 minutes, and for a `queued` task no runner picked up within 15. `markStalled(task,
now)` ends it `failed` with `The task stopped responding.` Check when you read a task, on a poll for example:

```ts
if (isStalled(task, new Date())) await saveTask(markStalled(task, new Date()));
```

### Stopping a task

`markStopped(task, now)` ends a task because the person who gave it asked for that. What its finished steps produced
stays, and a step that was still running goes back to `pending`. The run itself does not know: refuse its later writes,
for example by throwing from `onUpdate` once the stored task is `stopped`. `runTask` then ends before the next model
call.

```ts
await saveTask(markStopped(task, new Date()));
```

### Questions first

When the request cannot be done well without facts only its giver has, analysis asks up to 3 questions and the task
waits in `needs_input`. Ask the giver, plan again with the answers, and queue it:

```ts
if (task.status === "needs_input") {
  const answer = await askTheGiver(task.questions.map((q) => q.question));
  const answered = task.questions.map((q) => ({ question: q.question, answer }));
  const { analysis, call } = await analyzeTask(llm, { prompt: task.prompt, answered });
  task = resumeWithAnswers(task, { answer, analysis, now: new Date(), analyzeCall: call });
}
```

With `answered` given, the planner may not ask again, so the task always comes back `queued`.

### Billing after the run

Every model call adds its tokens to `task.usage`. Pass `price(model, inputTokens, outputTokens)` to `runTask`, and to
`createTask` for the analysis call, and the engine keeps `usage.costUsd` as well, so a hosted runner can bill after
the run. A local runner can leave it out. `settleUsage` names a call that was paid at once, or is free, in
`usage.settled`, which the bill after the run leaves out.

```ts
// Your prices, in US dollars per million tokens.
const PRICES: Record<string, { input: number; output: number }> = { "big-model": { input: 3, output: 15 } };
const price = (model: string, input: number, output: number) => {
  const p = PRICES[model] ?? { input: 0, output: 0 };
  return (input * p.input + output * p.output) / 1_000_000;
};
```

## Providers

A provider is one method:

```ts
interface LlmProvider {
  readonly name: string; // for traces, e.g. "local"
  complete(request: LlmRequest): Promise<LlmResponse>;
}
// LlmRequest:  { system?, messages: { role: "user" | "assistant"; content }[], maxTokens, model?, signal? }
// LlmResponse: { text, model, inputTokens?, outputTokens? }
```

The plan steps run on `provider`, the check on `verifier` (by default the same) with `verifierModel`, and analysis on
the provider you give `analyzeTask`, so each phase can use its own model.

### OpenAI-compatible servers

`openAICompatibleProvider({ baseUrl, model, apiKey?, name?, fetchImpl? })` posts to `${baseUrl}/chat/completions`
with `stream: false`, sends `Authorization: Bearer <apiKey>` when there is a key, and reads the tokens from
`usage.prompt_tokens` and `usage.completion_tokens`. It throws on an answer that is not 2xx and on a reply without
message content.

| Server | `baseUrl` |
| --- | --- |
| llama.cpp (`llama-server`) | `http://127.0.0.1:8080/v1` |
| Ollama | `http://localhost:11434/v1` |
| vLLM (`vllm serve`) | `http://localhost:8000/v1` |
| LM Studio | `http://localhost:1234/v1` |

Most hosted gateways speak the same format: give their base URL and key.

### Your own provider

For an API with a format of its own, write the method:

```ts
import type { LlmProvider } from "@codmir/task-engine";

const gateway: LlmProvider = {
  name: "gateway",
  async complete({ system, messages, maxTokens, model, signal }) {
    const res = await fetch("https://llm.example.com/v1/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.LLM_KEY}` },
      body: JSON.stringify({ model: model ?? "default", system, messages, max_tokens: maxTokens }),
      signal,
    });
    if (!res.ok) throw new Error(`gateway answered HTTP ${res.status}`);
    const body = await res.json();
    return { text: body.text, model: body.model, inputTokens: body.usage?.input, outputTokens: body.usage?.output };
  },
};
```

A throw from `complete` never ends a run on its own: a step that throws is recorded as failed and the next one runs, a
planner that throws falls back to a one-step plan, and a verifier that throws fails the task with the reason.

## Configuration

### `runTask` options

| Option | Default | What it does |
| --- | --- | --- |
| `provider` | required | Runs the plan steps |
| `onUpdate(task)` | required | Receives every new state of the task: store it here |
| `verifier` | `provider` | Checks the result |
| `verifierModel` | the verifier's own | The model for the check |
| `history` | `[]` | The conversation before the request, oldest first; empty and leading assistant turns are dropped, and same-role turns merged |
| `system` | `DEFAULT_EXECUTOR_SYSTEM` | The system prompt of the plan steps |
| `claim(running)` | none | A conditional write for racing runners: see [Racing runners](#racing-runners) |
| `step(id, fn)` | runs `fn` | A durability boundary: see [Durable runs](#durable-runs) |
| `now()` | `new Date()` | The clock |
| `stepMaxTokens` | `8192` | `maxTokens` of each plan step |
| `price(model, input, output)` | none | Keeps `usage.costUsd`: see [Billing after the run](#billing-after-the-run) |

It returns `{ claimed, task, deliverable, notes }`. `claimed` is false when the task was not `queued`, or another runner
claimed it first: nothing ran. `deliverable` is the final step's text, every step's text when the final one failed,
and `""` when nothing was produced. The final step writes the deliverable first and, only if it assumed something, a
line `=== NOTES ===` (`NOTES_MARKER`) followed by its notes. `deliverable` is the part before that line, the only part
the verifier judges, so a remark about an assumption cannot fail a criterion such as "exactly one sentence". `notes` is
the part after it, `""` when there is none: show it to the person next to the result. `splitNotes(text)` does the split.

### `analyzeTask` options

`analyzeTask(provider, input, { model?, signal?, now? })` returns `{ analysis, call }` and never throws. A failed call
or a reply it cannot use falls back to a one-step plan (`Work through the request and write the result`, 2 minutes,
one criterion), `call.fellBack` says why, and the trace records the analysis as `failed`.

| Input | What it is |
| --- | --- |
| `prompt` | The request |
| `history` | The conversation before it; the planner sees its last 12,000 characters |
| `answered` | The questions already asked and their answers; the planner may not ask again |
| `current` | With `answered`: the plan the task has. The planner keeps it when the answers only give the missing facts, and the outcome then says `kept` |

### `createTask` input

| Field | What it is |
| --- | --- |
| `id` | Yours |
| `prompt` | The request |
| `analysis` | From `analyzeTask` |
| `runner` | `{ kind: "cloud" \| "local", label? }` |
| `model` | The model the plan steps run on |
| `now` | The creation time |
| `analyzeCall` | From `analyzeTask`: its model, tokens and duration go into the trace and the usage |
| `price` | As in `runTask`, for the analysis call |

### Limits

| Limit | Value | Where |
| --- | --- | --- |
| Plan steps from one analysis | 1 to 5, each estimated at 0.1 to 240 minutes | `PLAN_MAX_STEPS`, `AnalysisSchema` |
| Success criteria from one analysis | 1 to 4 | `AnalysisSchema` |
| Questions from one analysis | up to 3 | `AnalysisSchema` |
| Steps, criteria and questions on a task | up to 8, 8 and 5 | `TaskSchema` |
| Tokens per call: analysis, step, check | 1,200, 8,192 and 1,500 | `ANALYZE_MAX_TOKENS`, `STEP_MAX_TOKENS` (`stepMaxTokens`), `VERIFY_MAX_TOKENS` |
| An earlier step's result, as a later step sees it | the first 12,000 characters | `EARLIER_OUTPUT_CHARS` |
| The result, as the verifier sees it | the first 40,000 characters | `DELIVERABLE_CHARS` |
| A step's output kept on the task | the first 2,000 characters | `STEP_OUTPUT_PREVIEW_CHARS` |
| Trace | 200 events, the first always kept | `TRACE_MAX_EVENTS` |
| ETA | 1 to 480 minutes | `MIN_ETA_MINUTES`, `MAX_ETA_MINUTES` |
| Stalled | 10 minutes without progress while running or verifying, 15 while queued | `STALL_AFTER_MS`, `QUEUED_STALL_AFTER_MS` |
| `error`, `verdict.summary`, a criterion's `note` | 500, 600 and 500 characters | `TaskSchema` |

## API

Everything is exported from the package root.

| Group | Exports |
| --- | --- |
| Run | `runTask`, `normalizeMessages`, `buildStepPrompt`, `buildVerifyPrompt`, `applyVerification`, `DEFAULT_EXECUTOR_SYSTEM`, `VERIFY_SYSTEM`, `STEP_MAX_TOKENS`, `VERIFY_MAX_TOKENS`, `EARLIER_OUTPUT_CHARS`, `DELIVERABLE_CHARS`, `NOTES_MARKER`, `splitNotes` |
| Analyze | `analyzeTask`, `buildAnalyzePrompt`, `parseAnalysis`, `fallbackAnalysis`, `extractJson`, `AnalysisSchema`, `ANALYZE_SYSTEM`, `ANALYZE_MAX_TOKENS`, `PLAN_MAX_STEPS` |
| Task state, each returning a new task | `createTask`, `resumeWithAnswers`, `markStalled`, `markStopped`, `appendTrace`, `withStatus`, `updateStep`, `addUsage`, `settleUsage`, `previewOf` |
| ETA and time | `etaFromPlan`, `etaDeadline`, `remainingMinutes`, `isStalled`, `formatMinutes`, `formatDuration`, `VERIFY_OVERHEAD_MINUTES`, `MIN_ETA_MINUTES`, `MAX_ETA_MINUTES`, `STALL_AFTER_MS`, `QUEUED_STALL_AFTER_MS` |
| Schemas | `TaskSchema`, `TaskStatusSchema`, `TaskRunnerSchema`, `TaskStepSchema`, `TaskStepStatusSchema`, `TaskCriterionSchema`, `TraceEventSchema`, `TaskUsageSchema`, `TaskQuestionSchema`, `TaskVerdictSchema`, `TASK_STATUSES`, `TERMINAL_TASK_STATUSES`, `TRACE_PHASES`, `TRACE_MAX_EVENTS`, `STEP_OUTPUT_PREVIEW_CHARS`, `isTerminalStatus` |
| Providers | `openAICompatibleProvider` |

The prompt builders and the verdict parser are exported for a runner that makes the model calls itself.

## TypeScript

Every schema comes with its type: `Task`, `TaskStatus`, `TaskStep`, `TaskCriterion`, `TraceEvent`, `TaskUsage`,
`TaskRunner`, `TaskQuestion`, `TaskVerdict` and `Analysis`, and so do the inputs: `RunTaskOptions`, `RunTaskResult`,
`StepRunner`, `CreateTaskInput`, `AnalyzeInput`, `AnalyzeOutcome`, `AnalyzeCall`, `PriceFn`, `LlmProvider`,
`LlmRequest`, `LlmResponse`, `LlmMessage` and `OpenAICompatibleOptions`. The package is compiled with `strict` on and
ships declarations for both builds; its `exports` map gives `import` and `require` each their own.

## Requirements

- Node.js 20 or later (`engines` in [`package.json`](package.json)); the CI workflow builds and tests on Node 20, 22,
  24 and 26. The package imports nothing from Node: only `openAICompatibleProvider` uses the global `fetch`.
- One runtime dependency: `zod` 4.
- TypeScript 5 or later, optional.
- A model: any OpenAI-compatible server, or a provider you write.

## FAQ

<details>
<summary><b>Does the package call a model, or the network, on its own?</b></summary>

No. It calls only the provider you pass, and only from `analyzeTask` and `runTask`. Nothing runs on import.

</details>

<details>
<summary><b>Where is the task stored?</b></summary>

Wherever `onUpdate` and `claim` put it. The task is plain JSON; `TaskSchema.parse` checks one you read back.

</details>

<details>
<summary><b>What happens when a step fails?</b></summary>

It is recorded with its error, the next step runs, and the check decides. When every step failed there is nothing to
check: the task fails with `Every step failed.` and the verifier is not called.

</details>

<details>
<summary><b>Can a task end <code>done</code> when the verifier's answer is garbled?</b></summary>

No. A reply that cannot be read, or that leaves a criterion out, fails every criterion. Only an explicit pass on every
criterion ends a task `done`.

</details>

<details>
<summary><b>Can the check run on a smaller model?</b></summary>

Yes: pass `verifier`, `verifierModel`, or both.

</details>

<details>
<summary><b>Does it stream?</b></summary>

No. Every call is one complete request (`stream: false` in the OpenAI-compatible adapter). A UI follows a run through
`onUpdate`, which gets a new state before and after each step.

</details>

## Repository layout

| Path | What it holds |
| --- | --- |
| [`src/schema.ts`](src/schema.ts) | The task, its steps, criteria, trace events, usage and verdict, as Zod schemas |
| [`src/analyze.ts`](src/analyze.ts) | ANALYZE: the planner's prompt, its reply parser and the one-step fallback |
| [`src/task.ts`](src/task.ts) | Creating a task, answers, usage, stalls and the trace |
| [`src/run.ts`](src/run.ts) | EXECUTE and VERIFY: `runTask` |
| [`src/eta.ts`](src/eta.ts) | The ETA, deadlines, stalls and formatting |
| [`src/llm.ts`](src/llm.ts) | The provider interface and the OpenAI-compatible adapter |
| [`src/__tests__/`](src/__tests__) | The tests |
| [`examples/trace.mjs`](examples/trace.mjs) | Prints [the trace](#the-trace) of one task from the built package |
| [`scripts/`](scripts) | `check-public-words.mjs` and its rules: no ticket key, private name or personal address in a tracked file |
| [`docs/assets/`](docs/assets) | This page's hero and icons |
| [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | Typecheck, the public-words check, tests, build and the example, on Node 20, 22, 24 and 26, on every push and pull request to `main` |
| [CHANGELOG.md](CHANGELOG.md) | Released changes |
| [AI_REFERENCE.md](AI_REFERENCE.md) | The API in short, written for AI assistants |
| [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | How to contribute |

## Development

```bash
git clone https://github.com/codmir-labs/task-engine.git
cd task-engine
npm ci
npm run build
npm test
```

| Script | What it runs |
| --- | --- |
| `npm run build` | tsup: ES module and CommonJS builds with type declarations |
| `npm test` | Vitest |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run check:words` | No ticket key, private name or personal address in a tracked file or its name; CI runs it |

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request, and report bugs in
[GitHub Issues](https://github.com/codmir-labs/task-engine/issues).

### Releasing

A push or a merge to `main` runs the CI checks and never releases. A maintainer releases from a clean checkout of
`main`: the `version` in `package.json` and the newest heading of `CHANGELOG.md` name the release, and `npm publish`
publishes it. `prepublishOnly` runs the public-words check, the typecheck, the tests and the build first. Then the
published commit is tagged `v<version>`, and its CHANGELOG entry becomes the GitHub release.

## License

[Apache-2.0](LICENSE)
