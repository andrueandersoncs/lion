/**
 * Logic database, Datalog queries, Datomic views, CALM monotonicity, ontology, Prolly trees, WAL, proofs, and effect reconciliation.
 */

export { LATTICE_AGGREGATES } from "./aggregates.ts";
export type { TimePointInput, ValidTimeWindow } from "./bitemporal.ts";
export {
  extractValidTimeMeta,
  parseTimePoint,
  resolveTxCutoff,
  viewDatabaseHistory,
  viewDatabaseValidAt,
  viewDatabaseValidBetween,
  viewDatabaseValidDuring,
} from "./bitemporal.ts";
export type {
  CalmProofResult,
  CalmProofSpec,
  MonotonicDelta,
  ZSetDeltaEntry,
  ZSetDeltaOptions,
  ZSetDeltaReport,
  ZSetGuarantee,
} from "./calm.ts";
export { computeZSetDelta, extractMonotonicDelta, proveCalm } from "./calm.ts";
export type {
  CalmAnalysis,
  CoordinationKind,
  CoordinationPoint,
} from "./calm-analysis.ts";
export { analyzeCalm, verifyCalmCertificate } from "./calm-analysis.ts";
export type { EffectTier } from "./calm-kernel.ts";
export { classifyEffectTier } from "./calm-kernel.ts";
export { headsOf } from "./compile.ts";
export type {
  ExcisionRecord,
  LogicDatabaseOptions,
  PersistedDefinition,
  SchemaDeclaration,
  TxDatom,
  TxRecord,
  TxReport,
} from "./database.ts";
export {
  copyOf,
  definitionBindings,
  LogicDatabase,
  listenDatabase,
  mergeOption,
  relationBindings,
  relationMetadataOptions,
  writtenRules,
} from "./database.ts";
export type {
  ClauseStats,
  DescribeRelationOptions,
  FilterDatomInput,
  NumericBound,
  QueryStatsCollector,
  QueryStatsReport,
  QueryStatsWarning,
  RelationCalmSummary,
  RelationDescription,
} from "./datomic.ts";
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
} from "./datomic.ts";
export type {
  DependencyRegistration,
  DependencySelectorGroup,
} from "./dependency-tracking.ts";
export { DependencyTracker } from "./dependency-tracking.ts";
export { DistributedStore, openDistributedStore } from "./distributed.ts";
export { DistributedSnapshot, ProllyRows } from "./distributed-rows.ts";
export type {
  AuditIssue,
  AuditOutcome,
  BranchHeadRecord,
  BranchRegistryRecord,
  CommitAuditReport,
  CommitDiffReport,
  CommitPayload,
  CommitRecord,
  DisCommitOptions,
  DistributedStoreOptions,
  MergeBranchOptions,
  MergeBranchResult,
  RelationCommitDiff,
} from "./distributed-types.ts";
export {
  computeCommitId,
  validateDisCommitOptions,
  verifyCommitRecordHash,
} from "./distributed-types.ts";
export type {
  EnvelopeVerification,
  ProofEnvelope,
  PublicKeyJwk,
  SigningKeyPair,
} from "./envelope.ts";
export {
  canonicalJson,
  canonicalSortedJson,
  createProofEnvelope,
  generateSigningKeyPair,
  sha256Hex,
  verifyProofEnvelope,
} from "./envelope.ts";
export { sortCanonicalValue } from "./envelope-kernel.ts";
export type {
  ExplainDatabaseView,
  PhysicalOperator,
  QueryBranchPlan,
  QueryExplainPlan,
  QueryPlanStep,
} from "./explain-plan.ts";
export { explainCompiledQuery, explainQuery } from "./explain-plan.ts";
export type {
  DisGcOptions,
  DisGcReport,
  GcRootAcquireOptions,
  GcRootKind,
  GcRootRecord,
} from "./gc-roots.ts";
export { DurableGcRoots, gcDistributedStore } from "./gc-roots.ts";
export type {
  Branch,
  CommitOptions,
  CommitReceipt,
  CommitResult,
  CompactOptions,
  IdempotencyRecord,
  JournalCheckpoint,
  JournalEntry,
  JournaledDatabase,
  JournalStore,
  ReadConsistency,
  ReadReplica,
  ReplicaReadOptions,
  ReplicaReadResult,
  ReplicaSyncResult,
} from "./journal.ts";
export { MemoryJournalStore, openJournal, openReadReplica } from "./journal.ts";
export type {
  DatabaseJsonSchemas,
  JsonSchema,
  LionProgramJsonSchemaOptions,
  ProgramSchemaMode,
  ToJsonSchemaOptions,
} from "./json-schema.ts";
export { databaseToJsonSchema, lionProgramJsonSchema } from "./json-schema.ts";
export { keyColumns } from "./model.ts";
export type { EnsureNormsReport, MigrationNorm } from "./norms.ts";
export { ensureNorms } from "./norms.ts";
export type {
  DurableObjectStorageLike,
  GcOptions,
  ObjectStore,
} from "./object-store.ts";
export {
  DEFAULT_GC_GRACE_MS,
  DEFAULT_GC_ORPHAN_GRACE_MS,
  DurableObjectObjectStore,
  MemoryObjectStore,
  ObjectStoreBlockStore,
  ObjectStoreJournalStore,
  openObjectStoreJournal,
  probeObjectStoreConditionalWrites,
  readJsonObject,
  sliceByteRange,
  writeJsonObject,
} from "./object-store.ts";
export type {
  AnswerabilityReport,
  ColumnUniqueness,
  ConceptCoverage,
  DiscoverForeignKeysOptions,
  EmptyFilterDiagnostic,
  ForeignKeyEdge,
  JoinHop,
  OntologySearchHit,
  RelationUniquenessProfile,
  SearchOntologyOptions,
} from "./ontology.ts";
export {
  checkAnswerable,
  discoverForeignKeys,
  findJoinPath,
  probeEmptyQuery,
  searchOntology,
} from "./ontology.ts";
export type {
  OptimisticDiffEvent,
  OptimisticEntry,
  OptimisticOverlayOptions,
  OptimisticStatusEvent,
  OptimisticTxStatus,
} from "./optimistic.ts";
export {
  OptimisticOverlay,
  openOptimisticOverlay,
} from "./optimistic.ts";
export type {
  BlockCachePolicy,
  BlockCacheStats,
  BlockStore,
  CachedBlockStoreOptions,
  ExtractedProllyFacts,
  ProllyBlockFetcher,
  ProllyDiff,
  ProllyDiffEntry,
  ProllyEntry,
  ProllyInternalNode,
  ProllyLeafNode,
  ProllyMutation,
  ProllyNode,
  ProllyOptions,
  ProllyPointer,
  ProllyRangeOptions,
  ProllyRoot,
  ProllySyncResult,
  ProllyWarmOptions,
  ProllyWarmReport,
  TieredBlockStoreOptions,
} from "./prolly.ts";
export {
  applyProllyMutations,
  buildProllyTree,
  CachedBlockStore,
  countProllyRange,
  diffProllyTrees,
  extractProllyDeltaFacts,
  getProllyEntry,
  hashProllyNode,
  loadDatabaseFromProlly,
  MemoryBlockStore,
  readProllyEntries,
  scanProllyRange,
  snapshotDatabaseToProlly,
  syncProllyTrees,
  TieredBlockStore,
  verifyProllyBlock,
  warmProllyRoots,
  warmProllyTree,
} from "./prolly.ts";
export { proveRules, verifyProof } from "./proof.ts";
export { FORM_OPTION_NAMES, FORM_OPTIONS } from "./query-options.ts";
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
} from "./reconcile.ts";
export {
  checkTrajectory,
  listProposedActs,
  previewActs,
  previewProposedActs,
  reconcileOnce,
  reconcileUntilIdle,
  replayTrajectory,
} from "./reconcile.ts";
export type {
  CrossDbRef,
  DatabaseRegistry,
  DatabaseRegistryEntry,
  FederatedRelationSlice,
  ResolvedCrossDbRef,
} from "./reference.ts";
export {
  formatCrossDbRef,
  parseCrossDbRef,
  queryAcrossDatabases,
  resolveCrossDbRef,
} from "./reference.ts";
export type {
  QueryResourceBudget,
  ResourceUsageSnapshot,
} from "./resource.ts";
export {
  chargeBudgetSlots,
  checkBudgetEffect,
  createResourceBudget,
  ResourceAccount,
} from "./resource.ts";
export { solveSat } from "./sat.ts";
export type {
  SecondaryIndex,
  SecondaryIndexDelta,
  SecondaryIndexHit,
  SecondaryIndexQuery,
} from "./secondary-index.ts";
export {
  createInvertedTextIndex,
  createVectorIndex,
  SecondaryIndexRegistry,
} from "./secondary-index.ts";
export { solveSmt } from "./smt.ts";
export {
  formatLionProgram,
  formatSnapshot,
  loadDatabase,
  saveDatabase,
} from "./snapshot.ts";
export type {
  DisSyncReport,
  DisWalkBundle,
  DisWalkFetcher,
  OrderedBlockEntry,
  SyncCommitEvent,
} from "./sync-walker.ts";
export {
  EpochSyncController,
  syncDistributedReplica,
  walkCommitReachable,
} from "./sync-walker.ts";
export { proveLiveness } from "./temporal.ts";
export type {
  FormName,
  Goal,
  LambdaInfo,
  LionFunction,
  MergeKind,
  RelationInfo,
  RelationMetadata,
  SchemaDescriptor,
  SchemaInfo,
} from "./terms.ts";
export {
  compareValues,
  isPlainObject,
  LogicVariable,
  render,
  sameValue,
  schemaOf,
  valueKey,
} from "./terms.ts";
export {
  createReleaseCertificate,
  verifyReleaseCertificate,
} from "./verify.ts";
