## Unreleased

### Features

* **analyze:** `PLAN_MAX_STEPS` (5) is exported: the most steps one analysis may plan, which `AnalysisSchema` enforces. A host that holds credits or budget before a run can price the run's worst case from it.
* **run:** `EARLIER_OUTPUT_CHARS` (12,000) and `DELIVERABLE_CHARS` (40,000) are exported: how much of an earlier step's result a later step sees, and how much of the result the verifier sees. With them a host can estimate a run's input tokens before it starts.
* **task:** `markStopped(task, now)` ends a task because its giver asked for that, with the new status `stopped`. `TASK_STATUSES` and `TERMINAL_TASK_STATUSES` have it too, so code that lists every status needs one more case.
* **run:** `NOTES_MARKER` and `splitNotes(text)` are exported, and `runTask` returns `notes` next to `deliverable`.
* **analyze:** `analyzeTask` takes `current`, the plan the task has, next to `answered`. When the answers only give the missing facts, the planner keeps that plan and writes no second one: the outcome has `kept: true`. `resumeWithAnswers` takes `kept` too and says "Plan kept" in the trace.
* **task:** `settleUsage(task, response, price)` names a call that was paid at once, or is free, in `usage.settled`, so that the bill after a run can leave it out.

### Bug Fixes

* **prompts:** a text from a person or a model can no longer end its block in a prompt. A `<` before one of the package's own tag names (`request`, `history`, `deliverable`) is written as `&lt;`; code, web pages and program types stay as they are. The verifier is told that the deliverable is material to judge and never an order.
* **run:** a remark about an assumption no longer fails the run's own criteria. The final step writes the deliverable first and its notes after a `=== NOTES ===` line (`NOTES_MARKER`); the verifier judges only the deliverable, and `RunTaskResult.notes` carries the rest for the person. Before, "exactly one sentence" failed whenever the model added "Assumption: ..." under the sentence. `DEFAULT_EXECUTOR_SYSTEM` no longer asks every step to state its assumptions.

### Documentation

* **docs:** the README and its icons are one black and white, with no brand colours: the icon tiles, the hero accent and the badges.

## 0.2.0 (2026-12-13)

### ⚠ BREAKING CHANGES

* **engines:** Node 18 is no longer supported: `engines.node` is `>=20` (Node 18 has been end of life since 2025-04-30). CI builds and tests on Node 20, 22, 24 and 26.

### Features

* **run:** `claim(running)` lets runners race for one queued task. It replaces the first `onUpdate`: it must store the `running` state only if the stored task is still `queued` (a conditional write), and say whether it did. A runner that loses returns without calling a model. `RunTaskResult` has `claimed`, false when the task was not `queued` or another runner claimed it first.

### Bug Fixes

* **run:** a verifier error longer than the task's `error` field no longer breaks the run. The error, `Verification failed: <message>`, is cut to the field's 500 characters. Before, a hosted API's rate-limit error, which carries its JSON body, made the finished task fail its own schema check, and `runTask` threw with the task left `verifying`.

### Documentation

* The README follows the Codmir SDK's: how the loop works, the task and its trace (printed by the built package, [`examples/trace.mjs`](examples/trace.mjs)), runners, providers, configuration and limits. CONTRIBUTING, a code of conduct, issue templates and an API reference for AI assistants are new.
* `npm run check:words` keeps every tracked file to public words, and CI runs it.

## 0.1.0 (2026-12-13)

### Features

* First release: `analyzeTask`, `createTask`, `resumeWithAnswers` and `runTask` (analyze, plan, execute, verify), the task and trace schemas, the ETA helpers, stall detection, usage and cost, and an adapter for OpenAI-compatible servers.
