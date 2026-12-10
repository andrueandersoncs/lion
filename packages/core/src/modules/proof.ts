/**
 * Lion standard library `proof/*` user-facing verification API (`prove`, `valid?`, `invariant`, `calc`, `trace`, `envelope`).
 */

import { Effect, Schema } from "effect";
import { expects, expectsText, logicError, takes } from "@/errors/evaluation";
import { answer, isWriting } from "@/evaluation/asking";
import { proveBisimulation } from "@/logic/bisim";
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
import { isGoal, LogicForm, logicFunction } from "@/logic/terms";
import { validateTrace } from "@/logic/trace";
import { proveTransport } from "@/logic/transport";
import { proveLaws, verifyFunction } from "@/logic/verify";
import { over } from "@/modules/lib/shared";
import { LionDatabaseService } from "@/services/database";

const ExplanationRecord = Schema.Record(Schema.String, Schema.Unknown);

const specOf = (kind: string): string => `${kind} specification object`;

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
  goalKind: string,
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
          return expects(formName, goalKind, goal);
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
    "proof, [claim]"
  ),
  sensitivity: goalProofForm(
    "proof/sensitivity",
    1,
    "a goal",
    "goal or boolean",
    ([goal]) => ({ goal, parts: [goal] })
  ),
  prove: goalProofForm(
    "proof/prove",
    [1, 2],
    "goal, [options]",
    "goal or boolean",
    ([goal, options]) => ({
      goal,
      parts: options === undefined ? [goal] : [goal, options],
    })
  ),
  bounds: goalProofForm(
    "proof/bounds",
    2,
    "objective, goal",
    "a goal",
    ([target, goal]) => ({ goal, parts: [target, goal] })
  ),
  optimize: goalProofForm(
    "proof/optimize",
    3,
    "direction, objective, goal",
    "a goal",
    ([direction, target, goal]) => ({
      goal,
      parts: [direction, target, goal],
      ...(direction !== "min" && direction !== "max"
        ? {
            preError: expectsText(
              "proof/optimize",
              '"min" or "max"',
              direction
            ),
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
    "relation schemas"
  ),
  liveness: withDb(proveLiveness, specOf("a liveness")),
  bisim: withDb(proveBisimulation, specOf("a bisimulation")),
  refines: withDb(proveRefinement, specOf("a refinement")),
  invariant: withDb(proveInductiveInvariant, specOf("an inductive invariant")),
  bmc: withDb(proveBoundedModelCheck, specOf("BMC spec")),
  simp: takes(1, runSimplifier, specOf("a rewrite")),
  sat: takes(1, solveSat, "formula or clauses"),
  smt: takes(1, solveSmt, "formula or options"),
  calc: takes(1, runCalcProof, specOf("a calc proof")),
  trace: takes(1, validateTrace, specOf("a trace validation")),
  facts: over([ExplanationRecord], extractExplanationFacts),
  assumptions: over([ExplanationRecord], extractExplanationAssumptions),
  transport: withDb(proveTransport, specOf("a proof transport")),
  laws: withDb(proveLaws, specOf("an algebraic law")),
  verify: withDb(verifyFunction, specOf("a graduated verification")),
};
