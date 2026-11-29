/**
 * Declarative Lion diff between two `improvement/` experiment runs (`bun run loop diff`).
 *
 * Loads both runs' numeric observations into a Lion `LogicDatabase` and derives
 * `metric_delta(question, before, after, delta)` purely via Lion rules.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { evaluate, type Lion, newDatabase } from "./lion.ts";

export interface MetricDelta {
  readonly after: number;
  readonly before: number;
  readonly delta: number;
  readonly question: string;
}

const q = (s: string): readonly ["quote", string] => ["quote", s];

const DIFF_PROGRAM: readonly unknown[] = [
  "begin",
  ["relation", "obs_before", ["question", "value"]],
  ["relation", "obs_after", ["question", "value"]],
  ["relation", "metric_delta", ["question", "before", "after", "delta"]],
  [
    "rule",
    ["metric_delta", "?q", "?b", "?a", "?d"],
    ["obs_before", "?q", "?b"],
    ["obs_after", "?q", "?a"],
    ["=", false, ["value/equals?", "?b", "?a"]],
    ["=", "?d", ["number/subtract", "?a", "?b"]],
  ],
];

/** Extracts numeric `question -> value` pairs from an `improvement/notes/*.json` file. */
export const readRunMetrics = (
  notesDir: string,
  label: string
): ReadonlyMap<string, number> => {
  const out = new Map<string, number>();
  if (!existsSync(notesDir)) {
    return out;
  }
  const files = readdirSync(notesDir)
    .filter((f) => f.endsWith(`-${label}.json`) || f === `${label}.json`)
    .sort();
  const target = files.at(-1);
  if (target === undefined) {
    return out;
  }
  const parsed = JSON.parse(readFileSync(join(notesDir, target), "utf8")) as {
    readonly observations?: readonly {
      readonly question?: unknown;
      readonly value?: unknown;
    }[];
  };
  for (const obs of parsed.observations ?? []) {
    if (typeof obs.question === "string" && typeof obs.value === "number") {
      out.set(obs.question, obs.value);
    }
  }
  return out;
};

/** Computes semantic deltas between two experiment metric maps in Lion. */
export const diffMetricMaps = (
  lion: Lion,
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>
): Effect.Effect<readonly MetricDelta[]> =>
  Effect.gen(function* () {
    const db = newDatabase(lion);
    yield* evaluate(lion, DIFF_PROGRAM, { database: db });
    const facts: unknown[] = [];
    for (const [question, value] of before) {
      facts.push(["obs_before", q(question), value]);
    }
    for (const [question, value] of after) {
      facts.push(["obs_after", q(question), value]);
    }
    if (facts.length > 0) {
      yield* evaluate(lion, ["fact", ...facts], { database: db });
    }
    const res = yield* evaluate(
      lion,
      ["query", ["metric_delta", "?q", "?b", "?a", "?d"]],
      { database: db }
    );
    if (!(res.ok && Array.isArray(res.value))) {
      return [];
    }
    return (res.value as Record<string, unknown>[])
      .map((row) => ({
        after: Number(row.a),
        before: Number(row.b),
        delta: Number(row.d),
        question: String(row.q),
      }))
      .sort((x, y) => x.question.localeCompare(y.question));
  });
