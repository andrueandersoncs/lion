/**
 * Standalone Bongard / Popper failure-pruned relational separator synthesizer
 * emitting valid, executable Lion `["rule", ...]` JSON ASTs, paired with
 * `proof/prove` OOD divergence witness synthesis.
 *
 * Intentionally lives outside `@lionlang/core` to preserve core minimality,
 * termination, and stratified Datalog semantics.
 */
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";

export type AttributeScalar = boolean | number | string;

export interface EntityRow {
  readonly attributes: Readonly<Record<string, AttributeScalar>>;
  readonly id: string;
  readonly positive: boolean;
}

export type SeparatorLiteral =
  | { readonly op: "="; readonly prop: string; readonly value: AttributeScalar }
  | {
      readonly op: "!=";
      readonly prop: string;
      readonly value: AttributeScalar;
    }
  | { readonly op: "<="; readonly prop: string; readonly value: number }
  | { readonly op: ">="; readonly prop: string; readonly value: number };

export interface InducedRuleCandidate {
  readonly exact: boolean;
  readonly literals: readonly SeparatorLiteral[];
  readonly negHits: number;
  readonly posHits: number;
  readonly precision: number;
  readonly recall: number;
  readonly ruleAst: readonly unknown[];
  readonly score: number;
}

export interface BongardInduceOptions {
  readonly keyCost?: number;
  readonly maxCandidates?: number;
  readonly relationName?: string;
  readonly targetRelation?: string;
}

export interface BongardInduceResult {
  readonly candidates: readonly InducedRuleCandidate[];
  readonly prunedSpecializations: number;
  readonly testedCandidates: number;
}

const matchesLiteral = (row: EntityRow, lit: SeparatorLiteral): boolean => {
  const v = row.attributes[lit.prop];
  if (v === undefined) {
    return false;
  }
  switch (lit.op) {
    case "=":
      return v === lit.value;
    case "!=":
      return v !== lit.value;
    case "<=":
      return typeof v === "number" && v <= lit.value;
    case ">=":
      return typeof v === "number" && v >= lit.value;
    default:
      return false;
  }
};

const matchesAll = (
  row: EntityRow,
  literals: readonly SeparatorLiteral[]
): boolean => literals.every((lit) => matchesLiteral(row, lit));

const quoteLit = (value: AttributeScalar): unknown =>
  typeof value === "string" ? ["quote", value] : value;

/**
 * Compiles a list of separator literals into a valid executable Lion Datalog
 * `["rule", ...]` AST over `relationName(id, ...columns)`.
 */
export const buildLionRuleAst = (
  targetRelation: string,
  relationName: string,
  columns: readonly string[],
  literals: readonly SeparatorLiteral[]
): readonly unknown[] => {
  const usedProps = new Set(literals.map((l) => l.prop));
  const rowPattern: unknown[] = [relationName, "?id"];
  for (const col of columns) {
    rowPattern.push(usedProps.has(col) ? `?${col}` : "?_");
  }
  const constraints: unknown[] = [];
  for (const lit of literals) {
    const varName = `?${lit.prop}`;
    switch (lit.op) {
      case "=":
        constraints.push(["=", varName, quoteLit(lit.value)]);
        break;
      case "!=":
        constraints.push(["not", ["=", varName, quoteLit(lit.value)]]);
        break;
      case "<=":
        constraints.push(["number/lessThanOrEqualTo", varName, lit.value]);
        break;
      case ">=":
        constraints.push(["number/greaterThanOrEqualTo", varName, lit.value]);
        break;
      default:
        break;
    }
  }
  return ["rule", [targetRelation, "?id"], rowPattern, ...constraints];
};

