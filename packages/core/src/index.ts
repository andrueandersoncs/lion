/**
 * Promise & sync public API for `@lionlang/core`, plus curated Lion DSL (`l`), database helpers, analysis, bundler, CALM, ontology, and proof verification.
 */

import { Cause, Effect, Exit } from "effect";
import {
  analyze,
  flattenAnalysis,
  type SemanticNode,
} from "./analysis/analyze.ts";
import { lint } from "./analysis/lint.ts";
import { l, type QueryRow } from "./dsl.ts";
import { errorMessage } from "./errors/evaluation.ts";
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
import {
  definitionBindings,
  LogicDatabase,
  relationBindings,
  schemaBindings,
} from "./logic/database.ts";
import { runFastSingleAtomQuery } from "./logic/fast-single-query.ts";
import {
  formatSnapshot as formatSnapshotProgram,
  type SnapshotOptions,
  saveDatabase,
} from "./logic/snapshot.ts";
import { safeStdlib } from "./modules/index.ts";
import {
  decodeExpression,
  type LionExpressionType,
} from "./schemas/lion-expression.ts";

export { analyze, flattenAnalysis } from "./analysis/analyze.ts";
export {
  BundleError,
  type BundleErrorCode,
  type BundleResult,
  bundleProgram,
  bundleProgramSync,
  hasTopLevelImports,
  type ModuleResolver,
  type SyncModuleResolver,
} from "./analysis/index.ts";
export { extractHoles, lint } from "./analysis/lint.ts";
export {
  type ExtractLogicVars,
  type LionDslExpr,
  type LogicVar,
  l,
  type QueryRow,
  type StripLogicPrefix,
  type TupleOfLength,
  type TypedRelation,
} from "./dsl.ts";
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
export { extractMonotonicDelta, proveCalm } from "./logic/calm.ts";
export { analyzeCalm, verifyCalmCertificate } from "./logic/calm-analysis.ts";
export { LogicDatabase } from "./logic/database.ts";
export { DependencyTracker } from "./logic/dependency-tracking.ts";
export { DistributedStore, openDistributedStore } from "./logic/distributed.ts";
export { explainQuery } from "./logic/explain-plan.ts";
export { DurableGcRoots, gcDistributedStore } from "./logic/gc-roots.ts";
export { MemoryJournalStore, openJournal } from "./logic/journal.ts";
export { ensureNorms } from "./logic/norms.ts";
export {
  checkAnswerable,
  discoverForeignKeys,
  findJoinPath,
  probeEmptyQuery,
  searchOntology,
} from "./logic/ontology.ts";
export {
  OptimisticOverlay,
  openOptimisticOverlay,
} from "./logic/optimistic.ts";
export { verifyProof } from "./logic/proof.ts";
export { previewProposedActs } from "./logic/reconcile.ts";
export {
  formatCrossDbRef,
  parseCrossDbRef,
  queryAcrossDatabases,
  resolveCrossDbRef,
} from "./logic/reference.ts";
export { createResourceBudget, ResourceAccount } from "./logic/resource.ts";
export {
  createInvertedTextIndex,
  createVectorIndex,
  SecondaryIndexRegistry,
} from "./logic/secondary-index.ts";
export {
  EpochSyncController,
  syncDistributedReplica,
  walkCommitReachable,
} from "./logic/sync-walker.ts";
export {
  approveChange,
  approveRealization,
  makeTrue,
  realizeChange,
  safeStdlib,
  stdlib,
  verifyChange,
  verifyRealization,
} from "./modules/index.ts";
export type { ChangeProposal } from "./modules/planning/make-true.ts";
export type { PlanRequest } from "./modules/planning/native.ts";
export type {
  Predicate as PlanPredicate,
  Realization,
  Requirement,
  Verdict as RealizationVerdict,
} from "./modules/planning/realize.ts";
export type {
  AllowedChange,
  Atom,
  Goal,
  MakeTrueProblem,
} from "./modules/planning/world.ts";

export interface EvalLionOptions {
  readonly database?: LogicDatabase;
  readonly environment?: Readonly<Record<string, unknown>>;
  readonly limits?: ExecutionLimits;
  readonly permissions?: DatabasePermissions;
}

