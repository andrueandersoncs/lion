/**
 * SQLancer-style NoREC (Non-Optimizing Reference Engine Construction) and TLP (Ternary Logic Partitioning: 2-way P/not-P, 3-way numeric trichotomy, and aggregate conservation) metamorphic Datalog oracles over @lionlang/core.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import type { EvaluationError } from "@lionlang/core/types/evaluation";
import { Effect } from "effect";
import { canonical } from "./lion.ts";
import {
  isNorecConsistent,
  isTlpPartitionConsistent,
  isTrichotomyPartitionConsistent,
} from "./verification-overlays-kernel.ts";

export interface MetamorphicFactRow {
  readonly group: string;
  readonly id: string;
  readonly value: number;
}

export interface TlpCase {
  readonly name: string;
  readonly predicate: unknown;
  readonly rows: readonly MetamorphicFactRow[];
}

export interface TrichotomyCase {
  readonly name: string;
  readonly pivot: number;
  readonly rows: readonly MetamorphicFactRow[];
}

export interface NorecCase {
  readonly name: string;
  readonly predicate: unknown;
  readonly rows: readonly MetamorphicFactRow[];
}

export interface MetamorphicVerdict {
  readonly detail: string;
  readonly kind: "tlp" | "tlp-trichotomy" | "tlp-aggregate" | "norec";
  readonly name: string;
  readonly ok: boolean;
  readonly stats: Readonly<Record<string, number>>;
}

export interface MetamorphicSuiteReport {
  readonly failed: number;
  readonly ok: boolean;
  readonly passed: number;
  readonly total: number;
  readonly verdicts: readonly MetamorphicVerdict[];
}

export const SAMPLE_ROWS: readonly MetamorphicFactRow[] = [
  { group: "a", id: "r1", value: -10 },
  { group: "a", id: "r2", value: 0 },
  { group: "b", id: "r3", value: 5 },
  { group: "b", id: "r4", value: 5 },
  { group: "c", id: "r5", value: 12 },
  { group: "a", id: "r6", value: 25 },
];

export const DEFAULT_METAMORPHIC_CASES: readonly TlpCase[] = [
  {
    name: "range-gt-5",
    predicate: ["number/greaterThan", "?val", 5],
    rows: SAMPLE_ROWS,
  },
  {
    name: "compound-and-group-range",
    predicate: [
      "and",
      ["=", "?grp", "a"],
      ["number/greaterThanOrEqualTo", "?val", 0],
    ],
    rows: SAMPLE_ROWS,
  },
  {
    name: "wrapped-linear-predicate",
    predicate: ["number/greaterThan", ["number/multiply", 2, "?val"], 9],
    rows: SAMPLE_ROWS,
  },
  {
    name: "disjunctive-or-bounds",
    predicate: [
      "or",
      ["number/lessThan", "?val", 0],
      ["number/greaterThan", "?val", 15],
    ],
    rows: SAMPLE_ROWS,
  },
];

const buildFactForms = (
  rows: readonly MetamorphicFactRow[]
): readonly unknown[] => {
  if (rows.length === 0) {
    return [];
  }
  const atoms = rows.map((r: MetamorphicFactRow) => [
    "item",
    r.id,
    r.group,
    r.value,
  ]);
  return [["fact", ...atoms]];
};

/** Converts a Datalog boolean goal AST (and/or/not) into an equivalent plain Lion boolean expression (boolean/and, boolean/or, boolean/not) for NoREC unoptimized reference execution. */
export const goalToExpr = (goal: unknown): unknown => {
  if (!Array.isArray(goal)) {
    return goal;
  }
  const arr = goal as readonly unknown[];
  if (arr.length === 0) {
    return goal;
  }
  const head = arr[0];
  const rest = arr.slice(1).map(goalToExpr);
  if (head === "not") {
    return ["boolean/not", rest[0] ?? false];
  }
  if (head === "and" || head === "or") {
    const op = head === "and" ? "boolean/and" : "boolean/or";
    if (rest.length === 0) {
      return head === "and";
    }
    if (rest.length === 1) {
      return rest[0];
    }
    let acc: unknown = rest[0];
    for (let i = 1; i < rest.length; i += 1) {
      acc = [op, acc, rest[i]];
    }
    return acc;
  }
  return [head, ...rest];
};

