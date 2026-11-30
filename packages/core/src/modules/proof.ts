import { Effect, Schema } from "effect";
import { logicError, takes } from "@/errors/evaluation";
import { answer, isWriting } from "@/evaluation/asking";
import { proveBoundedModelCheck, proveInductiveInvariant } from "@/logic/bmc";
import { runCalcProof } from "@/logic/calc";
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

/**
 * Proofs: checking proof values with a small trusted kernel (`proof/valid?`),
 * proving or refuting any closed goal (`proof/prove`), computing exact
 * symbolic/relational interval bounds (`proof/bounds`), proving universal
 * properties of rule-defined relations by CIC-style rule induction
 * (`proof/rules`), checking TLA+-style temporal liveness (`proof/liveness`)
 * and stuttering-invariant refinement (`proof/refines`), and extracting ground
 * facts and leaf absences from `why` explanations (`proof/facts`,
 * `proof/assumptions`).
 */
export const module = {
  symbol: Symbol("proof"),

  /**
   * Whether a proof value (linear refutation, integer split tree, case split,
   * induction proof, lemma composition, `proof/prove` result, `proof/bounds`
   * result, or `why` derivation) checks out under the trusted kernel without
   * invoking the solver. With a second `claim` argument, also verifies that
   * the proof establishes that specific bound specification, relation target,
   * or ground fact/absence.
   */
  "valid?": takes(
    [1, 2],
    (proof: unknown, claim?: unknown) =>
      Effect.succeed(verifyProof(proof, claim)),
    "a proof and optional claim"
  ),

  /**
   * All-derivations epistemic sensitivity analysis for a closed goal: identifies
   * critical single-point-of-failure base facts, redundant facts backed by
   * alternative derivations, resilience, and minimal retraction cut-sets.
   */
  sensitivity: logicFunction(
    takes(
      1,
      (goal: unknown) =>
        Effect.gen(function* () {
          if (!isGoal(goal)) {
            return yield* logicError(
              `proof/sensitivity expects a goal or boolean, but found ${show(goal)}.`
            );
          }
          const form = new LogicForm("proof/sensitivity", [goal]);
          return (yield* isWriting) ? form : yield* answer(form);
        }),
      "a goal"
    )
  ),

  /**
   * Proves or refutes a closed goal (formal universal `["not", ["exists", ...]]`
   * or empirical/derived database goal), returning a kernel-verifiable proof,
   * ground facts, closed-world assumptions, or a concrete counterexample.
   */
  prove: logicFunction(
    takes(
      [1, 2],
      (goal: unknown, options?: unknown) =>
        Effect.gen(function* () {
          if (!isGoal(goal)) {
            return yield* logicError(
              `proof/prove expects a goal or boolean, but found ${show(goal)}.`
            );
          }
          const form = new LogicForm(
            "proof/prove",
            options === undefined ? [goal] : [goal, options]
          );
          return (yield* isWriting) ? form : yield* answer(form);
        }),
      "a goal and optional options"
    )
  ),

  /**
   * Computes exact tight lower and upper bounds of a numeric expression over
   * every match/solution of a goal (using exact Fourier-Motzkin, Pugh's Omega,
   * and Charnes-Cooper linear-fractional projection), with endpoint witnesses
   * and kernel-checkable bound or unsatisfiability certificates.
   */
  bounds: logicFunction(
    takes(
      2,
      (target: unknown, goal: unknown) =>
        Effect.gen(function* () {
          if (!isGoal(goal)) {
            return yield* logicError(
              `proof/bounds expects a goal, but found ${show(goal)}.`
            );
          }
          const form = new LogicForm("proof/bounds", [target, goal]);
          return (yield* isWriting) ? form : yield* answer(form);
        }),
      "a numeric expression and a goal"
    )
  ),

  /**
   * Computes the exact minimum (`"min"`) or maximum (`"max"`) of a numeric
   * objective over every match/solution of a goal, returning the optimal value,
   * achieving witness, and a duality-certified optimality proof verified by
   * `proof/valid?`.
   */
  optimize: logicFunction(
    takes(
      3,
      (direction: unknown, target: unknown, goal: unknown) =>
        Effect.gen(function* () {
          if (direction !== "min" && direction !== "max") {
            return yield* logicError(
              `proof/optimize expects "min" or "max" as direction, but found ${show(direction)}.`
            );
          }
          if (!isGoal(goal)) {
            return yield* logicError(
              `proof/optimize expects a goal, but found ${show(goal)}.`
            );
          }
          const form = new LogicForm("proof/optimize", [
            direction,
            target,
            goal,
          ]);
          return (yield* isWriting) ? form : yield* answer(form);
        }),
      "a direction, a numeric objective, and a goal"
    )
  ),

  /**
   * Proves by rule induction that every row derived by a relation (or map of
   * mutually recursive relations) fits a target schema across all databases
   * whose base relations fit their declared schemas.
   */
  rules: takes(
    [1, 2],
    (target: unknown, schema?: unknown) =>
      Effect.gen(function* () {
        const database = yield* LionDatabaseService;
        return yield* proveRules(database, target, schema);
      }),
    "a relation and a schema, or a record of relations to schemas"
  ),

  /**
   * Checks a TLA+-style temporal leads-to property (`p ~> q`, i.e. every
   * reachable `p` state eventually reaches `q`) over a finite state-transition
   * system under Weak Fairness (`wf`) and Strong Fairness (`sf`), with optional
   * safety `invariant` and TLC-style `symmetry` canonicalization. Returns a
   * kernel-verifiable `liveness` certificate or an exact lasso counterexample.
   */
  liveness: takes(
    1,
    (spec: unknown) =>
      Effect.gen(function* () {
        const database = yield* LionDatabaseService;
        return yield* proveLiveness(database, spec);
      }),
    "a liveness specification object"
  ),

  /**
   * Checks TLA+-style stuttering-invariant refinement (`concrete => abstract`)
   * under a refinement mapping `map(c) -> a`, verifying that every concrete
   * initial state maps into `abstract.init` and every concrete transition maps
   * to either a stuttering step (`map(c) = map(c')`) or a valid abstract step.
   */
  refines: takes(
    1,
    (spec: unknown) =>
      Effect.gen(function* () {
        const database = yield* LionDatabaseService;
        return yield* proveRefinement(database, spec);
      }),
    "a refinement specification object"
  ),

  /**
   * Proves a TLAPS-style symbolic inductive invariant (`init => inv`,
   * `inv /\ next => inv'`, and optional `inv => property`) over unbounded
   * state spaces via Lion's exact SMT solver, returning a kernel-verifiable
   * `inductive-invariant` certificate or phase-specific counterexample.
   */
  invariant: takes(
    1,
    (spec: unknown) =>
      Effect.gen(function* () {
        const database = yield* LionDatabaseService;
        return yield* proveInductiveInvariant(database, spec);
      }),
    "an inductive invariant specification object"
  ),

  /**
   * Runs Apalache-style symbolic Bounded Model Checking up to `depth`,
   * unrolling `init` and `next` into Lion's SMT solver and returning either a
   * concrete counterexample trace or a kernel-verifiable `bmc` certificate.
   */
  bmc: takes(
    1,
    (spec: unknown) =>
      Effect.gen(function* () {
        const database = yield* LionDatabaseService;
        return yield* proveBoundedModelCheck(database, spec);
      }),
    "a bounded model checking specification object"
  ),

  /**
   * Simplifies a term (or proves two terms equal via shared normal form) under
   * directed rewrite rules, returning a kernel-verifiable `rewrite` /
   * `rewrite-eq` certificate.
   */
  simp: takes(
    1,
    (spec: unknown) => runSimplifier(spec),
    "a rewrite specification object"
  ),

  /**
   * Decides satisfiability of a DIMACS CNF matrix or propositional formula via
   * CDCL with 1-UIP clause learning, returning a satisfying model or a
   * kernel-verifiable RUP UNSAT proof certificate.
   */
  sat: takes(
    1,
    (spec: unknown) => solveSat(spec),
    "a CNF clause list or propositional formula"
  ),

  /**
   * Native DPLL(T) SMT solver combining CDCL SAT, exact LIA/LRA arithmetic,
   * polynomial cancellation & sum-of-squares, EUF congruence closure, arrays
   * with extensionality, bit-vectors, ADTs, and iterative `forall` E-matching.
   */
  smt: takes(
    1,
    (spec: unknown) => solveSmt(spec),
    "an SMT formula or options object"
  ),

  /**
   * Lean-style structured equational and inequality reasoning chain
   * (`start op_1 t_1 op_2 ... op_n end`), verifying every step via SMT or
   * `proof/simp` and emitting a kernel-verifiable `calc` certificate.
   */
  calc: takes(
    1,
    (spec: unknown) => runCalcProof(spec),
    "a calc proof specification object"
  ),

  /**
   * Validates a concrete execution or WAL trace against a TLA+-style transition
   * spec (`init`, `next` or named `actions`, optional `invariant`,
   * `actionProperty`, and abstraction `map`), reconstructing firing actions.
   */
  trace: takes(
    1,
    (spec: unknown) => validateTrace(spec),
    "a trace validation specification object"
  ),

  /**
   * Every recorded (`given: true`) base fact a `why` explanation rests on,
   * deduplicated and sorted in canonical value order.
   */
  facts: over([ExplanationRecord], extractExplanationFacts),

  /**
   * Every leaf absent goal (closed-world negative premise or missing fact) a
   * `why` explanation rests on, deduplicated and sorted in canonical order.
   */
  assumptions: over([ExplanationRecord], extractExplanationAssumptions),
};
