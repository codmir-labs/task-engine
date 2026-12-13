// Prints the trace of one task, run by the built package (`npm run build` first) against a scripted model, on a clock
// that moves by fixed amounts. The README's "The trace" section is this script's output.
//
//   node examples/trace.mjs
import { analyzeTask, createTask, runTask } from "../dist/index.mjs";

// A provider that answers from a script, in order: the planner's plan, each step's text, the verifier's verdict.
function scripted(replies) {
  return {
    name: "scripted",
    async complete() {
      const next = replies.shift();
      if (!next) throw new Error("no scripted reply left");
      return next;
    },
  };
}

const plan = {
  title: "Release note for version 2.3",
  needsInput: false,
  questions: [],
  steps: [
    { title: "Group the commits into features and fixes", estimateMinutes: 1 },
    { title: "Write the release note", estimateMinutes: 2 },
  ],
  criteria: ["Every commit is covered", "It is written for users, not developers"],
};
const verdict = {
  criteria: [
    { index: 1, passed: true },
    { index: 2, passed: true, note: "Plain language, no commit prefixes." },
  ],
  summary: "Covers all three commits in words a user reads.",
};
const llm = scripted([
  { text: JSON.stringify(plan), model: "local", inputTokens: 412, outputTokens: 96 },
  { text: "Features: export to CSV.\nFixes: uploads retry on a 503; chart contrast in dark mode.", model: "local", inputTokens: 498, outputTokens: 41 },
  {
    text: "## 2.3\n\n**New:** export any table to CSV.\n\n**Fixed:** uploads retry when the server is briefly unavailable, and charts are easier to read in dark mode.",
    model: "local",
    inputTokens: 571,
    outputTokens: 63,
  },
  { text: JSON.stringify(verdict), model: "local", inputTokens: 402, outputTokens: 58 },
]);

// Milliseconds after T0 at which each clock read happens: planning takes 2.4 s, the steps 6.1 s and 11.8 s, the check 3.2 s.
const T0 = Date.parse("2026-12-13T12:00:00.000Z");
const clock = (offsets) => () => new Date(T0 + (offsets.length > 1 ? offsets.shift() : offsets[0]));

const prompt = "Write a release note for version 2.3 from these commits: fix: retry uploads on 503; feat: export to CSV; fix: dark mode contrast on charts";
const planningClock = clock([0, 2400]);
const { analysis, call } = await analyzeTask(llm, { prompt }, { now: () => planningClock().getTime() });
const task = createTask({ id: "task_1", prompt, analysis, runner: { kind: "local", label: "my workstation" }, model: "local", now: new Date(T0 + 2400), analyzeCall: call });

const { task: finished } = await runTask(task, {
  provider: llm,
  onUpdate: async () => {},
  now: clock([3000, 3000, 9100, 9100, 20900, 20900, 24100]),
});

console.log(`status: ${finished.status}, ETA ${finished.etaMinutes} min, usage ${JSON.stringify(finished.usage)}`);
console.log("[");
console.log(finished.trace.map((event) => `  ${JSON.stringify(event)}`).join(",\n"));
console.log("]");
