/**
 * Canonical TypeScript helpers for constructing typed Datalog+- rules,
 * asserting ground facts, querying bindings, and converting `WhyExplanation`
 * trees on top of `@lionlang/core`'s `DatalogEngine`.
 */

import {
  type BodyGoal,
  type DatalogEngine,
  type DatalogRule,
  type LogicArg,
  makeDeferredFilter,
  ok,
  ratToNumber,
  type Schema,
  type Val,
  valFromJson,
  valToJson,
  type WfsSnapshot,
  type WhyExplanation,
} from "@lionlang/core";

export type RawFact = readonly [string, ...unknown[]];
export type RelDecl = readonly [string, readonly Schema[]];

export const ANY_SCHEMA: Schema = { tag: "any" };

export const anyCols = (count: number): readonly Schema[] =>
  Array.from({ length: count }, () => ANY_SCHEMA);

export const v = (name: string): LogicArg => ({ tag: "var", name });

export const c = (value: string | number | boolean | null): LogicArg => ({
  tag: "val",
  value: valFromJson(value),
});

export const pos = (rel: string, ...args: LogicArg[]): BodyGoal => ({
  tag: "pos",
  goal: { rel, args },
});

export const neg = (rel: string, ...args: LogicArg[]): BodyGoal => ({
  tag: "neg",
  goal: { rel, args },
});

export const eq = (left: LogicArg, right: LogicArg): BodyGoal => ({
  tag: "eq",
  left,
  right,
});

export const when = (
  freeVars: readonly string[],
  pred: (env: ReadonlyMap<string, Val>) => boolean
): BodyGoal => makeDeferredFilter(freeVars, (env) => ok(pred(env)));

export const numOf = (env: ReadonlyMap<string, Val>, name: string): number => {
  const val = env.get(name);
  return val?.tag === "rat" ? ratToNumber(val.value) : Number.NaN;
};

export const strOf = (env: ReadonlyMap<string, Val>, name: string): string => {
  const val = env.get(name);
  return val?.tag === "str" ? val.value : "";
};

const freshenArg = (arg: LogicArg, wc: { next: number }): LogicArg => {
  if (arg.tag === "var" && arg.name === "?_") {
    const name = `?__w${wc.next}`;
    wc.next += 1;
    return { tag: "var", name };
  }
  return arg;
};

const freshenGoal = (goal: BodyGoal, wc: { next: number }): BodyGoal => {
  if (goal.tag === "pos" || goal.tag === "neg") {
    return {
      tag: goal.tag,
      goal: {
        rel: goal.goal.rel,
        args: goal.goal.args.map((a) => freshenArg(a, wc)),
      },
    };
  }
  if (goal.tag === "eq") {
    return {
      tag: "eq",
      left: freshenArg(goal.left, wc),
      right: freshenArg(goal.right, wc),
    };
  }
  return goal;
};

/** Builds a `DatalogRule` while automatically freshening anonymous `"?_"` wildcards. */
export const rule = (
  id: string,
  headRel: string,
  headArgs: readonly LogicArg[],
  ...body: BodyGoal[]
): DatalogRule => {
  const wc = { next: 0 };
  return {
    id,
    head: { rel: headRel, args: headArgs },
    body: body.map((g) => freshenGoal(g, wc)),
  };
};

export const declareRelations = (
  db: DatalogEngine,
  decls: readonly RelDecl[]
): void => {
  for (const [name, cols] of decls) {
    db.declareRelation(name, cols);
  }
};

export const addRules = (
  db: DatalogEngine,
  rules: readonly DatalogRule[]
): void => {
  for (const r of rules) {
    db.addRule(r);
  }
};

export const assertRawFacts = (
  db: DatalogEngine,
  facts: readonly RawFact[]
): void => {
  for (const fact of facts) {
    const [rel, ...rawArgs] = fact;
    const args = rawArgs.map((item) => valFromJson(item ?? null));
    const res = db.assertFact(rel, args);
    if (res.tag !== "ok") {
      throw new Error(
        res.tag === "err" ? res.error : `Failed to assert fact "${rel}"`
      );
    }
  }
};

/** Queries a relation and returns plain JS objects keyed by variable name (without leading `?`). */
export const queryRel = (
  db: DatalogEngine,
  rel: string,
  vars: readonly string[],
  snap?: WfsSnapshot
): readonly Readonly<Record<string, unknown>>[] => {
  const rows = db.query({ rel, args: vars.map(v) }, snap);
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const varName of vars) {
      const val = row.get(varName);
      const key = varName.startsWith("?") ? varName.slice(1) : varName;
      out[key] = val === undefined ? undefined : valToJson(val);
    }
    return out;
  });
};

const atomToUiJson = (
  rel: string,
  args: readonly Val[]
): readonly unknown[] => [rel, ...args.map(valToJson)];

/** Converts a `@lionlang/core` `WhyExplanation` into the tree shape rendered by `lowerWhyTree`. */
export const whyExplanationToUiTree = (
  w: WhyExplanation
): Readonly<Record<string, unknown>> => {
  const atom = atomToUiJson(w.atom.rel, w.atom.args);
  switch (w.kind) {
    case "base":
      return { fact: atom, given: true };
    case "derived":
      return {
        because: w.premises.map(whyExplanationToUiTree),
        fact: atom,
        rule: w.ruleId,
        ...(w.absentNegs.length > 0 ? { absentNegs: w.absentNegs } : {}),
      };
    case "absent":
      return { absent: atom, reason: w.reason };
    case "undecided":
      return { reason: w.reason, undecided: atom };
    default: {
      const _exhaustive: never = w;
      return _exhaustive;
    }
  }
};

export const whyUiTree = (
  db: DatalogEngine,
  rel: string,
  rawArgs: readonly unknown[],
  snap?: WfsSnapshot
): Readonly<Record<string, unknown>> =>
  whyExplanationToUiTree(
    db.why(
      rel,
      rawArgs.map((a) => valFromJson(a ?? null)),
      snap
    )
  );
