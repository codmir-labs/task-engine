# Codmir Task Engine - AI Reference

This document is optimized for AI assistants to understand and use `@codmir/task-engine`.

## Quick Reference

| Action | Function | Example |
|--------|----------|---------|
| Plan a request | `analyzeTask(provider, input, opts?)` | `const { analysis, call } = await analyzeTask(llm, { prompt })` |
| Create the task | `createTask(input)` | `createTask({ id, prompt, analysis, runner: { kind: 'local' }, model: 'local', now: new Date(), analyzeCall: call })` |
| Run it | `runTask(task, options)` | `const { claimed, task: done, deliverable, notes } = await runTask(task, { provider: llm, onUpdate: save })` |
| Answer its questions | `resumeWithAnswers(task, input)` | `resumeWithAnswers(task, { answer, analysis, now: new Date(), analyzeCall: call })` |
| Fail a dead run | `isStalled(task, now)`, `markStalled(task, now)` | `if (isStalled(t, now)) t = markStalled(t, now)` |
| Time left | `remainingMinutes(task, now)` | `const left = remainingMinutes(t, new Date())` |
| Show a duration | `formatMinutes(min)`, `formatDuration(ms)` | `formatMinutes(t.etaMinutes)` gives `"~4 min"` |
| Check a stored task | `TaskSchema.parse(json)` | `const task = TaskSchema.parse(JSON.parse(row.body))` |
| Use a local model | `openAICompatibleProvider(opts)` | `openAICompatibleProvider({ baseUrl: 'http://127.0.0.1:8080/v1', model: 'local' })` |

## Installation

```bash
npm install @codmir/task-engine zod
```

## The whole loop

```typescript
import { analyzeTask, createTask, resumeWithAnswers, runTask, openAICompatibleProvider } from '@codmir/task-engine';

const llm = openAICompatibleProvider({ baseUrl: 'http://127.0.0.1:8080/v1', model: 'local' });

const { analysis, call } = await analyzeTask(llm, { prompt });
let task = createTask({ id, prompt, analysis, runner: { kind: 'local' }, model: 'local', now: new Date(), analyzeCall: call });

if (task.status === 'needs_input') {
  const answer = await ask(task.questions.map((q) => q.question));
  const again = await analyzeTask(llm, { prompt, answered: task.questions.map((q) => ({ question: q.question, answer })) });
  task = resumeWithAnswers(task, { answer, analysis: again.analysis, now: new Date(), analyzeCall: again.call });
}

const result = await runTask(task, { provider: llm, onUpdate: save, claim });
// result.task.status is 'done' (every criterion passed) or 'failed' (see result.task.verdict and result.task.error)
```

## Rules

- A task ends `done` only through `runTask`'s check. Never set `status` by hand; the functions also append the trace.
- Store every state `onUpdate` receives. The trace in it is the record of the run.
- Pass `claim` whenever more than one runner can pick up the same task.
- `needs_input` waits on a person: ask `task.questions`, then call `analyzeTask` with `answered`, then `resumeWithAnswers`.
- Every function returns a new task; none changes its input.
- `runTask` on a task that is not `queued` does nothing and returns `claimed: false`.
- `analyzeTask` never throws; check `call.fellBack` to know whether the plan is the one-step fallback.

## Statuses

`needs_input` → `queued` → `running` → `verifying` → `done` or `failed`. A stalled task (10 minutes without progress
while running or verifying, 15 while queued) is ended `failed` by `markStalled`. A task its giver ends early is ended
`stopped` by `markStopped`; refuse the run's later writes yourself, for example by throwing from `onUpdate`.

## Task shape

```typescript
{
  id, version: 1, title, prompt, status, runner: { kind: 'cloud' | 'local', label? }, model, etaMinutes,
  createdAt, updatedAt, startedAt?, completedAt?,
  plan: [{ id: 's1', title, status: 'pending' | 'running' | 'done' | 'failed', estimateMinutes, startedAt?, completedAt?, output?, error? }],
  criteria: [{ id: 'c1', description, status: 'pending' | 'passed' | 'failed', note? }],
  questions: [{ question, answer? }],
  verdict?: { passed, summary },
  error?,
  usage: { calls, inputTokens, outputTokens, costUsd? },
  trace: [{ at, phase, kind, label, status?, stepId?, model?, inputTokens?, outputTokens?, durationMs?, detail? }],
}
```

`phase` is `analyze`, `plan`, `execute`, `verify` or `system`. `kind` is `status` for a status change, or `started`,
`finished`, `failed` or `note`.

## Provider interface

```typescript
interface LlmProvider {
  readonly name: string;
  complete(request: {
    system?: string;
    messages: { role: 'user' | 'assistant'; content: string }[];
    maxTokens: number;
    model?: string;
    signal?: AbortSignal;
  }): Promise<{ text: string; model: string; inputTokens?: number; outputTokens?: number }>;
}
```

## runTask options

| Option | Required | Purpose |
|--------|----------|---------|
| `provider` | yes | Runs the plan steps |
| `onUpdate(task)` | yes | Receives every new state |
| `verifier`, `verifierModel` | no | The check's provider and model (default: `provider`) |
| `history` | no | Earlier conversation, oldest first |
| `system` | no | System prompt of the plan steps |
| `claim(running)` | no | Conditional write: store `running` only if still `queued`, return whether it did |
| `step(id, fn)` | no | Durability boundary (ids `start`, `step-s1`…, `verify`) |
| `now()` | no | Clock |
| `stepMaxTokens` | no | Default 8192 |
| `price(model, input, output)` | no | Keeps `usage.costUsd` |
