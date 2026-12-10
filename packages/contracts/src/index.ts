/**
 * Public entry point for `@lionlang/contracts`: AsyncAPI, OpenAPI, Avro, and JSON Schema
 * contract ingestion, directional semantic compatibility checking, and Datalog blast-radius diffs.
 */

import {
  type ArchCatalogSnapshot,
  type ArchitectureDiffBlastRadiusReport,
  checkDirectionalSchemaCompat,
  computeArchitectureDiffBlastRadius,
  renderArchitectureDiffMarkdown,
  type SchemaCompatCheckResult,
} from "./arch-diff.ts";
import type { SchemaCompatStrategy } from "./arch-diff-kernel.ts";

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
  type ContractIngestFinding,
  type ContractIngestReport,
  type ContractMessageRecord,
  type ContractServiceRecord,
  collectContractFindings,
  convertAvroToLionSchema,
  convertJsonSchemaToLionSchema,
  ingestContractSpecDocument,
  ingestContractSpecFile,
  ingestContractSpecText,
  parseContractSourceText,
  resolveLocalRefsWithinRoot,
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

/** Checks directional schema compatibility using `@lionlang/core` semantic subtyping. */
export const checkContractSchemaCompat = (
  oldSchema: unknown,
  newSchema: unknown,
  strategy: SchemaCompatStrategy | string = "BACKWARD"
): SchemaCompatCheckResult =>
  checkDirectionalSchemaCompat(oldSchema, newSchema, strategy);

/** Computes a blast-radius report across two contract catalog snapshots. */
export const diffArchitectureCatalogs = (
  baseline: ArchCatalogSnapshot,
  proposed: ArchCatalogSnapshot,
  strategy: SchemaCompatStrategy | string = "BACKWARD"
): ArchitectureDiffBlastRadiusReport =>
  computeArchitectureDiffBlastRadius(baseline, proposed, strategy);

/** Renders a PR Markdown blast-radius report from a contract diff report. */
export const renderArchitectureBlastRadiusMarkdown = (
  report: ArchitectureDiffBlastRadiusReport
): string => renderArchitectureDiffMarkdown(report);
