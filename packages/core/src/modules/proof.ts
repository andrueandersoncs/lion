// Generated from specs/mod-proof.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `proof/*` user-facing verification API (`prove`, `valid?`, `invariant`, `calc`, `trace`, `envelope`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] proof validity boolean check is preserved under double negation (proved: true, proof/valid?: true)
 */

import { Effect, Schema } from "effect";
import { logicError, takes } from "@/errors/evaluation";
import { answer, isWriting } from "@/evaluation/asking";
import { proveBoundedModelCheck, proveInductiveInvariant } from "@/logic/bmc";
import { runCalcProof } from "@/logic/calc";
import type { LogicDatabase } from "@/logic/database";
import {
  extractExplanationAssumptions,
  extractExplanationFacts,
  proveRules,
  verifyProof,
} from "@/logic/proof";
import { solveSat } from "@/logic/sat";
import { runSimplifier } from "@/logic/simp";
import { solveSmt } from "@/logic/smt";
import { proveLiveness, proveRefinement } from "@/logic/temporal";
import { isGoal, LogicForm, logicFunction, show } from "@/logic/terms";
import { validateTrace } from "@/logic/trace";
import { over } from "@/modules/lib/shared";
import { LionDatabaseService } from "@/services/database";

const ExplanationRecord = Schema.Record(Schema.String, Schema.Unknown);

const withDb = <A, E, R>(
  fn: (database: LogicDatabase, spec: unknown) => Effect.Effect<A, E, R>,
  expected: string
) =>
  takes(
    1,
    (spec: unknown) =>
      Effect.flatMap(LionDatabaseService, (db) => fn(db, spec)),
    expected
  );

const goalProofForm = (
  formName: LogicForm["form"],
  arity: number | readonly [number, number],
  expected: string,
  goalError: (goal: unknown) => string,
  extract: (args: readonly unknown[]) => {
    readonly goal: unknown;
    readonly parts: readonly unknown[];
    readonly preError?: string;
  }
) =>
  logicFunction(
    takes(
      arity,
      (...args: unknown[]) => {
        const { goal, parts, preError } = extract(args);
        if (preError !== undefined) {
          return logicError(preError);
        }
        if (!isGoal(goal)) {
          return logicError(goalError(goal));
        }
        const form = new LogicForm(formName, parts);
        return Effect.flatMap(isWriting, (writing) =>
          writing ? Effect.succeed(form) : answer(form)
        );
      },
      expected
    )
  );

/** Proofs: checking proof values with a small trusted kernel (`proof/valid?`), proving or refuting any closed goal (`proof/prove`), computing exact symbolic/relational interval bounds (`proof/bounds`), proving universal properties of rule-defined relations by CIC-style rule induction (`proof/rules`), checking TLA+-style temporal liveness (`proof/liveness`) and stuttering-invariant refinement (`proof/refines`), and extracting ground facts and leaf absences from `why` explanations (`proof/facts`, `proof/assumptions`). */
export const module = {
  symbol: Symbol("proof"),
  "valid?": takes(
    [1, 2],
    (proof: unknown, claim?: unknown) =>
      Effect.succeed(verifyProof(proof, claim)),
    "a proof and optional claim"
  ),
  sensitivity: goalProofForm(
    "proof/sensitivity",
    1,
    "a goal",
    (goal) =>
      `proof/sensitivity expects a goal or boolean, but found ${show(goal)}.`,
    ([goal]) => ({ goal, parts: [goal] })
  ),
  prove: goalProofForm(
    "proof/prove",
    [1, 2],
    "a goal and optional options",
    (goal) => `proof/prove expects a goal or boolean, but found ${show(goal)}.`,
    ([goal, options]) => ({
      goal,
      parts: options === undefined ? [goal] : [goal, options],
    })
  ),
  bounds: goalProofForm(
    "proof/bounds",
    2,
    "a numeric expression and a goal",
    (goal) => `proof/bounds expects a goal, but found ${show(goal)}.`,
    ([target, goal]) => ({ goal, parts: [target, goal] })
  ),
  optimize: goalProofForm(
    "proof/optimize",
    3,
    "a direction, a numeric objective, and a goal",
    (goal) => `proof/optimize expects a goal, but found ${show(goal)}.`,
    ([direction, target, goal]) => ({
      goal,
      parts: [direction, target, goal],
      ...(direction !== "min" && direction !== "max"
        ? {
            preError: `proof/optimize expects "min" or "max" as direction, but found ${show(direction)}.`,
          }
        : {}),
    })
  ),
  rules: takes(
    [1, 2],
    (target: unknown, schema?: unknown) =>
      Effect.gen(function* () {
        const database = yield* LionDatabaseService;
        return yield* proveRules(database, target, schema);
      }),
    "a relation and a schema, or a record of relations to schemas"
  ),
  liveness: withDb(proveLiveness, "a liveness specification object"),
  refines: withDb(proveRefinement, "a refinement specification object"),
  invariant: withDb(
    proveInductiveInvariant,
    "an inductive invariant specification object"
  ),
  bmc: withDb(
    proveBoundedModelCheck,
    "a bounded model checking specification object"
  ),
  simp: takes(1, runSimplifier, "a rewrite specification object"),
  sat: takes(1, solveSat, "a CNF clause list or propositional formula"),
  smt: takes(1, solveSmt, "an SMT formula or options object"),
  calc: takes(1, runCalcProof, "a calc proof specification object"),
  trace: takes(1, validateTrace, "a trace validation specification object"),
  facts: over([ExplanationRecord], extractExplanationFacts),
  assumptions: over([ExplanationRecord], extractExplanationAssumptions),
};
