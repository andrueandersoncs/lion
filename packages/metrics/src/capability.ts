// Generated from specs/metrics/capability.lion.json by `bun run extract`. Do not edit by hand.
/**
 * The capability corpus: tasks for Lion's three pillars, general computation, logic programming, and formal proofs, each judged by a Lion lambda, and the programs that solve them. Lion does the grading: a task's `check` is called with what a program gave, and the task is passed when the check gives `true`. A corpus is a folder: - `tasks/<id>.json`, one task each, `{id, pillar, statement, inputs, check, tags, origin}`, which must fit the Lion schema in the public corpus's `task.json`; - `solutions/<id>.json`, the Lion program that solves the task; - `gaps.json`, optional, `{"<id>": "what Lion lacks"}` for each task Lion cannot express yet, which therefore has no solution. The public corpus is `packages/metrics/corpus/`, where each task has its reference program. The held-out corpus has the same layout, in a folder outside the repository that `LION_HELD_OUT` names.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Effect } from "effect";
import { canonical, evaluate, type Lion, newDatabase } from "./lion.ts";
import { REPOSITORY } from "./sources.ts";

export interface Task {
  /** Lion code that gives a function of one argument: what a program gave. */
  readonly check: unknown;
  readonly id: string;
  /** Names the program and the check both see, bound to these values. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** Where the task comes from, such as a textbook exercise. */
  readonly origin: string;
  readonly pillar: Pillar;
  /** What a program must do, in words. */
  readonly statement: string;
  /** The features of Lion a program needs. */
  readonly tags: readonly string[];
}

export interface Corpus {
  /** Why each task that has no solution cannot be solved in Lion yet. */
  readonly gaps: ReadonlyMap<string, string>;
  /** What is wrong with the folder: each problem, as a sentence. */
  readonly problems: readonly string[];
  readonly solutions: ReadonlyMap<string, unknown>;
  readonly tasks: readonly Task[];
}

interface Misfit {
  readonly expected?: unknown;
  readonly found?: unknown;
  readonly path: readonly unknown[];
}

export interface Graded {
  readonly task: Task;
  /** Nothing when no program solves the task. */
  readonly verdict: Verdict | undefined;
}

export interface Score {
  readonly passed: number;
  readonly pillar: Pillar;
  readonly total: number;
}

export type Pillar = (typeof PILLARS)[number];

export type Verdict = | { readonly passed: true }
  | { readonly passed: false; readonly reason: string };

export const PILLARS = ["computation", "logic", "proofs"] as const;

export const PUBLIC_CORPUS = join(REPOSITORY, "packages/metrics/corpus");

export const OUTSIDE_SUITES = join(REPOSITORY, "packages/metrics/suites");

export const HELD_OUT_VARIABLE = "LION_HELD_OUT";

const JSON_FILE = /\.json$/;

export const outsideSuites = (folder: string = OUTSIDE_SUITES): { readonly folder: string; readonly name: string }[] =>
  existsSync(folder) ? ((((readdirSync(folder, { "withFileTypes": true })).filter(((entry) => entry.isDirectory()))).map(((entry) => entry.name))).sort()).map(((name) => ({ "folder": join(folder, name), name }))) : [];

export const heldOutFolder = (environment: Readonly<Record<string, string | undefined>>, repository: string = REPOSITORY): { readonly folder?: string } | { readonly error: string } => {
  const named = environment[HELD_OUT_VARIABLE];
  if ((named === undefined) || (named === "")) {
    {
      return {  };
    }
  }
  const folder = resolve(named);
  const from = relative(resolve(repository), folder);
  const outside = (isAbsolute(from) || (from === "..")) || from.startsWith(`..${sep}`);
  return outside ? { folder } : { "error": `${HELD_OUT_VARIABLE} names ${folder}, which is inside the repository: keep held-out tasks outside it, where no agent that is scored can read them.` };
};

const jsonFiles = (folder: string): readonly string[] =>
  existsSync(folder) ? ((readdirSync(folder)).filter(((name) => JSON_FILE.test(name)))).sort() : [];

const read = (path: string): { value: unknown } | { error: string } => {
  try {
    {
      return { "value": (JSON.parse(readFileSync(path, "utf8")) as unknown) };
    }
  } catch (error) {
    {
      return { "error": (error instanceof Error ? error.message : String(error)) };
    }
  }
};

const taskSchema = (): unknown => {
  const read_ = read(join(PUBLIC_CORPUS, "task.json"));
  if ("error" in read_) {
    {
      throw new Error(`The task schema cannot be read: ${read_.error}`);
    }
  }
  return read_.value;
};

const said = (misfit: Misfit) => {
  const where = misfit.path.length === 0 ? "the task" : misfit.path.join(".");
  if (!(("found" in misfit))) {
    {
      return `${where} is missing`;
    }
  }
  return "expected" in misfit ? `${where} must fit ${canonical(misfit.expected)} but is ${canonical(misfit.found)}` : `${where} is not a field of a task`;
};

