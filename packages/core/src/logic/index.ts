/**
 * Logic database, Datalog queries, Datomic views, CALM monotonicity, ontology, Prolly trees, WAL, proofs, and effect reconciliation.
 */

export { LATTICE_AGGREGATES } from "./aggregates.ts";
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
} from "./calm.ts";
export {
  analyzeCalm,
  computeZSetDelta,
  extractMonotonicDelta,
  proveCalm,
  verifyCalmCertificate,
} from "./calm.ts";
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
  txDataOf,
  txRangeOf,
  viewDatabaseAsOf,
  viewDatabaseSince,
} from "./datomic.ts";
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
  ObjectStoreJournalStore,
  openObjectStoreJournal,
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
} from "./prolly.ts";
export {
  buildProllyTree,
  diffProllyTrees,
  extractProllyDeltaFacts,
  MemoryBlockStore,
  readProllyEntries,
  syncProllyTrees,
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
export { solveSat } from "./sat.ts";
export { solveSmt } from "./smt.ts";
export {
  formatLionProgram,
  formatSnapshot,
  loadDatabase,
  saveDatabase,
} from "./snapshot.ts";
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