const canonicalTupleKeys = (tuples: readonly unknown[]): readonly string[] => {
  return tuples.map(canonical).sort();
};

const countSetOverlap = (
  a: readonly string[],
  b: readonly string[]
): number => {
  const setB = new Set<string>(b);
  let overlap = 0;
  for (const k of a) {
    if (setB.has(k)) {
      overlap += 1;
    }
  }
  return overlap;
};

const sameStringList = (
  a: readonly string[],
  b: readonly string[]
): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
};

/** SQLancer TLP 2-way partition oracle: verifies rows(P) and rows(not P) are disjoint and their union equals rows(domain) under both goalDirected=true and goalDirected=false. */
export const runTlpOracle = (
  c: TlpCase
): Effect.Effect<MetamorphicVerdict, EvaluationError> =>
  Effect.gen(function* () {
    const itemAtom = ["item", "?id", "?grp", "?val"];
    const tupleTpl = ["array/make", "?id", "?grp", "?val"];
    const program = [
      "begin",
      ["relation", "item", ["id", "grp", "val"]],
      ...buildFactForms(c.rows),
      {
        all: ["find", tupleTpl, itemAtom],
        neg: ["find", tupleTpl, ["and", itemAtom, ["not", c.predicate]]],
        pos: ["find", tupleTpl, ["and", itemAtom, c.predicate]],
      },
    ];
    const env = { ...stdlib };
    const resOpt = (yield* run(program, env, {
      database: new LogicDatabase({ goalDirected: true }),
    })) as { all: unknown[]; neg: unknown[]; pos: unknown[] };
    const resFull = (yield* run(program, env, {
      database: new LogicDatabase({ goalDirected: false }),
    })) as { all: unknown[]; neg: unknown[]; pos: unknown[] };
    const allK = canonicalTupleKeys(resOpt.all);
    const posK = canonicalTupleKeys(resOpt.pos);
    const negK = canonicalTupleKeys(resOpt.neg);
    const overlap = countSetOverlap(posK, negK);
    const unionK = [...posK, ...negK].sort();
    const cardOk = isTlpPartitionConsistent(
      allK.length,
      posK.length,
      negK.length,
      overlap
    );
    const unionOk = sameStringList(allK, unionK);
    const modeOk = canonical(resOpt) === canonical(resFull);
    const ok = cardOk && unionOk && modeOk;
    return {
      detail: ok
        ? "ok"
        : `TLP mismatch: cardOk=${cardOk} unionOk=${unionOk} modeOk=${modeOk}`,
      kind: "tlp",
      name: c.name,
      ok,
      stats: {
        falseCount: negK.length,
        overlapCount: overlap,
        totalCount: allK.length,
        trueCount: posK.length,
      },
    };
  });

