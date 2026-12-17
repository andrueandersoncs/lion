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
  ingestFromDirectory,
  ingestInMemory,
} from "./ingest.ts";
export {
  DATA_NOT_INSTRUCTIONS_NOTE,
  extractErrorInfo,
  handleMcpRequest,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type LionMcpOptions,
  LionRuntimeSession,
  type McpToolDefinition,
  serveMcpStdio,
} from "./mcp.ts";
