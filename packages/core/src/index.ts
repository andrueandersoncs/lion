/**
 * Promise & sync public API for `@lionlang/core`, plus curated Lion DSL (`l`), database helpers, analysis, CALM, ontology, and proof verification.
 */

import { Effect } from "effect";
import {
  analyze,
  flattenAnalysis,
  type SemanticNode,
} from "./analysis/analyze.ts";
import { l } from "./dsl.ts";
import { run } from "./evaluation/evaluate.ts";
import type {
  DatabasePermissions,
  ExecutionLimits,
} from "./evaluation/sandbox.ts";
import {
  computeZSetDelta,
  type ZSetDeltaOptions,
  type ZSetDeltaReport,
} from "./logic/calm.ts";
import { LogicDatabase } from "./logic/database.ts";
import { safeStdlib, stdlib } from "./modules/index.ts";
import type { LionExpressionType } from "./schemas/lion-expression.ts";

export { analyze, flattenAnalysis } from "./analysis/analyze.ts";
export { extractHoles, lint } from "./analysis/lint.ts";
export { type LionDslExpr, l } from "./dsl.ts";
export type {
  AnswerabilityReport,
  CalmAnalysis,
  CalmProofResult,
  CalmProofSpec,
  DescribeRelationOptions,
  EmptyFilterDiagnostic,
  ForeignKeyEdge,
  JoinHop,
  JournaledDatabase,
  OntologySearchHit,
  PreviewProposedActsOptions,
  PreviewProposedActsResult,
  ProposedAct,
  ProposedActDeltaItem,
  ProposedActProofItem,
  ReconcilerCalmSummary,
  RelationCalmSummary,
  RelationDescription,
  ZSetDeltaEntry,
  ZSetDeltaOptions,
  ZSetDeltaReport,
  ZSetGuarantee,
} from "./effect.ts";
export {
  ConflictError,
  LogicError,
  PermissionError,
} from "./errors/evaluation.ts";
export { readJson, writeJson } from "./evaluation/reading.ts";
export {
  analyzeCalm,
  extractMonotonicDelta,
  proveCalm,
  verifyCalmCertificate,
} from "./logic/calm.ts";
export { LogicDatabase } from "./logic/database.ts";
export { MemoryJournalStore, openJournal } from "./logic/journal.ts";
export {
  checkAnswerable,
  discoverForeignKeys,
  findJoinPath,
  probeEmptyQuery,
  searchOntology,
} from "./logic/ontology.ts";
export { verifyProof } from "./logic/proof.ts";
export { previewProposedActs } from "./logic/reconcile.ts";
export { safeStdlib, stdlib } from "./modules/index.ts";

export interface EvalLionOptions {
  readonly database?: LogicDatabase;
  readonly environment?: Readonly<Record<string, unknown>>;
  readonly limits?: ExecutionLimits;
  readonly permissions?: DatabasePermissions;
}

const buildRunOptions = (options?: EvalLionOptions) => ({
  ...(options?.database === undefined ? {} : { database: options.database }),
  ...(options?.limits === undefined ? {} : { limits: options.limits }),
  ...(options?.permissions === undefined
    ? {}
    : { permissions: options.permissions }),
});

/** Creates a fresh in-memory Lion `LogicDatabase`. */
export const createDatabase = (): LogicDatabase => new LogicDatabase();

/** Evaluates any Lion JSON expression asynchronously (`Promise`). Defaults to `safeStdlib`. */
export const evalLion = (
  program: unknown,
  options?: EvalLionOptions
): Promise<unknown> =>
  Effect.runPromise(
    run(program, options?.environment ?? safeStdlib, buildRunOptions(options))
  );

/** Evaluates any synchronous Lion JSON expression directly. Defaults to `safeStdlib`. */
export const evalLionSync = (
  program: unknown,
  options?: EvalLionOptions
): unknown =>
  Effect.runSync(
    run(program, options?.environment ?? safeStdlib, buildRunOptions(options))
  );

/** Runs a Datalog `query` against `database` and returns matching row objects. */
export const query = (
  database: LogicDatabase,
  goal: unknown,
  options?: Readonly<Record<string, unknown>>
): Promise<readonly Record<string, unknown>[]> =>
  evalLion(options === undefined ? l.query(goal) : l.query(goal, options), {
    database,
    environment: stdlib,
  }) as Promise<readonly Record<string, unknown>[]>;

/** Evaluates a Datalog `find` comprehension against `database`. */
export const find = (
  database: LogicDatabase,
  template: unknown,
  goal: unknown
): Promise<readonly unknown[]> =>
  evalLion(l.find(template, goal), {
    database,
    environment: stdlib,
  }) as Promise<readonly unknown[]>;

/** Explains why a closed `goal` holds or fails against `database`. */
export const why = (database: LogicDatabase, goal: unknown): Promise<unknown> =>
  evalLion(l.why(goal), { database, environment: stdlib });

/** Proves a closed goal, SMT/SAT formula, inductive invariant, BMC spec, refinement, or trace via `proof/prove`. */
export const prove = (
  database: LogicDatabase,
  goalOrSpec: unknown,
  options?: unknown
): Promise<unknown> =>
  evalLion(l.prove(goalOrSpec, options), { database, environment: stdlib });

/** Computes counterfactual Z-set (`+1` / `-1`) relation deltas for `candidateChanges` without mutating `database`. */
export const zsetDelta = (
  database: LogicDatabase,
  candidateChanges: unknown,
  options?: ZSetDeltaOptions
): Promise<ZSetDeltaReport> =>
  Effect.runPromise(
    computeZSetDelta(database, candidateChanges, stdlib, options)
  );

export interface CheckDiagnostic {
  readonly at: string;
  readonly message: string;
  readonly severity: "error" | "warning";
}

/** Statically checks a Lion JSON expression and returns pointer-indexed error and warning diagnostics. */
export const check = (
  program: LionExpressionType,
  environment: Readonly<Record<string, unknown>> = safeStdlib
): readonly CheckDiagnostic[] =>
  flattenAnalysis(analyze(program, environment) as SemanticNode)
    .filter((n) => n.diagnostic !== undefined || n.warning !== undefined)
    .map((n) => ({
      at: n.pointer,
      message: n.diagnostic ?? n.warning ?? "",
      severity: n.diagnostic === undefined ? "warning" : "error",
    }));
