/**
 * Runs Lion interop-grid expressions across every logic position and compares results to plain evaluation.
 */

import { Effect } from "effect";
import {
  EXPRESSIONS,
  type Expression,
  HOST,
  KNOWN,
  type Model,
  POSITIONS,
  type Position,
  prelude,
  WORLD,
  type World,
  X,
} from "./grid-cases.ts";
import { canonical, evaluate, type Lion, type Outcome } from "./lion.ts";

export interface Cell {
  /** What went wrong: the error, or what was expected and what came. */
  readonly detail?: string;
  readonly expression: string;
  /** The documented rule behind the exception, when it is a known one. */
  readonly known?: string;
  readonly position: string;
  readonly verdict: Verdict;
}

export interface GridSummary {
  readonly absent: number;
  readonly different: number;
  /** Cells that are refused or different: what there is to remember. */
  readonly exceptions: number;
  readonly refused: number;
  readonly same: number;
  readonly skipped: number;
}

export type Verdict = "same" | "refused" | "different" | "skipped" | "absent";

const SHOWN = 160;

export const substitute = (form: unknown, value: unknown): unknown => {
  if (form === X) {
    return value;
  }
  if (Array.isArray(form)) {
    return form.map((item) => substitute(item, value));
  }
  if (typeof form === "object" && form !== null) {
    return Object.fromEntries(
      Object.entries(form).map((__p0) => {
        const key = __p0[0];
        const item = __p0[1];
        return [key, substitute(item, value)];
      })
    );
  }
  return form;
};

const run = (lion: Lion, forms: readonly unknown[]): Effect.Effect<Outcome> =>
  evaluate(lion, ["begin", ...forms], { environment: HOST });

export const modelOf = (
  lion: Lion,
  expression: Expression,
  world: World
): Effect.Effect<Model | string> =>
  Effect.gen(function* () {
    const model = [] as [number, unknown][];
    for (const x of [...world.n].sort((a, b) => a - b)) {
      const outcome = yield* run(lion, [
        ...prelude(world),
        ...(expression.setup ?? []),
        { value: substitute(expression.form, x) },
      ]);
      if (!outcome.ok) {
        return outcome.error;
      }
      model.push([x, (outcome.value as { readonly value: unknown }).value]);
    }
    return model;
  });

const reloaded = (
  lion: Lion,
  forms: readonly unknown[],
  question: unknown
): Effect.Effect<Outcome> =>
  Effect.flatMap(run(lion, [...forms, ["snapshot"]]), (saved) =>
    saved.ok ? run(lion, [saved.value, question]) : Effect.succeed(saved)
  );

const knownRule = (expression: string, position: string): string | undefined =>
  KNOWN.find(
    (known) => known.expression === expression && known.position === position
  )?.why;

const shorten = (text: string): string =>
  text.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text;

export const cellOf = (
  lion: Lion,
  expression: Expression,
  position: Position,
  model: Model,
  world: World
): Effect.Effect<Cell> =>
  Effect.gen(function* () {
    const cell = { expression: expression.name, position: position.name };
    if (position.booleanOnly && !expression.boolean) {
      return { ...cell, verdict: "skipped" };
    }
    const forms = [
      ...prelude(world),
      ...(expression.setup ?? []),
      ...((position.setup === undefined
        ? []
        : position.setup(expression.form, model)) ?? []),
    ];
    const question = position.question(expression.form, model);
    const outcome = position.reload
      ? yield* reloaded(lion, forms, question)
      : yield* run(lion, [...forms, question]);
    const known = knownRule(expression.name, position.name);
    const exception = known === undefined ? {} : { known };
    if (!outcome.ok) {
      return {
        ...cell,
        ...exception,
        detail: shorten(outcome.error),
        verdict: "refused",
      };
    }
    const actual = canonical(
      position.read === undefined ? outcome.value : position.read(outcome.value)
    );
    const expected = canonical(position.expected(model));
    return actual === expected
      ? { ...cell, verdict: "same" }
      : {
          ...cell,
          ...exception,
          detail: shorten(`expected ${expected} but got ${actual}`),
          verdict: "different",
        };
  });

export const rowOf = (
  lion: Lion,
  expression: Expression,
  world: World
): Effect.Effect<Cell[]> =>
  Effect.gen(function* () {
    const model = yield* modelOf(lion, expression, world);
    if (typeof model === "string") {
      return POSITIONS.map((position) => ({
        detail: shorten(model),
        expression: expression.name,
        position: position.name,
        verdict: "absent",
      }));
    }
    return yield* Effect.forEach(POSITIONS, (position) =>
      cellOf(lion, expression, position, model, world)
    );
  });

export const partitionExpressions = <T>(
  items: readonly T[],
  shards: number
): readonly (readonly T[])[] => {
  if (items.length === 0) {
    return [];
  }
  const count = Math.max(1, Math.min(items.length, Math.floor(shards) || 1));
  const base = Math.floor(items.length / count);
  const extra = items.length % count;
  const result = [] as (readonly T[])[];
  let offset = 0;
  for (let i = 0; i < count; i += 1) {
    const size = base + (i < extra ? 1 : 0);
    result.push(items.slice(offset, offset + size));
    offset += size;
  }
  return result;
};

export const runGridFor = (
  lion: Lion,
  expressions: readonly Expression[],
  world: World = WORLD
): Effect.Effect<Cell[]> =>
  Effect.map(
    Effect.forEach(expressions, (expression) => rowOf(lion, expression, world)),
    (grid) => grid.flat()
  );

export const runGrid = (
  lion: Lion,
  world: World = WORLD
): Effect.Effect<Cell[]> => runGridFor(lion, EXPRESSIONS, world);

export const summarize = (cells: readonly Cell[]): GridSummary => {
  const count = (verdict: Verdict) =>
    cells.filter((cell) => cell.verdict === verdict).length;
  const refused = count("refused");
  const different = count("different");
  return {
    absent: count("absent"),
    different,
    exceptions: refused + different,
    refused,
    same: count("same"),
    skipped: count("skipped"),
  };
};

export const isException = (cell: Cell): boolean =>
  cell.verdict === "refused" || cell.verdict === "different";