export interface CheckOptions {
  readonly claims?: boolean;
  readonly database?: LogicDatabase;
  readonly environment?: Readonly<Record<string, unknown>>;
}

export interface CheckDiagnostic {
  readonly at: string;
  readonly message: string;
  readonly severity: "error" | "warning";
}

export interface LionSessionOptions {
  readonly database?: LogicDatabase;
  readonly environment?: Readonly<Record<string, unknown>>;
  readonly limits?: ExecutionLimits;
  readonly permissions?: DatabasePermissions;
}

export interface LionSession {
  readonly assuming: (
    changes: readonly unknown[],
    expression: unknown,
    options?: EvalLionOptions
  ) => Promise<unknown>;
  readonly check: (
    program: unknown,
    options?: Omit<CheckOptions, "database">
  ) => readonly CheckDiagnostic[];
  readonly database: LogicDatabase;
  readonly eval: (
    program: unknown,
    options?: EvalLionOptions
  ) => Promise<unknown>;
  readonly evalSync: (program: unknown, options?: EvalLionOptions) => unknown;
  readonly find: (
    template: unknown,
    goal: unknown,
    options?: EvalLionOptions
  ) => Promise<readonly unknown[]>;
  readonly formatSnapshot: (options?: SnapshotOptions) => string;
  readonly prove: (
    goalOrSpec: unknown,
    proofOptions?: unknown,
    evalOptions?: EvalLionOptions
  ) => Promise<unknown>;
  readonly query: <const G = unknown>(
    goal: G,
    queryOptions?: Readonly<Record<string, unknown>>,
    evalOptions?: EvalLionOptions
  ) => Promise<readonly QueryRow<G>[]>;
  readonly snapshot: (options?: SnapshotOptions) => LionExpressionType;
  readonly why: (goal: unknown, options?: EvalLionOptions) => Promise<unknown>;
  readonly zsetDelta: (
    candidateChanges: unknown,
    options?: ZSetDeltaOptions & {
      readonly environment?: Readonly<Record<string, unknown>>;
    }
  ) => Promise<ZSetDeltaReport>;
}

const unwrapExit = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  throw Cause.squash(exit.cause);
};

const runPromiseClean = async <A, E>(eff: Effect.Effect<A, E>): Promise<A> =>
  unwrapExit(await Effect.runPromiseExit(eff));

const runSyncClean = <A, E>(eff: Effect.Effect<A, E>): A =>
  unwrapExit(Effect.runSyncExit(eff));

const buildRunOptions = (options?: EvalLionOptions) => ({
  ...(options?.database === undefined ? {} : { database: options.database }),
  ...(options?.limits === undefined ? {} : { limits: options.limits }),
  ...(options?.permissions === undefined
    ? {}
    : { permissions: options.permissions }),
});

const mergeEvalOptions = (
  database: LogicDatabase,
  options?: EvalLionOptions
): EvalLionOptions => ({
  database,
  environment: options?.environment ?? safeStdlib,
  ...(options?.limits === undefined ? {} : { limits: options.limits }),
  ...(options?.permissions === undefined
    ? {}
    : { permissions: options.permissions }),
});

/** Creates a fresh in-memory Lion `LogicDatabase`. */
export const createDatabase = (): LogicDatabase => new LogicDatabase();

/** Evaluates any Lion JSON expression asynchronously (`Promise`), throwing unwrapped errors. Defaults to `safeStdlib`. */
export const evalLion = (
  program: unknown,
  options?: EvalLionOptions
): Promise<unknown> =>
  runPromiseClean(
    run(program, options?.environment ?? safeStdlib, buildRunOptions(options))
  );

/** Evaluates any synchronous Lion JSON expression directly, throwing unwrapped errors. Defaults to `safeStdlib`. */
export const evalLionSync = (
  program: unknown,
  options?: EvalLionOptions
): unknown =>
  runSyncClean(
    run(program, options?.environment ?? safeStdlib, buildRunOptions(options))
  );

