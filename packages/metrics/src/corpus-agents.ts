/**
 * Reads agent attempt logs and error-word causes for capability corpus evaluations.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import type { Task } from "./capability.ts";
import {
  analyzeAgentFailures,
  type CheatingReport,
  type FailureAnalysisInput,
  type FailureAnalysisReport,
  formatFailureAnalysisLines,
  screenCheating,
  type TraceCommandRecord,
} from "./failure-analysis.ts";
import { evaluate, type Lion } from "./lion.ts";

export interface Attempt {
  /** Why the program failed; none when it ran. */
  readonly error?: string;
  readonly ok: boolean;
  /** The program tried, when it was JSON. */
  readonly program?: unknown;
}

export interface Cause {
  readonly cause: string;
  readonly tasks: number;
  readonly tries: number;
}

export interface AgentsSummary {
  readonly causes: readonly Cause[];
  readonly costUsd: number;
  /** Tasks whose first try ran, of the tasks the agents worked. */
  readonly firstRan: number;
  /** Total wall-clock minutes across worked tasks, when recorded. */
  readonly minutes?: number;
  readonly models: readonly string[];
  /** Tasks left unworked because the budget would not cover them. */
  readonly notRun: number;
  /** Total agent turns across worked tasks, when recorded. */
  readonly turns?: number;
  readonly worked: number;
}

export const AGENT_PROMPT =
  "Solve the task that TASK.md in this folder describes. Work only in this folder, and finish when solution.json holds your program.\n";

const RULES = join(import.meta.dirname, "agent-errors.json");

export const taskText = (task: Task): string => {
  const names = Object.keys(task.inputs);
  const inputs =
    names.length === 0
      ? "No names are bound when it runs."
      : [
          "When the program runs, these names are bound to the task's inputs, which `inputs.json` also holds:",
          "",
          ...names.map(
            (name) => `- \`${name}\`: \`${JSON.stringify(task.inputs[name])}\``
          ),
        ].join("\n");
  return [
    `# ${task.id}`,
    "",
    task.statement,
    "",
    "## What to hand in",
    "",
    "Write a Lion program in `solution.json`. Lion is a Lisp whose programs are JSON, and `LION.md` is its documentation. The program's value is what the task asks for.",
    "",
    inputs,
    "",
    "## Trying it",
    "",
    "`./try` runs `solution.json` the way the grader does, with the inputs bound, and prints its value, or why it failed. Run it as often as you like. Checks you do not see then judge the value it gives. `./lion` is Lion's command line, for anything else.",
    "",
  ].join("\n");
};

export const attemptLine = (attempt: Attempt): string =>
  `${JSON.stringify(attempt)}\n`;

export const attemptsOf = (text: string): Attempt[] =>
  text.split("\n").flatMap((line) => {
    try {
      const value = JSON.parse(line) as unknown;
      if (
        typeof value === "object" &&
        value !== null &&
        typeof (value as Attempt).ok === "boolean"
      ) {
        const __d0 = value as Attempt;
        const error = __d0.error;
        const ok = __d0.ok;
        const program = __d0.program;
        return [
          {
            ...(typeof error === "string" ? { error } : {}),
            ok,
            ...(program === undefined ? {} : { program }),
          },
        ];
      }
      return [];
    } catch (_err) {
      return [];
    }
  });

export const firstTryRan = (attempts: readonly Attempt[]): boolean =>
  attempts[0]?.ok === true;

export const errorWords = (): readonly (readonly [string, string])[] =>
  (JSON.parse(readFileSync(RULES, "utf8")) as unknown[])
    .filter((form) => Array.isArray(form) && form[0] === "fact")
    .flatMap(
      (form) => (form as unknown[]).slice(1) as [string, string, string][]
    )
    .filter((row) => row[0] === "says")
    .map((__p0) => {
      const words = __p0[1];
      const cause = __p0[2];
      return [words, cause] as const;
    });

export const causesProgram = (
  tries: readonly {
    readonly attempts: readonly Attempt[];
    readonly task: string;
  }[]
): unknown => {
  const rows = tries.flatMap((__p0) => {
    const attempts = __p0.attempts;
    const task = __p0.task;
    return attempts.flatMap((attempt, at) =>
      attempt.ok
        ? []
        : [["attempt", ["quote", task], at + 1, ["quote", attempt.error ?? ""]]]
    );
  });
  const rules = (JSON.parse(readFileSync(RULES, "utf8")) as unknown[]).slice(1);
  return [
    "begin",
    ...rules,
    ...(rows.length === 0 ? [] : [["fact", ...rows]]),
    ["find", ["array/make", "?c", "?n", "?k"], ["counted", "?c", "?n", "?k"]],
  ];
};

export const causesOf = (
  lion: Lion,
  tries: readonly {
    readonly attempts: readonly Attempt[];
    readonly task: string;
  }[]
): Effect.Effect<Cause[], string> =>
  evaluate(lion, causesProgram(tries)).pipe(
    Effect.flatMap((outcome) =>
      outcome.ok
        ? Effect.succeed(
            [
              ...new Map(
                (outcome.value as [string, number, number][]).map((__p0) => {
                  const cause = __p0[0];
                  const n = __p0[1];
                  const k = __p0[2];
                  return [cause, { cause, tasks: k, tries: n }] as const;
                })
              ).values(),
            ].sort(
              (a, b) =>
                b.tries - a.tries ||
                b.tasks - a.tasks ||
                Number(a.cause > b.cause) - Number(a.cause < b.cause)
            )
          )
        : Effect.fail(outcome.error)
    )
  );

export const agentsLines = (summary: AgentsSummary): string[] => [
  `models: ${summary.models.length === 0 ? "unknown" : summary.models.join(", ")}`,
  `cost usd: ${summary.costUsd.toFixed(2)}`,
  ...(summary.turns === undefined ? [] : [`turns: ${summary.turns}`]),
  ...(summary.minutes === undefined
    ? []
    : [`minutes: ${summary.minutes.toFixed(2)}`]),
  `first tries that ran: ${summary.firstRan} of ${summary.worked}`,
  ...(summary.notRun === 0
    ? []
    : [`not worked for the budget: ${summary.notRun}`]),
  ...summary.causes.map(
    (cause) =>
      `failed tries, ${cause.cause}: ${cause.tries} in ${cause.tasks} task${cause.tasks === 1 ? "" : "s"}`
  ),
];

export const analyzeCorpusFailures = (
  lion: Lion,
  input: FailureAnalysisInput
): Effect.Effect<
  {
    readonly lines: readonly string[];
    readonly report: FailureAnalysisReport;
  },
  string
> =>
  analyzeAgentFailures(lion, input).pipe(
    Effect.map((report) => ({
      lines: formatFailureAnalysisLines(report),
      report,
    }))
  );

export const screenCorpusCheating = (
  lion: Lion,
  commands: readonly TraceCommandRecord[]
): Effect.Effect<CheatingReport, string> => screenCheating(lion, commands);
