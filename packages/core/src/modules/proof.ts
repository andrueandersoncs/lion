// Generated from specs/mod-proof.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `proof/*` user-facing verification API (`prove`, `valid?`, `invariant`, `calc`, `trace`, `envelope`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect, Schema } from "effect";
import { expects, expectsText, logicError, takes } from "@/errors/evaluation";
import { answer, isWriting } from "@/evaluation/asking";
import { proveBoundedModelCheck, proveInductiveInvariant } from "@/logic/bmc";
import { runCalcProof } from "@/logic/calc";
import type { LogicDatabase } from "@/logic/database";
import { extractExplanationAssumptions, extractExplanationFacts, proveRules, verifyProof } from "@/logic/proof";
import { solveSat } from "@/logic/sat";
import { runSimplifier } from "@/logic/simp";
import { solveSmt } from "@/logic/smt";
import { proveLiveness, proveRefinement } from "@/logic/temporal";
import { isGoal, LogicForm, logicFunction } from "@/logic/terms";
import { validateTrace } from "@/logic/trace";
import { proveLaws, verifyFunction } from "@/logic/verify";
import { over } from "@/modules/lib/shared";
import { LionDatabaseService } from "@/services/database";
import { proveTransport } from "@/logic/transport";

const ExplanationRecord = Schema.Record(Schema.String, Schema.Unknown);

const specOf = (kind: string): string =>
  `${kind} specification object`;

const withDb = <A, E, R>(fn: (database: LogicDatabase, spec: unknown) => Effect.Effect<A, E, R>, expected: string) =>
  takes(1, ((spec: unknown) => Effect.flatMap(LionDatabaseService, ((db) => fn(db, spec)))), expected);

const goalProofForm = (formName: LogicForm["form"], arity: number | readonly [number, number], expected: string, goalKind: string, extract: (args: readonly unknown[]) => {
    readonly goal: unknown;
    readonly parts: readonly unknown[];
    readonly preError?: string;
  }) =>
  logicFunction(takes(arity, ((...args: unknown[]) => {
  const { goal, parts, preError } = extract(args);
  if (preError !== undefined) {
    return logicError(preError);
  }
  if (!(isGoal(goal))) {
    return expects(formName, goalKind, goal);
  }
  const form = new LogicForm(formName, parts);
  return Effect.flatMap(isWriting, ((writing) => writing ? Effect.succeed(form) : answer(form)));
}), expected));

/** Proofs: checking proof values with a small trusted kernel (`proof/valid?`), proving or refuting any closed goal (`proof/prove`), computing exact symbolic/relational interval bounds (`proof/bounds`), proving universal properties of rule-defined relations by CIC-style rule induction (`proof/rules`), checking TLA+-style temporal liveness (`proof/liveness`) and stuttering-invariant refinement (`proof/refines`), and extracting ground facts and leaf absences from `why` explanations (`proof/facts`, `proof/assumptions`). */
export const module = { "symbol": Symbol("proof"), "valid?": takes([1, 2], ((proof: unknown, claim?: unknown) => Effect.succeed(verifyProof(proof, claim))), "a proof and optional claim"), "sensitivity": goalProofForm("proof/sensitivity", 1, "a goal", "a goal or boolean", (([goal]) => ({ goal, "parts": [goal] }))), "prove": goalProofForm("proof/prove", [1, 2], "a goal and optional options", "a goal or boolean", (([goal, options]) => ({ goal, "parts": options === undefined ? [goal] : [goal, options] }))), "bounds": goalProofForm("proof/bounds", 2, "a numeric expression and a goal", "a goal", (([target, goal]) => ({ goal, "parts": [target, goal] }))), "optimize": goalProofForm("proof/optimize", 3, "a direction, a numeric objective, and a goal", "a goal", (([direction, target, goal]) => ({ goal, "parts": [direction, target, goal], ...(((direction !== "min") && (direction !== "max") ? { "preError": expectsText("proof/optimize", "\"min\" or \"max\" as direction", direction) } : {  })) }))), "rules": takes([1, 2], ((target: unknown, schema?: unknown) => Effect.gen(function* () {
  const database = yield* LionDatabaseService;
  return yield* proveRules(database, target, schema);
})), "a relation and a schema, or a record of relations to schemas"), "liveness": withDb(proveLiveness, specOf("a liveness")), "refines": withDb(proveRefinement, specOf("a refinement")), "invariant": withDb(proveInductiveInvariant, specOf("an inductive invariant")), "bmc": withDb(proveBoundedModelCheck, specOf("a bounded model checking")), "simp": takes(1, runSimplifier, specOf("a rewrite")), "sat": takes(1, solveSat, "a CNF clause list or propositional formula"), "smt": takes(1, solveSmt, "an SMT formula or options object"), "calc": takes(1, runCalcProof, specOf("a calc proof")), "trace": takes(1, validateTrace, specOf("a trace validation")), "facts": over([ExplanationRecord], extractExplanationFacts), "assumptions": over([ExplanationRecord], extractExplanationAssumptions), "transport": withDb(proveTransport, specOf("a proof transport")), "laws": withDb(proveLaws, specOf("an algebraic law")), "verify": withDb(verifyFunction, specOf("a graduated verification")) };