/** Runs a Datalog `query` against `database` and returns matching row objects. Defaults to `safeStdlib`. */
export const query = <const G = unknown>(
  database: LogicDatabase,
  goal: G,
  queryOptions?: Readonly<Record<string, unknown>>,
  evalOptions?: EvalLionOptions
): Promise<readonly QueryRow<G>[]> => {
  if (queryOptions === undefined && evalOptions === undefined) {
    const fast = runFastSingleAtomQuery(database, goal, safeStdlib);
    if (fast !== undefined) {
      return Promise.resolve(fast as readonly QueryRow<G>[]);
    }
  }
  return evalLion(
    queryOptions === undefined ? l.query(goal) : l.query(goal, queryOptions),
    mergeEvalOptions(database, evalOptions)
  ) as Promise<readonly QueryRow<G>[]>;
};

/** Evaluates a Datalog `find` comprehension against `database`. Defaults to `safeStdlib`. */
export const find = (
  database: LogicDatabase,
  template: unknown,
  goal: unknown,
  options?: EvalLionOptions
): Promise<readonly unknown[]> =>
  evalLion(
    l.find(template, goal),
    mergeEvalOptions(database, options)
  ) as Promise<readonly unknown[]>;

/** Explains why a closed `goal` holds or fails against `database`. Defaults to `safeStdlib`. */
export const why = (
  database: LogicDatabase,
  goal: unknown,
  options?: EvalLionOptions
): Promise<unknown> =>
  evalLion(l.why(goal), mergeEvalOptions(database, options));

/** Evaluates `expression` against `database` with counterfactual `changes` applied without mutating `database`. */
export const assuming = (
  database: LogicDatabase,
  changes: readonly unknown[],
  expression: unknown,
  options?: EvalLionOptions
): Promise<unknown> =>
  evalLion(
    l.assuming(...changes, expression),
    mergeEvalOptions(database, options)
  );

/** Proves a closed goal, SMT/SAT formula, inductive invariant, BMC spec, refinement, or trace via `proof/prove`. Defaults to `safeStdlib`. */
export const prove = (
  database: LogicDatabase,
  goalOrSpec: unknown,
  proofOptions?: unknown,
  evalOptions?: EvalLionOptions
): Promise<unknown> =>
  evalLion(
    l.prove(goalOrSpec, proofOptions),
    mergeEvalOptions(database, evalOptions)
  );

/** Computes counterfactual Z-set (`+1` / `-1`) relation deltas for `candidateChanges` without mutating `database`. Defaults to `safeStdlib`. */
export const zsetDelta = (
  database: LogicDatabase,
  candidateChanges: unknown,
  options?: ZSetDeltaOptions & {
    readonly environment?: Readonly<Record<string, unknown>>;
  }
): Promise<ZSetDeltaReport> => {
  const { environment, ...deltaOptions } = options ?? {};
  return runPromiseClean(
    computeZSetDelta(
      database,
      candidateChanges,
      environment ?? safeStdlib,
      deltaOptions
    )
  );
};

/** Serializes `database` into a self-contained Lion JSON snapshot program. */
export const snapshot = (
  database: LogicDatabase,
  options?: SnapshotOptions
): LionExpressionType =>
  runSyncClean(saveDatabase(database, options)) as LionExpressionType;

/** Formats `database` as deterministic canonical Lion JSON text with one fact per line. */
export const formatSnapshot = (
  database: LogicDatabase,
  options?: SnapshotOptions
): string =>
  formatSnapshotProgram(snapshot(database, options) as readonly unknown[]);

/** Evaluates a Lion snapshot or program into a fresh `LogicDatabase`. Defaults to `safeStdlib`. */
export const loadDatabase = async (
  program: unknown,
  options?: EvalLionOptions
): Promise<LogicDatabase> => {
  const db = createDatabase();
  await evalLion(program, {
    ...(options?.environment === undefined
      ? {}
      : { environment: options.environment }),
    ...(options?.limits === undefined ? {} : { limits: options.limits }),
    ...(options?.permissions === undefined
      ? {}
      : { permissions: options.permissions }),
    database: db,
  });
  return db;
};

