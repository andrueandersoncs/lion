/**
 * Effect-first public API for `@lionlang/core`.
 */

export { analyze, flattenAnalysis } from "./analysis/analyze.ts";
export { applyJsonPatches, suggestFixes } from "./analysis/autofix.ts";
export { extractHoles, lint } from "./analysis/lint.ts";
export { type LionDslExpr, l } from "./dsl.ts";
export {
  ConflictError,
  LogicError,
  PermissionError,
} from "./errors/evaluation.ts";
export { evaluate, run, runWithMetrics, watch } from "./evaluation/evaluate.ts";
export { runIncomplete } from "./evaluation/incomplete.ts";
export { metaEval } from "./evaluation/meta-eval.ts";
export { profileRun } from "./evaluation/profile.ts";
export { readJson, writeJson } from "./evaluation/reading.ts";
export type {
  DatabasePermissions,
  ExecutionLimits,
  ExecutionMetrics,
} from "./evaluation/sandbox.ts";
export {
  decodeWire,
  encodeWire,
  parseWire,
  stringifyWire,
} from "./evaluation/wire.ts";
export {
  viewDatabaseHistory,
  viewDatabaseValidAt,
  viewDatabaseValidBetween,
  viewDatabaseValidDuring,
} from "./logic/bitemporal.ts";
export type {
  CalmProofResult,
  CalmProofSpec,
  MonotonicDelta,
  ZSetDeltaEntry,
  ZSetDeltaOptions,
  ZSetDeltaReport,
  ZSetGuarantee,
} from "./logic/calm.ts";
export {
  computeZSetDelta,
  extractMonotonicDelta,
  proveCalm,
} from "./logic/calm.ts";
export type {
  CalmAnalysis,
  CoordinationKind,
  CoordinationPoint,
} from "./logic/calm-analysis.ts";
export { analyzeCalm, verifyCalmCertificate } from "./logic/calm-analysis.ts";
export type { EffectTier } from "./logic/calm-kernel.ts";
export {
  copyOf,
  LogicDatabase,
  listenDatabase,
} from "./logic/database.ts";
export type {
  DescribeRelationOptions,
  RelationCalmSummary,
  RelationDescription,
} from "./logic/datomic.ts";
export {
  describeRelation,
  filterDatabase,
  historyOf,
  pullFromDatabase,
  pullManyFromDatabase,
  txDataOf,
  txRangeOf,
  viewDatabaseAsOf,
  viewDatabaseSince,
} from "./logic/datomic.ts";
export { DependencyTracker } from "./logic/dependency-tracking.ts";
export { DistributedStore, openDistributedStore } from "./logic/distributed.ts";
export { DistributedSnapshot } from "./logic/distributed-rows.ts";
export { explainQuery } from "./logic/explain-plan.ts";
export { DurableGcRoots, gcDistributedStore } from "./logic/gc-roots.ts";
export type {
  Branch,
  CommitOptions,
  CommitReceipt,
  CommitResult,
  IdempotencyRecord,
  JournalEntry,
  JournaledDatabase,
  JournalStore,
  ReadConsistency,
  ReadReplica,
} from "./logic/journal.ts";
export {
  MemoryJournalStore,
  openJournal,
  openReadReplica,
} from "./logic/journal.ts";
export type {
  DatabaseJsonSchemas,
  JsonSchema,
  LionProgramJsonSchemaOptions,
  ProgramSchemaMode,
  ToJsonSchemaOptions,
} from "./logic/json-schema.ts";
export {
  databaseToJsonSchema,
  lionProgramJsonSchema,
} from "./logic/json-schema.ts";
export { ensureNorms } from "./logic/norms.ts";
export type {
  AnswerabilityReport,
  ConceptCoverage,
  EmptyFilterDiagnostic,
  ForeignKeyEdge,
  JoinHop,
  OntologySearchHit,
} from "./logic/ontology.ts";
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
export type {
  ActOutcome,
  ActPreview,
  ActProtocol,
  PreviewProposedActsOptions,
  PreviewProposedActsResult,
  ProposedAct,
  ProposedActDeltaItem,
  ProposedActProofItem,
  ReconcilerCalmSummary,
} from "./logic/reconcile.ts";
export {
  previewActs,
  previewProposedActs,
  reconcileOnce,
  reconcileUntilIdle,
} from "./logic/reconcile.ts";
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
  formatSnapshot,
  loadDatabase,
  saveDatabase,
} from "./logic/snapshot.ts";
export {
  EpochSyncController,
  syncDistributedReplica,
  walkCommitReachable,
} from "./logic/sync-walker.ts";
export { safeStdlib, stdlib } from "./modules/index.ts";
export type { EvaluateResult, EvaluationError } from "./types/evaluation.ts";
