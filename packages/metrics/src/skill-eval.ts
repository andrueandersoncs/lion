// Generated from specs/metrics/skill-eval.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure scoring and grading logic for Lion skill evaluations.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export interface Graded {
  readonly costUsd: number | undefined;
  readonly failures: readonly string[];
  readonly folder: string;
  readonly minutes: number | undefined;
  /** The models that ran it, in order of name; none when it did not say. */
  readonly models: readonly string[];
  readonly passed: number;
  readonly total: number;
  readonly turns: number | undefined;
}

export interface Spent {
  readonly costUsd: number | undefined;
  readonly error: boolean;
  readonly minutes: number | undefined;
  /** The models the run used, in order of name; none when it did not say. */
  readonly models: readonly string[];
  readonly turns: number | undefined;
}

export const promptFor = (skill: string | undefined, prompt: string): string =>
  skill === undefined ? `${prompt.trim()}\n` : `The ${skill} skill is in the folder ./skill. Read ./skill/SKILL.md before anything else and follow it; where it says "this skill's folder", it means ./skill.\n\n${prompt.trim()}\n`;

export const skillNameOf = (skillMd: string): string | undefined => {
  const front = (FRONT_MATTER.exec(skillMd))?.[1];
  return front === undefined ? undefined : (NAME_LINE.exec(front))?.[1];
};

export const unknownOptions = (words: readonly string[], known: readonly string[]): string[] =>
  words.filter(((word) => word.startsWith("--") && !(known.includes(word.slice(2)))));

export const sessionOrder = (names: readonly string[]): string[] =>
  (names.filter(((name) => SESSION_FILE.test(name)))).sort(((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10)));

export const sessionPrompt = (template: string, earlier: string): string =>
  (template.split("{{earlier}}")).join(earlier.trim());

export const gradeOf = (output: string): { failures: string[]; passed: number; total: number } => {
  let passed = 0;
  let total = 0;
  const failures: string[] = [];
  for (const line of output.split("\n")) {
    const stage = STAGE_LINE.exec(line.trimEnd());
    if (stage !== null) {
      {
        passed += Number(stage[2]);
        total += Number(stage[3]);
        continue;
      }
    }
    const failed = FAILED_LINE.exec(line);
    if (failed !== null) {
      failures.push((failed[1] as string));
    }
  }
  return { failures, passed, total };
};

const numberOr = (value: unknown): number | undefined =>
  ((typeof value) === "number") && Number.isFinite(value) ? value : undefined;

const resultOf = (output: string): Record<string, unknown> | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return undefined;
  }
  const messages = Array.isArray(parsed) ? parsed : [parsed];
  return (([...(messages)]).reverse()).find(((message) => (((typeof message) === "object") && (message !== null)) && (((message as { type?: unknown })).type === "result"))) as Record<string, unknown> | undefined;
};

export const messageOf = (output: string): string | undefined => {
  const message = (resultOf(output))?.result;
  return (typeof message) === "string" ? message : undefined;
};

export const spentOf = (output: string): Spent => {
  const result = resultOf(output);
  const ms = numberOr(result?.duration_ms);
  const usage = result?.modelUsage;
  return { "costUsd": numberOr(result?.total_cost_usd), "error": ((result === undefined) || (result.is_error === true)), "minutes": (ms === undefined ? undefined : (ms / 60_000)), "models": (((typeof usage) === "object") && (usage !== null) ? (Object.keys(usage)).sort() : []), "turns": numberOr(result?.num_turns) };
};

const sum = (a: number | undefined, b: number | undefined) =>
  (a === undefined) || (b === undefined) ? undefined : (a + b);

export const addSpent = (a: Spent, b: Spent): Spent =>
  ({ "costUsd": sum(a.costUsd, b.costUsd), "error": (a.error || b.error), "minutes": sum(a.minutes, b.minutes), "models": ([...(new Set([...(a.models), ...(b.models)]))]).sort(), "turns": sum(a.turns, b.turns) });

const fixed = (value: number | undefined, digits: number) =>
  value === undefined ? "unknown" : value.toFixed(digits);

export const linesOf = (graded: Graded): string[] =>
  [`run: ${graded.folder}`, `checks passed: ${graded.passed} of ${graded.total}`, `checks failed: ${graded.total - graded.passed}`, `cost usd: ${fixed(graded.costUsd, 2)}`, `minutes: ${fixed(graded.minutes, 1)}`, `turns: ${graded.turns ?? "unknown"}`, `models: ${graded.models.length === 0 ? "unknown" : graded.models.join(", ")}`, ...(graded.failures.map(((failure) => `  failed  ${failure}`)))];

export const caseLimits = (yaml: string): { maxTurns: number; timeoutSeconds: number } => {
  const read = (name: string, fallback: number) => {
  const found = (new RegExp(`^${name}:\\s*(\\d+)\\s*$`, "m")).exec(yaml);
  return found === null ? fallback : Number(found[1]);
};
  return { "maxTurns": read("max_turns", 150), "timeoutSeconds": read("timeout_seconds", 3600) };
};

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---/;

const NAME_LINE = /^name:[ \t]*(\S+)[ \t]*$/m;

const SESSION_FILE = /^(\d+)\.md$/;

const STAGE_LINE = /^(\S+)\s+(\d+) of (\d+)$/;

const FAILED_LINE = /^\s+failed\s+(.*)$/;
