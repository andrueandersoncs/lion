// Generated from specs/metrics/telemetry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * JSONL check telemetry logger, flakiness detector, and tree-scoped pass cache reader.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { REPOSITORY } from "./sources.ts";

export interface Logged {
  readonly check: string;
  readonly passed: boolean;
  readonly seconds: number;
  /** The git tree of the files it ran on. */
  readonly tree: string;
}

export const TELEMETRY = join(REPOSITORY, "out", "telemetry.jsonl");

export const logCheck = (logged: Logged, file: string = TELEMETRY): void => {
  mkdirSync(dirname(file), { "recursive": true });
  appendFileSync(file, `${JSON.stringify(logged)}\n`);
};

export const loggedOf = (text: string): Logged[] =>
  (text.split("\n")).flatMap(((line) => {
  try {
    {
      const value = JSON.parse(line) as Partial<Logged>;
      return ((((typeof value.check) === "string") && ((typeof value.passed) === "boolean")) && ((typeof value.tree) === "string")) && ((typeof value.seconds) === "number") ? [{ "check": value.check, "passed": value.passed, "seconds": value.seconds, "tree": value.tree }] : [];
    }
  } catch (_err) {
    {
      return [];
    }
  }
}));

export const flakyOf = (runs: readonly Logged[]): string[] => {
  const outcomes = new Map<string, Set<boolean>>();
  for (const run of runs) {
    {
      const key = `${run.tree} ${run.check}`;
      outcomes.set(key, ((outcomes.get(key) ?? new Set())).add(run.passed));
    }
  }
  return ([...(new Set((runs.filter(((run) => (outcomes.get(`${run.tree} ${run.check}`))?.size === 2))).map(((run) => run.check))))]).sort();
};

export const readLogged = (file: string = TELEMETRY): Logged[] =>
  existsSync(file) ? loggedOf(readFileSync(file, "utf8")) : [];

export const passedChecksForTree = (runs: readonly Logged[], tree: string): ReadonlySet<string> => {
  if ((tree === "") || (tree === "unknown")) {
    {
      return new Set();
    }
  }
  const latest = new Map<string, boolean>();
  for (const run of runs) {
    {
      if (run.tree === tree) {
        {
          latest.set(run.check, run.passed);
        }
      }
    }
  }
  const passed = new Set<string>();
  for (const entry of latest) {
    if (entry[1]) {
      passed.add(entry[0]);
    }
  }
  return passed;
};

export const readPassedChecksForTree = (tree: string, file: string = TELEMETRY): ReadonlySet<string> =>
  passedChecksForTree(readLogged(file), tree);