const taskIn = (lion: Lion, schema: unknown, folder: string, name: string): Effect.Effect<{ readonly task: Task } | { readonly problems: string[] }> =>
  Effect.gen(function* () {
  const file = read(join(folder, "tasks", name));
  if ("error" in file) {
    {
      return { "problems": [`tasks/${name} is not JSON: ${file.error}`] };
    }
  }
  const fits = yield* evaluate(lion, ["schema/problems", ["quote", file.value], schema]);
  if (!(fits.ok)) {
    {
      return { "problems": [`tasks/${name} cannot be checked: ${fits.error}`] };
    }
  }
  const misfits = fits.value as readonly Misfit[];
  if (misfits.length > 0) {
    {
      return { "problems": misfits.map(((misfit) => `tasks/${name}: ${said(misfit)}`)) };
    }
  }
  const task = file.value as Task;
  if (task.id !== basename(name, ".json")) {
    {
      return { "problems": [`tasks/${name} holds the task "${task.id}"`] };
    }
  }
  return { task };
});

const solutionsIn = (folder: string, ids: ReadonlySet<string>, problems: string[]): Map<string, unknown> => {
  const solutions = new Map<string, unknown>();
  for (const name of jsonFiles(join(folder, "solutions"))) {
    {
      const id = basename(name, ".json");
      const file = read(join(folder, "solutions", name));
      if ("error" in file) {
        {
          problems.push(`solutions/${name} is not JSON: ${file.error}`);
        }
      } else if (ids.has(id)) {
        {
          solutions.set(id, file.value);
        }
      } else {
        {
          problems.push(`solutions/${name} solves no task`);
        }
      }
    }
  }
  return solutions;
};

const gapsIn = (folder: string, ids: ReadonlySet<string>, solutions: ReadonlyMap<string, unknown>, problems: string[]): Map<string, string> => {
  const gaps = new Map<string, string>();
  const gapsFile = join(folder, "gaps.json");
  if (!(existsSync(gapsFile))) {
    {
      return gaps;
    }
  }
  const file = read(gapsFile);
  if ("error" in file) {
    {
      problems.push(`gaps.json is not JSON: ${file.error}`);
      return gaps;
    }
  }
  for (const __item0 of Object.entries((file.value as Record<string, unknown>))) {
    {
      const id = __item0[0];
      const why = __item0[1];
      if (!(ids.has(id))) {
        {
          problems.push(`gaps.json names "${id}", which is no task`);
        }
      } else if (solutions.has(id)) {
        {
          problems.push(`gaps.json names "${id}", which has a solution: take the gap out`);
        }
      } else {
        {
          gaps.set(id, String(why));
        }
      }
    }
  }
  return gaps;
};

export const loadCorpus = (lion: Lion, folder: string): Effect.Effect<Corpus> =>
  Effect.gen(function* () {
  const problems = [] as string[];
  const tasks = [] as Task[];
  const schema = taskSchema();
  for (const name of jsonFiles(join(folder, "tasks"))) {
    {
      const found = yield* taskIn(lion, schema, folder, name);
      if ("task" in found) {
        {
          tasks.push(found.task);
        }
      } else {
        {
          problems.push(...(found.problems));
        }
      }
    }
  }
  const ids = new Set(tasks.map(((task) => task.id)));
  const solutions = solutionsIn(folder, ids, problems);
  const gaps = gapsIn(folder, ids, solutions, problems);
  return { gaps, problems, solutions, tasks };
});

const failed = (reason: string): Verdict =>
  ({ "passed": false, reason });

export const grade = (lion: Lion, task: Task, program: unknown): Effect.Effect<Verdict> =>
  Effect.gen(function* () {
  const database = newDatabase(lion);
  const solved = yield* evaluate(lion, program, { database, "environment": task.inputs });
  if (!(solved.ok)) {
    {
      return failed(`the program failed: ${solved.error}`);
    }
  }
  const made = yield* evaluate(lion, task.check, { "environment": task.inputs });
  if (!(made.ok)) {
    {
      return failed(`the check could not be made: ${made.error}`);
    }
  }
  const judged = yield* evaluate(lion, ["check", "result"], { database, "environment": { "check": made.value, "result": solved.value } });
  if (!(judged.ok)) {
    {
      return failed(`the check failed: ${judged.error}`);
    }
  }
  return judged.value === true ? { "passed": true } : failed(`the check gave ${canonical(judged.value)}`);
});

export const gradeCorpus = (lion: Lion, corpus: Corpus, solutions: ReadonlyMap<string, unknown> = corpus.solutions): Effect.Effect<readonly Graded[]> =>
  Effect.all(corpus.tasks.map(((task) => {
  const program = solutions.get(task.id);
  return program === undefined ? Effect.succeed({ task, "verdict": undefined }) : Effect.map(grade(lion, task, program), ((verdict) => ({ task, verdict })));
})));

export const tally = (graded: readonly Graded[]): readonly Score[] =>
  PILLARS.map(((pillar) => {
  const mine = graded.filter(((each) => each.task.pillar === pillar));
  return { "passed": (mine.filter(((each) => each.verdict?.passed === true))).length, pillar, "total": mine.length };
}));

export const loadSolutions = (folder: string): ReadonlyMap<string, unknown> =>
  new Map((jsonFiles(folder)).map(((name) => {
  const file = read(join(folder, name));
  return [basename(name, ".json"), ("error" in file ? ["func/raise", `${name} is not JSON: ${file.error}`] : file.value)];
})));
