/**
 * Public `@lionlang/cli/runtime` subpath barrel re-exporting MCP stdio/HTTP runtime servers,
 * declarative ingestion, projections, and loopback HTTP utilities.
 */

export {
  applyLoopbackHttpTimeouts,
  classifyLoopbackHttpAdmission,
  createSseHub,
  DEFAULT_MAX_BODY_BYTES,
  isAllowedCorsOrigin,
  isCrossSiteFetchMetadata,
  isExactLoopbackHostHeader,
  isLoopbackHost,
  isSameLoopbackOrigin,
  LOOPBACK_HTTP_HEADERS_TIMEOUT_MS,
  LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS,
  LOOPBACK_HTTP_MAX_BODY_BYTES,
  LOOPBACK_HTTP_MAX_CONNECTIONS,
  LOOPBACK_HTTP_REQUEST_TIMEOUT_MS,
  listenHttpServer,
  loopbackAdmissionStatusCode,
  parseCookieValue,
  readBody,
  readBodyBounded,
  type SseHub,
  timingSafeTokenEqual,
  toErrorBody,
} from "./http-utils.ts";
export {
  type ContractEdgeRecord,
  type ContractIngestFinding,
  type ContractIngestReport,
  type ContractMessageRecord,
  type ContractServiceRecord,
  type CsvDialectOptions,
  type IngestionManifest,
  type IngestionReject,
  type IngestionReport,
  type IngestionSourceSpec,
  ingestContractSpec,
  ingestContractSpecFromFile,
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
export {
  createProjectionManager,
  type ProjectionManager,
} from "./projections.ts";
export {
  createSessionProjectionSource,
  dispatchProjectionHttpRequest,
} from "./projections-http.ts";
export {
  type MaterializedEntityDocument,
  type MaterializedEntityFact,
  materializedEntityPath,
  type ProjectionBackfillState,
  type ProjectionConfig,
  type ProjectionDeadLetter,
  type ProjectionDelivery,
  type ProjectionDurableState,
  type ProjectionManagerOptions,
  type ProjectionPendingBatch,
  type ProjectionSelector,
  type ProjectionSinkConfig,
  type ProjectionSource,
  type ProjectionStatusSnapshot,
  type ProjectionTickResult,
  type ProjectionWalCursor,
  type ProjectionWatermarkMode,
} from "./projections-selectors.ts";
export {
  type LionServerOptions,
  type RunningLionServer,
  startLionServer,
} from "./server.ts";