/** SQLancer 3-way numeric trichotomy TLP oracle: verifies (val < pivot), (val = pivot), and (val > pivot) are pairwise disjoint and partition all domain rows under Lion exact arithmetic. */
export const runTlpTrichotomyOracle = (
  c: TrichotomyCase
): Effect.Effect<MetamorphicVerdict, EvaluationError> =>
  Effect.gen(function* () {
    const itemAtom = ["item", "?id", "?grp", "?val"];
    const tupleTpl = ["array/make", "?id", "?grp", "?val"];
    const program = [
      "begin",
      ["relation", "item", ["id", "grp", "val"]],
      ...buildFactForms(c.rows),
      {
        all: ["find", tupleTpl, itemAtom],
        eq: ["find", tupleTpl, ["and", itemAtom, ["=", "?val", c.pivot]]],
        gt: [
          "find",
          tupleTpl,
          ["and", itemAtom, ["number/greaterThan", "?val", c.pivot]],
        ],
        lt: [
          "find",
          tupleTpl,
          ["and", itemAtom, ["number/lessThan", "?val", c.pivot]],
        ],
      },
    ];
    const env = { ...stdlib };
    const resOpt = (yield* run(program, env, {
      database: new LogicDatabase({ goalDirected: true }),
    })) as { all: unknown[]; eq: unknown[]; gt: unknown[]; lt: unknown[] };
    const resFull = (yield* run(program, env, {
      database: new LogicDatabase({ goalDirected: false }),
    })) as { all: unknown[]; eq: unknown[]; gt: unknown[]; lt: unknown[] };
    const allK = canonicalTupleKeys(resOpt.all);
    const ltK = canonicalTupleKeys(resOpt.lt);
    const eqK = canonicalTupleKeys(resOpt.eq);
    const gtK = canonicalTupleKeys(resOpt.gt);
    const overlap =
      countSetOverlap(ltK, eqK) +
      (countSetOverlap(ltK, gtK) + countSetOverlap(eqK, gtK));
    const unionK = [...ltK, ...eqK, ...gtK].sort();
    const cardOk = isTrichotomyPartitionConsistent(
      allK.length,
      ltK.length,
      eqK.length,
      gtK.length,
      overlap
    );
    const unionOk = sameStringList(allK, unionK);
    const modeOk = canonical(resOpt) === canonical(resFull);
    const ok = cardOk && unionOk && modeOk;
    return {
      detail: ok
        ? "ok"
        : `Trichotomy mismatch: cardOk=${cardOk} unionOk=${unionOk} modeOk=${modeOk}`,
      kind: "tlp-trichotomy",
      name: c.name,
      ok,
      stats: {
        eqCount: eqK.length,
        gtCount: gtK.length,
        ltCount: ltK.length,
        overlapCount: overlap,
        totalCount: allK.length,
      },
    };
  });

const sumStatRows = (
  rows: readonly Record<string, unknown>[]
): { readonly count: number; readonly sum: number } => {
  let count = 0;
  let sum = 0;
  for (const row of rows) {
    count += Number.call(null, row["c"] ?? 0);
    sum += Number.call(null, row["s"] ?? 0);
  }
  return { count, sum };
};

/** SQLancer TLP aggregate conservation oracle: verifies Datalog aggregate/count and aggregate/sum across P and not-P partitions exactly sum to the unpartitioned aggregate. */
export const runTlpAggregateOracle = (
  c: TlpCase
): Effect.Effect<MetamorphicVerdict, EvaluationError> =>
  Effect.gen(function* () {
    const itemAtom = ["item", "?id", "?grp", "?val"];
    const program = [
      "begin",
      ["relation", "item", ["id", "grp", "val"]],
      ...buildFactForms(c.rows),
      ["relation", "all_agg", ["k", "c", "s"]],
      ["relation", "pos_agg", ["k", "c", "s"]],
      ["relation", "neg_agg", ["k", "c", "s"]],
      [
        "rule",
        [
          "all_agg",
          "total",
          ["aggregate/count", "?id"],
          ["aggregate/sum", "?val"],
        ],
        itemAtom,
      ],
      [
        "rule",
        [
          "pos_agg",
          "total",
          ["aggregate/count", "?id"],
          ["aggregate/sum", "?val"],
        ],
        itemAtom,
        c.predicate,
      ],
      [
        "rule",
        [
          "neg_agg",
          "total",
          ["aggregate/count", "?id"],
          ["aggregate/sum", "?val"],
        ],
        itemAtom,
        ["not", c.predicate],
      ],
      {
        all: ["query", ["all_agg", "total", "?c", "?s"]],
        neg: ["query", ["neg_agg", "total", "?c", "?s"]],
        pos: ["query", ["pos_agg", "total", "?c", "?s"]],
      },
    ];
    const env = { ...stdlib };
    const resOpt = (yield* run(program, env, {
      database: new LogicDatabase({ goalDirected: true }),
    })) as {
      all: Record<string, unknown>[];
      neg: Record<string, unknown>[];
      pos: Record<string, unknown>[];
    };
    const resFull = (yield* run(program, env, {
      database: new LogicDatabase({ goalDirected: false }),
    })) as {
      all: Record<string, unknown>[];
      neg: Record<string, unknown>[];
      pos: Record<string, unknown>[];
    };
    const allS = sumStatRows(resOpt.all);
    const posS = sumStatRows(resOpt.pos);
    const negS = sumStatRows(resOpt.neg);
    const countOk = isTlpPartitionConsistent(
      allS.count,
      posS.count,
      negS.count,
      0
    );
    const sumOk = posS.sum + negS.sum === allS.sum;
    const modeOk = canonical(resOpt) === canonical(resFull);
    const ok = countOk && sumOk && modeOk;
    return {
      detail: ok
        ? "ok"
        : `TLP aggregate mismatch: countOk=${countOk} sumOk=${sumOk} modeOk=${modeOk}`,
      kind: "tlp-aggregate",
      name: c.name,
      ok,
      stats: {
        allCount: allS.count,
        allSum: allS.sum,
        negCount: negS.count,
        negSum: negS.sum,
        posCount: posS.count,
        posSum: posS.sum,
      },
    };
  });