const isCheckOptions = (value: unknown): value is CheckOptions =>
  typeof value === "object" &&
  value !== null &&
  ("database" in value || "environment" in value || "claims" in value);

/** Statically checks a Lion JSON expression (combining `analyze` + Datalog `lint`) and returns pointer-indexed diagnostics. */
export const check = (
  program: unknown,
  optionsOrEnv?: CheckOptions | Readonly<Record<string, unknown>>
): readonly CheckDiagnostic[] => {
  const decodedExit = Effect.runSyncExit(decodeExpression(program));
  if (!Exit.isSuccess(decodedExit)) {
    return [
      {
        at: "",
        message: errorMessage(Cause.squash(decodedExit.cause)),
        severity: "error",
      },
    ];
  }
  const decoded = decodedExit.value;
  const opts: CheckOptions = isCheckOptions(optionsOrEnv)
    ? optionsOrEnv
    : optionsOrEnv === undefined
      ? {}
      : { environment: optionsOrEnv };
  const database = opts.database;
  const environment: Record<string, unknown> = {
    ...(opts.environment ?? safeStdlib),
    ...(database === undefined
      ? {}
      : {
          ...relationBindings(database),
          ...schemaBindings(database),
          ...definitionBindings(database),
        }),
  };
  const analyzeDiags: CheckDiagnostic[] = flattenAnalysis(
    analyze(decoded, environment) as SemanticNode
  )
    .filter((n) => n.diagnostic !== undefined || n.warning !== undefined)
    .map((n) => ({
      at: n.pointer,
      message: n.diagnostic ?? n.warning ?? "",
      severity: n.diagnostic === undefined ? "warning" : "error",
    }));
  const declared = database === undefined ? [] : [...database.relations.keys()];
  const lintDiags: CheckDiagnostic[] = runSyncClean(
    lint(
      decoded,
      declared,
      database,
      opts.claims === undefined ? undefined : { claims: opts.claims }
    )
  ).map((w) => ({
    at: w.at,
    message: w.warning,
    severity: "warning",
  }));
  return [...analyzeDiags, ...lintDiags];
};

/** Creates a stateful ergonomic session wrapping a `LogicDatabase` and default evaluation options. */
export const createSession = (options?: LionSessionOptions): LionSession => {
  const database = options?.database ?? createDatabase();
  const baseOpts = (override?: EvalLionOptions): EvalLionOptions => ({
    database,
    environment: override?.environment ?? options?.environment ?? safeStdlib,
    ...(override?.limits === undefined
      ? options?.limits === undefined
        ? {}
        : { limits: options.limits }
      : { limits: override.limits }),
    ...(override?.permissions === undefined
      ? options?.permissions === undefined
        ? {}
        : { permissions: options.permissions }
      : { permissions: override.permissions }),
  });

  return {
    assuming: (changes, expression, override) =>
      assuming(database, changes, expression, baseOpts(override)),
    check: (program, checkOpts) =>
      check(program, {
        database,
        environment:
          checkOpts?.environment ?? options?.environment ?? safeStdlib,
        ...(checkOpts?.claims === undefined
          ? {}
          : { claims: checkOpts.claims }),
      }),
    database,
    eval: (program, override) => evalLion(program, baseOpts(override)),
    evalSync: (program, override) => evalLionSync(program, baseOpts(override)),
    find: (template, goal, override) =>
      find(database, template, goal, baseOpts(override)),
    formatSnapshot: (snapOpts) => formatSnapshot(database, snapOpts),
    prove: (goalOrSpec, proofOpts, override) =>
      prove(database, goalOrSpec, proofOpts, baseOpts(override)),
    query: (goal, queryOpts, override) =>
      query(database, goal, queryOpts, baseOpts(override)),
    snapshot: (snapOpts) => snapshot(database, snapOpts),
    why: (goal, override) => why(database, goal, baseOpts(override)),
    zsetDelta: (candidateChanges, deltaOpts) =>
      zsetDelta(database, candidateChanges, {
        ...(deltaOpts ?? {}),
        environment:
          deltaOpts?.environment ?? options?.environment ?? safeStdlib,
      }),
  };
};
