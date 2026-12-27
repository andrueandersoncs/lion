/**
 * Public entry point for `@lionlang/contracts`: AsyncAPI 3.0, OpenAPI 3.1,
 * Avro 1.12, and JSON Schema contract ingestion, directional semantic
 * compatibility checking, and Datalog blast-radius diffs.
 */

export {
  type ArchCatalogMessage,
  type ArchCatalogSnapshot,
  type ArchDiffChangeRecord,
  type ArchitectureDiffBlastRadiusReport,
  checkDirectionalSchemaCompat,
  computeArchitectureDiffBlastRadius,
  contractReportToCatalogSnapshot,
  renderArchitectureDiffMarkdown,
  type SchemaCompatCheckResult,
} from "./arch-diff.ts";
export {
  type ArchImpactKind,
  classifyArchImpactKind,
  classifySchemaCompatDirection,
  isBreakingArchImpact,
  normalizeCompatStrategy,
  type SchemaCompatStrategy,
  type SchemaCompatVerdict,
} from "./arch-diff-kernel.ts";
export {
  type ContractEdgeRecord,
  type ContractIngestReport,
  type ContractMessageRecord,
  type ContractServiceRecord,
  ingestContractSpecDocument,
  ingestContractSpecFile,
  ingestContractSpecText,
} from "./contract-ingest.ts";
export {
  type ContractEdgePresence,
  type ContractSpecKind,
  classifyContractEdgePresence,
  classifyRefDiagnostic,
  detectContractSpecKind,
  isPathContainedInRoot,
  isSafeLocalRefPath,
  type RefDiagnosticKind,
  shouldEmitRefFinding,
} from "./contract-ingest-kernel.ts";
export {
  type ContractDiffResult,
  type ContractImpactTrace,
  type DiffContractsOptions,
  diffContracts,
} from "./contracts-diff.ts";
export {
  type ContractIngestFinding,
  collectContractFindings,
  resolveLocalRefsWithinRoot,
} from "./ref-resolver.ts";
export {
  convertAvroToLionSchema,
  convertJsonSchemaToLionSchema,
} from "./schema-convert.ts";
export * from "./static-analysis.ts";
export { parseContractSourceText } from "./yaml-parser.ts";