/** SQLancer NoREC oracle: compares optimized goal-directed Datalog rule filtering against an unoptimized full-scan reference query that evaluates the predicate into a per-row 1/0 flag with goalDirected=false. */
export const runNorecOracle = (
  c: NorecCase
): Effect.Effect<MetamorphicVerdict, EvaluationError> =>
  Effect.gen(function* () {
    const itemAtom = ["item", "?id", "?grp", "?val"];
    const tupleTpl = ["array/make", "?id", "?grp", "?val"];
    const optProgram = [
      "begin",
      ["relation", "item", ["id", "grp", "val"]],
      ...buildFactForms(c.rows),
      ["relation", "matched", ["id", "grp", "val"]],
      ["rule", ["matched", "?id", "?grp", "?val"], itemAtom, c.predicate],
      ["find", tupleTpl, ["matched", "?id", "?grp", "?val"]],
    ];
    const flagExpr = ["cond", [goalToExpr(c.predicate), 1], ["else", 0]];
    const refProgram = [
      "begin",
      ["relation", "item", ["id", "grp", "val"]],
      ...buildFactForms(c.rows),
      ["relation", "scored", ["id", "grp", "val", "flag"]],
      ["rule", ["scored", "?id", "?grp", "?val", flagExpr], itemAtom],
      [
        "find",
        ["array/make", "?id", "?grp", "?val", "?flag"],
        ["scored", "?id", "?grp", "?val", "?flag"],
      ],
    ];
    const env = { ...stdlib };
    const optRows = (yield* run(optProgram, env, {
      database: new LogicDatabase({ goalDirected: true }),
    })) as unknown[];
    const scoredRows = (yield* run(refProgram, env, {
      database: new LogicDatabase({ goalDirected: false }),
    })) as unknown[][];
    const refRows = scoredRows
      .filter((r: unknown[]) => r[3] === 1)
      .map((r: unknown[]) => [r[0], r[1], r[2]]);
    const optK = canonicalTupleKeys(optRows);
    const refK = canonicalTupleKeys(refRows);
    const countOk = isNorecConsistent(optK.length, refK.length);
    const rowsOk = sameStringList(optK, refK);
    const ok = countOk && rowsOk;
    return {
      detail: ok
        ? "ok"
        : `NoREC mismatch: opt=${optK.length} ref=${refK.length}`,
      kind: "norec",
      name: c.name,
      ok,
      stats: {
        optimizedCount: optK.length,
        referenceCount: refK.length,
        scannedCount: scoredRows.length,
      },
    };
  });

/** Runs TLP (2-way, 3-way trichotomy, and aggregate conservation) plus NoREC metamorphic Datalog oracles across a suite of cases. */
export const runMetamorphicSuite = (
  cases: readonly TlpCase[] = DEFAULT_METAMORPHIC_CASES
): Effect.Effect<MetamorphicSuiteReport, EvaluationError> =>
  Effect.gen(function* () {
    const verdicts = [] as MetamorphicVerdict[];
    for (const c of cases) {
      verdicts.push(yield* runTlpOracle(c));
      verdicts.push(yield* runTlpAggregateOracle(c));
      verdicts.push(yield* runNorecOracle(c));
    }
    verdicts.push(
      yield* runTlpTrichotomyOracle({
        name: "trichotomy-pivot-5",
        pivot: 5,
        rows: SAMPLE_ROWS,
      })
    );
    const passed = verdicts.filter((v: MetamorphicVerdict) => v.ok).length;
    const failed = verdicts.length - passed;
    return {
      failed,
      ok: failed === 0,
      passed,
      total: verdicts.length,
      verdicts,
    };
  });
