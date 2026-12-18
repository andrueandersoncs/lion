/**
 * `@lionlang/core` — Unified 5-in-1 Mathematical Kernel for Lion.
 *
 * Pure strict TypeScript, zero runtime dependencies, zero self-hosting,
 * authored as S-expressions inside JSON (`["op", ...args]`), mapped 1:1 to
 * the Lean 4.21.0 verified foundation in `.lion/proofs/kernel-v2/`.
 *
 * Five engines unified in one minimal kernel:
 *  1. Lisp (exact Q rationals, canonical values, pattern matching, algebraic effects, thunks, typed holes, capability-gated eval)
 *  2. Datalog+- (3-valued WFS, CALM Z-sets, Skolem chase, EGD congruence, Lisp-in-Logic deferral, assuming, why)
 *  3. Proof Engine (tiny 9-primitive De Bruijn kernel + CDCL SAT/LRAT, exact Q Farkas/LIA/SOS, Nelson-Oppen DPLL(T))
 *  4. State Machine & TLA+ Engine (serial safety, symbolic induction, WF/SF Tarjan SCC liveness, stuttering refinement, safety-only symmetry, active disambiguation)
 *  5. Layer-B Storage Algebras (bitemporal + physical excision, Prolly/Merkle SHA-256 roots, 3-way merge, OCC, overlays)
 */
import { createFuel, type Outcome } from "./effect.ts";
import { runEval } from "./eval.ts";
import {
  defaultEnv,
  type Env,
  type JsonExpr,
  KernelState,
  type RuntimeVal,
} from "./eval-primitives.ts";

export * from "./analyze.ts";
export * from "./datalog.ts";
export * from "./disambiguate.ts";
export * from "./effect.ts";
export * from "./effect-wp.ts";
export * from "./euf-chase.ts";
export * from "./eval.ts";
export * from "./eval-logic.ts";
export * from "./eval-primitives.ts";
export * from "./eval-verify.ts";
export * from "./format.ts";
export * from "./proof-kernel.ts";
export * from "./rational.ts";
export * from "./schema.ts";
export * from "./snapshot.ts";
export * from "./solvers.ts";
export * from "./solvers-arith.ts";
export * from "./solvers-sat.ts";
export * from "./storage.ts";
export * from "./temporal.ts";
export {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  type Bel,
  belAnd,
  belCertifies,
  belConsistent,
  belJoinK,
  belLeK,
  belLeT,
  belMeetK,
  belNot,
  belOr,
  canonFields,
  canonVal,
  containsHole,
  fits,
  fitsRow,
  keyCmp,
  objGet,
  objSet,
  ratEqVal,
  type Schema,
  V_FALSE,
  V_NULL,
  V_TRUE,
  type Val,
  vAdt,
  vArr,
  valCmp,
  valEq,
  valFromJson,
  valKey,
  valToJson,
  vBel,
  vBool,
  vHole,
  vObj,
  vRat,
  vStr,
  vUnknown,
} from "./value.ts";
export * from "./zset.ts";

export interface KernelSession {
  readonly env: Map<string, RuntimeVal>;
  readonly eval: (expr: JsonExpr) => Outcome<RuntimeVal, string>;
  readonly state: KernelState;
}

export interface KernelOptions {
  readonly bindings?: Readonly<Record<string, RuntimeVal>>;
  readonly fuelBudget?: number;
}

/** Creates a stateful 5-in-1 Lion kernel session for evaluating JSON S-expression programs. */
export const createKernel = (opts?: KernelOptions): KernelSession => {
  const env = defaultEnv();
  if (opts?.bindings !== undefined) {
    for (const [k, v] of Object.entries(opts.bindings)) {
      env.set(k, v);
    }
  }
  const state = new KernelState(
    opts?.fuelBudget === undefined
      ? undefined
      : { fuel: createFuel(opts.fuelBudget) }
  );
  return {
    env,
    state,
    eval: (expr: JsonExpr) => runEval(expr, env, state),
  };
};

/** Evaluates a standalone JSON S-expression in a fresh 5-in-1 kernel session. */
export const evaluate = (
  expr: JsonExpr,
  env?: Env,
  state?: KernelState
): Outcome<RuntimeVal, string> => runEval(expr, env, state);
