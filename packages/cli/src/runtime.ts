/**
 * Public `@lionlang/cli/runtime` subpath barrel re-exporting MCP stdio/runtime helpers
 * and declarative JSON/JSONL/CSV/TSV ingestion.
 */

export {
  type CsvDialectOptions,
  type IngestionManifest,
  type IngestionReject,
  type IngestionReport,
  type IngestionSourceSpec,
  ingestCsvText,
  ingestInMemory,
} from "./ingest.ts";
export {
  extractErrorInfo,
  handleMcpRequest,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type LionMcpOptions,
  LionRuntimeSession,
  serveMcpStdio,
} from "./mcp.ts";