const medianOf = (nums: readonly number[]): number => {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

const collectNumericRangeLiterals = (
  columns: readonly string[],
  positives: readonly EntityRow[],
  negatives: readonly EntityRow[]
): readonly SeparatorLiteral[] => {
  const out: SeparatorLiteral[] = [];
  for (const col of columns) {
    const posNums = positives
      .map((r) => r.attributes[col])
      .filter((v): v is number => typeof v === "number");
    const negNums = negatives
      .map((r) => r.attributes[col])
      .filter((v): v is number => typeof v === "number");
    if (posNums.length === 0 || negNums.length === 0) {
      continue;
    }
    const posMed = medianOf(posNums);
    const negMed = medianOf(negNums);
    if (posMed < negMed) {
      out.push({ op: "<=", prop: col, value: Math.max(...posNums) });
    } else if (posMed > negMed) {
      out.push({ op: ">=", prop: col, value: Math.min(...posNums) });
    }
  }
  return out;
};

const collectNegatedLiterals = (
  columns: readonly string[],
  positives: readonly EntityRow[],
  negatives: readonly EntityRow[]
): readonly SeparatorLiteral[] => {
  const refNeg = negatives[0];
  if (refNeg === undefined) {
    return [];
  }
  const out: SeparatorLiteral[] = [];
  for (const col of columns) {
    const val = refNeg.attributes[col];
    if (val === undefined) {
      continue;
    }
    const allNegMatch = negatives.every((r) => r.attributes[col] === val);
    const noPosMatch = positives.every((r) => r.attributes[col] !== val);
    if (allNegMatch && noPosMatch) {
      out.push({ op: "!=", prop: col, value: val });
    }
  }
  return out;
};

const collectViablePairs = (
  singleEqs: readonly {
    readonly cand: InducedRuleCandidate;
    readonly lit: SeparatorLiteral;
  }[],
  positiveCount: number
): {
  readonly pairs: readonly (readonly [SeparatorLiteral, SeparatorLiteral])[];
  readonly pruned: number;
} => {
  const viable = singleEqs.filter(
    ({ cand }) => cand.posHits >= positiveCount && !cand.exact
  );
  const totalPossiblePairs = (singleEqs.length * (singleEqs.length - 1)) / 2;
  const viablePairsCount = (viable.length * (viable.length - 1)) / 2;
  const pairs: (readonly [SeparatorLiteral, SeparatorLiteral])[] = [];
  for (let i = 0; i < viable.length; i += 1) {
    const first = viable[i];
    if (first === undefined) {
      continue;
    }
    for (let j = i + 1; j < viable.length; j += 1) {
      const second = viable[j];
      if (second !== undefined) {
        pairs.push([first.lit, second.lit]);
      }
    }
  }
  return { pairs, pruned: totalPossiblePairs - viablePairsCount };
};

const compareCandidates = (
  a: InducedRuleCandidate,
  b: InducedRuleCandidate
): number => {
  if (a.exact !== b.exact) {
    return a.exact ? -1 : 1;
  }
  if (b.score !== a.score) {
    return b.score - a.score;
  }
  if (a.literals.length !== b.literals.length) {
    return a.literals.length - b.literals.length;
  }
  return JSON.stringify(a.ruleAst).localeCompare(JSON.stringify(b.ruleAst));
};

/**
 * Synthesizes candidate Lion `["rule", ...]` separators from positive and
 * negative entity rows using AlexNot's Bongard candidate space (empty,
 * 1-conjunct `=`, 2-conjunct `=`, numeric `<=`/`>=` ranges, and `!=`) plus
 * Popper-style failure-driven pruning.
 */
export const induceBongardRules = (
  rows: readonly EntityRow[],
  columns: readonly string[],
  options: BongardInduceOptions = {}
): BongardInduceResult => {
  const keyCost = options.keyCost ?? 0.2;
  const maxCandidates = options.maxCandidates ?? 10;
  const relationName = options.relationName ?? "entity";
  const targetRelation = options.targetRelation ?? "induced_positive";

  const positives = rows.filter((r) => r.positive);
  const negatives = rows.filter((r) => !r.positive);
  const refPos = positives[0];
  if (refPos === undefined) {
    return { candidates: [], prunedSpecializations: 0, testedCandidates: 0 };
  }

  let testedCandidates = 0;
  const evaluateCandidate = (
    literals: readonly SeparatorLiteral[]
  ): InducedRuleCandidate => {
    testedCandidates += 1;
    const posHits = positives.filter((r) => matchesAll(r, literals)).length;
    const negHits = negatives.filter((r) => matchesAll(r, literals)).length;
    const totalHits = posHits + negHits;
    const precision = totalHits > 0 ? posHits / totalHits : 0;
    const recall = posHits / positives.length;
    const exact = posHits === positives.length && negHits === 0;
    const score = posHits - negHits - keyCost * literals.length;
    return {
      exact,
      literals,
      negHits,
      posHits,
      precision,
      recall,
      ruleAst: buildLionRuleAst(
        targetRelation,
        relationName,
        columns,
        literals
      ),
      score,
    };
  };

  const results: InducedRuleCandidate[] = [evaluateCandidate([])];
  const singleEqs: {
    readonly cand: InducedRuleCandidate;
    readonly lit: SeparatorLiteral;
  }[] = [];
  for (const col of columns) {
    const val = refPos.attributes[col];
    if (val === undefined) {
      continue;
    }
    const lit: SeparatorLiteral = { op: "=", prop: col, value: val };
    const cand = evaluateCandidate([lit]);
    results.push(cand);
    singleEqs.push({ cand, lit });
  }

  const { pairs, pruned } = collectViablePairs(singleEqs, positives.length);
  for (const pair of pairs) {
    results.push(evaluateCandidate(pair));
  }

  if (negatives.length > 0) {
    for (const lit of collectNumericRangeLiterals(
      columns,
      positives,
      negatives
    )) {
      results.push(evaluateCandidate([lit]));
    }
    for (const lit of collectNegatedLiterals(columns, positives, negatives)) {
      results.push(evaluateCandidate([lit]));
    }
  }

  results.sort(compareCandidates);

  return {
    candidates: results.slice(0, maxCandidates),
    prunedSpecializations: pruned,
    testedCandidates,
  };
};

export interface RuleDivergenceResult {
  readonly distinguishingInput?: Readonly<Record<string, unknown>>;
  readonly equivalent: boolean;
  readonly proofValid: boolean;
}

/**
 * Uses Lion's `proof/prove` + `proof/valid?` to either prove universal
 * equivalence of two candidate Lion lambdas over a constrained domain, or
 * actively synthesize a concrete OOD distinguishing witness where they diverge.
 */
export const findRuleDivergence = (options: {
  readonly domainConstraints: readonly unknown[];
  readonly hypothesisA: readonly unknown[];
  readonly hypothesisB: readonly unknown[];
  readonly variables: readonly string[];
}): Effect.Effect<RuleDivergenceResult, unknown> => {
  const program = [
    "begin",
    ["define", "hyp_a", options.hypothesisA],
    ["define", "hyp_b", options.hypothesisB],
    [
      "define",
      "proof",
      [
        "proof/prove",
        [
          "not",
          [
            "exists",
            options.variables,
            [
              "and",
              ...options.domainConstraints,
              [
                "not",
                [
                  "=",
                  ["hyp_a", ...options.variables],
                  ["hyp_b", ...options.variables],
                ],
              ],
            ],
          ],
        ],
      ],
    ],
    {
      counterexample: ["object/get", "proof", "counterexample", null],
      proved: ["object/get", "proof", "proved"],
      valid: ["proof/valid?", "proof"],
    },
  ];
  return Effect.map(run(program, stdlib), (raw) => {
    const rec = raw as {
      readonly counterexample: Readonly<Record<string, unknown>> | null;
      readonly proved: boolean;
      readonly valid: boolean;
    };
    return {
      ...(rec.counterexample === null
        ? {}
        : { distinguishingInput: rec.counterexample }),
      equivalent: rec.proved,
      proofValid: rec.valid,
    };
  });
};
