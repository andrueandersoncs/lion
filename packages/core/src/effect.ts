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
export type {
  CalmAnalysis,
  CalmProofResult,
  CalmProofSpec,
  CoordinationKind,
  CoordinationPoint,
  MonotonicDelta,
  ZSetDeltaEntry,
  ZSetDeltaOptions,
  ZSetDeltaReport,
  ZSetGuarantee,
} from "./logic/calm.ts";
export {
  analyzeCalm,
  computeZSetDelta,
  extractMonotonicDelta,
  proveCalm,
  verifyCalmCertificate,
} from "./logic/calm.ts";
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
  txDataOf,
  txRangeOf,
  viewDatabaseAsOf,
  viewDatabaseSince,
} from "./logic/datomic.ts";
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
  formatSnapshot,
  loadDatabase,
  saveDatabase,
} from "./logic/snapshot.ts";
export { safeStdlib, stdlib } from "./modules/index.ts";
export type { EvaluateResult, EvaluationError } from "./types/evaluation.ts";
