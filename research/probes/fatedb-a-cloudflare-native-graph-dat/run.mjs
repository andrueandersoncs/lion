// Live host audit of Lion's edge storage, HTTP/Fetch server, read consistency,
// reactive projections/watch, access grants & delegation, header schema metadata,
// core spec boundaries, and protocol trace-conformance / bug-model surfaces
// against FateDB's architecture.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const REPO = resolve(import.meta.dirname, "../../..");

const CORE_CF_RUNTIME_IMPORT_RE =
  /from\s+["'](?:cloudflare:|@cloudflare\/)|caches\.default|wrangler/i;
const CORE_NODE_HTTP_IMPORT_RE = /from\s+["']node:http["']/;
const PROJECTION_RUNNER_RE =
  /ProjectionRunner|ProjectionSink|dead_letters|deadLetters|replayFromStart|\/v1\/projections/i;
const WEB_FETCH_HANDLER_RE =
  /export\s+(?:const|function)\s+(?:createFetchHandler|handleFetchRequest|fetchHandler)\b/;
const EVAL_BATCH_RE = /\/v1\/eval-batch|queryMany|evalMany/;
const READ_TOKEN_RE = /mergeReadTokens|ReadToken|x-lion-read-token/i;
const EXPLICIT_DENY_RE =
  /deniedTenants|denyTenants|explicitDeny|denyPrecedence/i;
const OAUTH_JWKS_RE =
  /oauth-authorization-server|jwks|cloudflareaccess|verifyJwt|oauth2/i;
const HEADER_TAGS_OF_RE =
  /tagsOf|headerTagCounts|assertedCounts|retractedCounts/i;
const UTF16_BOUNDS_RE = /hiBound|loBound|0xffff|truncatedBound/i;
const CONSOLE_ROUTE_RE = /["']\/console["']|["']\/console\/|serveConsoleHtml/;
const METRICS_ROUTE_RE = /["']\/v1\/metrics["']|latencyP99|p99Ms|p50Ms/;
const BUG_MODEL_POLICY_RE =
  /bug.model|spock-has-bug-model|require.*counterexample/i;
const MCP_TOOL_NAME_RE = /"name":"(lion_[a-z0-9_]+|facts_since_written)"/g;
const RUNTIME_CONFORMANCE_PROP_RE = /it\.effect\.prop\(/g;
const CLIENT_EVAL_METHOD_RE = /eval\([^)]*\):[\s\S]{0,260}\/v1\/eval/;

const readText = (relPath) => {
  const full = join(REPO, relPath);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
};

const countLines = (relPath) => {
  const text = readText(relPath);
  return text === "" ? 0 : text.split("\n").length;
};

const { commit: head, coreVersion } = probeHeader(REPO);

const corePkgJson = readText("packages/core/package.json");
const objectStoreSrc = readText("packages/core/src/logic/object-store.ts");
const s3StoreSrc = readText("packages/cli/src/s3-object-store.ts");
const journalSrc = readText("packages/core/src/logic/journal.ts");
const spineSrc = readText("packages/core/src/logic/spine.ts");
const prollySrc = readText("packages/core/src/logic/prolly.ts");
const datomicSrc = readText("packages/core/src/logic/datomic.ts");
const watchSrc = readText("packages/core/src/logic/watch.ts");
const runtimeConformanceSrc = readText(
  "packages/core/src/logic/tests/runtime-conformance.test.ts"
);
const protocolVerificationSrc = readText(
  "packages/core/src/logic/tests/protocol-verification.test.ts"
);
const serverSrc = readText("packages/cli/src/server.ts");
const clientSrc = readText("packages/cli/src/client.ts");
const admissionSrc = readText("packages/cli/src/admission.ts");
const tenantsSrc = readText("packages/cli/src/tenants.ts");
const mcpProtocolSrc = readText("packages/cli/src/mcp-protocol.ts");

const coreFiles = readdirSync(join(REPO, "packages/core/src"), {
  recursive: true,
})
  .map((f) => String(f))
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

const coreCfRuntimeFiles = coreFiles.filter((f) =>
  CORE_CF_RUNTIME_IMPORT_RE.test(readText(join("packages/core/src", f)))
);
const coreNodeHttpFiles = coreFiles.filter((f) =>
  CORE_NODE_HTTP_IMPORT_RE.test(readText(join("packages/core/src", f)))
);
const corePkgHasCfDeps = /cloudflare:workers|@cloudflare\/|wrangler/i.test(
  corePkgJson
);

const cliSrcFiles = readdirSync(join(REPO, "packages/cli/src"), {
  recursive: true,
})
  .map((f) => String(f))
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

const cliJoined = cliSrcFiles
  .map((f) => readText(join("packages/cli/src", f)))
  .join("\n");

const cliTestFiles = readdirSync(join(REPO, "packages/cli/src"), {
  recursive: true,
})
  .map((f) => String(f))
  .filter((f) => f.endsWith(".test.ts"));

const cliTraceConformanceFiles = cliTestFiles.filter((f) =>
  readText(join("packages/cli/src", f)).includes("proof/trace")
);

const policyFiles = readdirSync(join(REPO, "policy/invariants"))
  .filter((f) => f.endsWith(".json"))
  .sort();

const policyJoined = policyFiles
  .map((f) => readText(join("policy/invariants", f)))
  .join("\n");

const specsFiles = readdirSync(join(REPO, "specs"), { recursive: true })
  .map((f) => String(f))
  .filter((f) => f.endsWith(".lion.json"));

const mcpToolMatches = [...mcpProtocolSrc.matchAll(MCP_TOOL_NAME_RE)].map(
  (m) => m[1]
);
const mcpSpreadsRexTools = mcpProtocolSrc.includes("REX_MCP_TOOLS");
const mcpIncludesFactsSinceWritten = mcpProtocolSrc.includes(
  "FACTS_SINCE_WRITTEN_TOOL"
);

const hasDurableObjectStoreInterface =
  objectStoreSrc.includes("export class DurableObjectObjectStore") &&
  objectStoreSrc.includes("export interface DurableObjectStorageLike");
const hasS3R2SigV4Store =
  s3StoreSrc.includes("AWS4-HMAC-SHA256") && s3StoreSrc.includes("R2");
const hasReadReplicaConsistency =
  journalSrc.includes("readWithConsistency") &&
  journalSrc.includes("maxStalenessMs") &&
  journalSrc.includes("minRevision");
const replicaChecksMinRevisionWithStaleness =
  journalSrc.includes("this.stalenessMs > options.maxStalenessMs") &&
  journalSrc.includes("this._revision < options.minRevision");
const replicaAllowFallbackCanRegressMinRevision = journalSrc.includes(
  '"min_revision_not_reached"'
);
const hasLsmSpineBloomAndNumericZones =
  spineSrc.includes("SpineRunMeta") &&
  spineSrc.includes("bloomMayContain") &&
  spineSrc.includes("zoneMaps");
const hasTenantHostHibernation =
  tenantsSrc.includes("class TenantHost") &&
  tenantsSrc.includes("compactOnHibernate");

const hasSseWatch =
  watchSrc.includes("export const watchQuery") &&
  serverSrc.includes('case "/v1/watch"');
const hasDurableWatermarkProjectionsAndDlq =
  PROJECTION_RUNNER_RE.test(cliJoined);

const serverUsesNodeHttp = serverSrc.includes('import http from "node:http"');
const serverIsSpecExtracted = serverSrc.startsWith(
  "// Generated from specs/cli/server.lion.json"
);
const serverExportsWebFetchHandler = WEB_FETCH_HANDLER_RE.test(serverSrc);
const serverHasBatchedEvalMany = EVAL_BATCH_RE.test(
  `${serverSrc}\n${clientSrc}`
);
const clientEvalSnippet = CLIENT_EVAL_METHOD_RE.exec(clientSrc)?.[0] ?? "";
const clientEvalForwardsConsistencyOptions =
  clientEvalSnippet.includes("minRevision") ||
  clientEvalSnippet.includes("maxStalenessMs") ||
  clientEvalSnippet.includes("consistency");
const clientHasCausalReadTokens = READ_TOKEN_RE.test(
  `${serverSrc}\n${clientSrc}`
);

const admissionHasAllowlistAndDelegation =
  admissionSrc.includes("export class ApiKeyRegistry") &&
  admissionSrc.includes("validateDelegation");
const admissionHasExplicitDenyOverWildcard =
  EXPLICIT_DENY_RE.test(admissionSrc);
const serverMcpRequiresUnconditionalWriteScope =
  serverSrc.includes('case "/v1/mcp"') &&
  !serverSrc.includes('(sub === "/v1/mcp")') &&
  serverSrc.includes('return "write";');
const serverHasLoopbackCsrfAdmission = serverSrc.includes(
  "classifyLoopbackHttpAdmission"
);
const serverHasOauth21OrJwks = OAUTH_JWKS_RE.test(
  `${serverSrc}\n${admissionSrc}`
);

const spineIsSpecExtracted = spineSrc.startsWith(
  "// Generated from specs/spine.lion.json"
);
const spineHasHeaderTagCounts = HEADER_TAGS_OF_RE.test(
  `${spineSrc}\n${prollySrc}\n${datomicSrc}`
);
const spineHasUtf16StringBounds = UTF16_BOUNDS_RE.test(
  `${spineSrc}\n${prollySrc}`
);
const specsSpineLines = countLines("specs/spine.lion.json");
const specsSpineKernelLines = countLines("specs/spine-kernel.lion.json");
const specsProllyLines = countLines("specs/prolly.lion.json");
const specsCliServerLines = countLines("specs/cli/server.lion.json");

const serverHasEmbeddedConsoleRoute = CONSOLE_ROUTE_RE.test(serverSrc);
const serverHasLatencyObservabilityRoute = METRICS_ROUTE_RE.test(serverSrc);

const coreRuntimeConformanceProps = [
  ...runtimeConformanceSrc.matchAll(RUNTIME_CONFORMANCE_PROP_RE),
].length;
const coreHasRuntimeTraceConformance =
  runtimeConformanceSrc.includes('"proof/trace"') &&
  coreRuntimeConformanceProps > 0;
const coreHasProtocolBmcVerification =
  protocolVerificationSrc.includes('"proof/invariant"') &&
  protocolVerificationSrc.includes('"proof/bmc"');
const policyHasSpecProofTrust = policyFiles.includes("spec-proof-trust.json");
const policyEnforcesBugModelPerSpec = BUG_MODEL_POLICY_RE.test(policyJoined);

const lines = [
  `# Lion FateDB host audit (commit ${head}, @lionlang/core ${coreVersion})`,
  "",
  "1. BASELINE CORE PURITY & EDGE STORAGE PRIMITIVES",
  `core_non_test_ts_files=${coreFiles.length}`,
  `core_cloudflare_runtime_io_files=${coreCfRuntimeFiles.length}`,
  `core_node_http_import_files=${coreNodeHttpFiles.length}`,
  `core_package_json_has_cf_deps=${corePkgHasCfDeps}`,
  `core_has_durable_object_store_interface=${hasDurableObjectStoreInterface}`,
  `cli_has_s3_r2_sigv4_store=${hasS3R2SigV4Store}`,
  `core_has_read_replica_consistency=${hasReadReplicaConsistency}`,
  `core_read_replica_checks_min_revision_with_staleness=${replicaChecksMinRevisionWithStaleness}`,
  `core_read_replica_allow_fallback_can_regress_min_revision=${replicaAllowFallbackCanRegressMinRevision}`,
  `core_has_lsm_spine_bloom_and_numeric_zones=${hasLsmSpineBloomAndNumericZones}`,
  `cli_has_tenant_host_lru_and_hibernation=${hasTenantHostHibernation}`,
  "",
  "2. REACTIVE PROJECTIONS, EDGE FETCH ADAPTER & READ TOKENS",
  `server_has_sse_watch=${hasSseWatch}`,
  `cli_has_durable_watermark_projections_and_dlq=${hasDurableWatermarkProjectionsAndDlq}`,
  `server_uses_node_http=${serverUsesNodeHttp}`,
  `server_is_spec_extracted=${serverIsSpecExtracted}`,
  `specs_cli_server_lines=${specsCliServerLines}`,
  `server_exports_web_fetch_handler=${serverExportsWebFetchHandler}`,
  `server_has_batched_eval_many=${serverHasBatchedEvalMany}`,
  `cli_client_eval_forwards_consistency_options=${clientEvalForwardsConsistencyOptions}`,
  `client_has_causal_read_token_propagation=${clientHasCausalReadTokens}`,
  "",
  "3. GRANTS, MCP AUTH, HEADER SCHEMA & OBSERVABILITY",
  `admission_has_api_key_allowlist_and_delegation=${admissionHasAllowlistAndDelegation}`,
  `admission_has_explicit_deny_over_wildcard=${admissionHasExplicitDenyOverWildcard}`,
  `server_mcp_requires_unconditional_write_scope=${serverMcpRequiresUnconditionalWriteScope}`,
  `server_has_loopback_csrf_admission=${serverHasLoopbackCsrfAdmission}`,
  `server_has_oauth21_metadata_or_jwks_auth=${serverHasOauth21OrJwks}`,
  `spine_is_spec_extracted=${spineIsSpecExtracted}`,
  `spine_has_header_only_tag_counts=${spineHasHeaderTagCounts}`,
  `spine_has_utf16_truncated_string_bounds=${spineHasUtf16StringBounds}`,
  `specs_spine_lines=${specsSpineLines}`,
  `specs_spine_kernel_lines=${specsSpineKernelLines}`,
  `specs_prolly_lines=${specsProllyLines}`,
  `specs_spine_and_prolly_total_lines=${specsSpineLines + specsProllyLines}`,
  `server_has_embedded_console_ui_route=${serverHasEmbeddedConsoleRoute}`,
  `server_has_latency_percentile_observability_route=${serverHasLatencyObservabilityRoute}`,
  `cli_mcp_protocol_tool_count=${mcpToolMatches.length}`,
  `cli_mcp_includes_facts_since_written=${mcpIncludesFactsSinceWritten}`,
  `cli_mcp_spreads_rex_tools=${mcpSpreadsRexTools}`,
  "",
  "4. FORMAL VERIFICATION, TRACE CONFORMANCE & POLICY SURFACE",
  `specs_lion_json_files=${specsFiles.length}`,
  `policy_invariant_files=${policyFiles.length}`,
  `policy_has_spec_proof_trust_invariant=${policyHasSpecProofTrust}`,
  `policy_enforces_mandatory_bug_model_per_spec=${policyEnforcesBugModelPerSpec}`,
  `core_has_runtime_trace_conformance_tests=${coreHasRuntimeTraceConformance}`,
  `core_runtime_conformance_prop_tests=${coreRuntimeConformanceProps}`,
  `core_has_protocol_bmc_verification_tests=${coreHasProtocolBmcVerification}`,
  `cli_trace_conformance_test_files=${cliTraceConformanceFiles.length}`,
];

emitOrSnapshot(
  REPO,
  "research/sources/lion-host-facn-20261208-audit.txt",
  `${lines.join("\n")}\n`
);
