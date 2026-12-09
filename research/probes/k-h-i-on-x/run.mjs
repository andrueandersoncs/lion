// Live host audit of Lion's agent harness, reconciler, workflow combinators,
// workflow compiler, permissions, CLI & Rex MCP/canvas, UI session, and core
// boundaries against Categorical Cybernetics (Para(Optic)) and Polynomial Trees
// (PolyTr / OrgTr).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const REPO = resolve(import.meta.dirname, "../../..");

const readText = (relPath) => {
  const full = join(REPO, relPath);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
};

const TOOL_CATALOG_ARRAY_RE =
  /export const DEFAULT_TOOL_CATALOG: readonly ToolCatalogEntry\[\] = (\[[\s\S]*?\]);/;
const TOOL_OUTPUT_SCHEMA_RE =
  /"outputSchema"|"responseSchema"|"directionSchema"/;
const FRONTIER_MINIMAL_RE =
  /const FRONTIER_MINIMAL_TOOL_KEYS = (\[[\s\S]*?\]) as const;/;
const WORKFLOW_KIND_RE = /readonly kind: "([^"]+)"/g;
const WORKFLOW_BACKWARD_RE = /coplay|backward|feedbackChannel|reparametrize/i;
const POLYTR_REFINEMENT_RE =
  /protocolRefinement|polyTr|polynomialTree|verifyProtocolRefinement/i;
const EQUILIBRIUM_AUDIT_RE =
  /selectionRelation|nashProduct|nashEquilibrium|hicksOptimal/i;
const MCP_LIST_CHANGED_RE = /list_changed|listChanged/i;
const CORE_FORBIDDEN_CAT_RE =
  /bicategory|polytr|chu-space|live-optic|llm-optic/i;
const CONTRACT_ACTION_RE = /\["=", "action", "([^"]+)"\]/g;
const CONTRACT_STATE_RE = /\["=", "s", "([^"]+)"\]/g;
const REX_MCP_TOOL_RE = /"name": "(lion_rex_[a-z_]+)"/g;
const CLI_MCP_INLINE_TOOL_RE = /"name":"(lion_[a-z_]+)"/g;
const CLI_MCP_VERSION_RE = /PROTOCOL_VERSION: string = "([^"]+)"/;
const TOOL_SCHEMA_REL_RE = /"tool_schema",\s*\[\s*([^\]]+)\]/;
const FORK_BLOCKLIST_BODY_RE =
  /export const computeBlockedToolsForFork = [\s\S]*?\n\};/;
const BUILD_TOOL_SCHEMAS_BODY_RE =
  /export const buildAgentToolSchemas = [\s\S]*?\n\};/;

const { commit: head, coreVersion } = probeHeader(REPO);

const contextHelpersSrc = readText("packages/agent/src/context-helpers.ts");
const modelsSrc = readText("packages/agent/src/models.ts");
const harnessJsonSrc = readText("packages/agent/src/harness.json");
const contractRefinementSrc = readText(
  "packages/agent/src/contract-refinement.json"
);
const declarativeWorkflowSrc = readText(
  "packages/agent/src/declarative-workflow.ts"
);
const workflowCompilerSrc = readText("packages/agent/src/workflow-compiler.ts");
const metaOptimizeSrc = readText("packages/agent/src/meta-optimize.ts");
const governanceSrc = readText("packages/agent/src/governance.ts");
const boardOntologySrc = readText("packages/agent/src/board-ontology.json");
const permissionsKernelSrc = readText(
  "packages/agent/src/harness-permissions-kernel.ts"
);
const runtimeSrc = readText("packages/agent/src/runtime.ts");
const toolStatusSrc = readText("packages/agent/src/tool-and-status-helpers.ts");
const reconcileSrc = readText("packages/core/src/logic/reconcile.ts");
const rexMcpSrc = readText("packages/rex/src/mcp-kernel.ts");
const cliMcpSrc = readText("packages/cli/src/mcp.ts");
const cliMcpProtoSrc = readText("packages/cli/src/mcp-protocol.ts");
const rexCanvasSrc = readText("packages/rex/src/canvas-element.ts");
const uiSessionSrc = readText("packages/ui/src/session.ts");

// 1. Tool catalog, real serialized size & polynomial interface shape audit
const catalogMatch = contextHelpersSrc.match(TOOL_CATALOG_ARRAY_RE);
const catalogEntries = catalogMatch ? JSON.parse(catalogMatch[1]) : [];
const toolCatalogCount = catalogEntries.length;
const catalogCharLens = catalogEntries.map((e) => JSON.stringify(e).length);
const toolCatalogTotalChars = catalogCharLens.reduce((a, b) => a + b, 0);
const toolCatalogAvgChars =
  toolCatalogCount > 0
    ? Math.round(toolCatalogTotalChars / toolCatalogCount)
    : 0;
const toolCatalogEstTokensPerTool = Math.round(toolCatalogAvgChars / 4);
const toolCatalogHasOutputSchema =
  TOOL_OUTPUT_SCHEMA_RE.test(contextHelpersSrc);
const toolSchemaSeededAtBootstrap = toolStatusSrc.includes(
  'facts.push(["tool_schema"'
);
const frontierMatch = modelsSrc.match(FRONTIER_MINIMAL_RE);
const frontierMinimalCount = frontierMatch
  ? JSON.parse(frontierMatch[1]).length
  : 0;
const toolSchemaRelMatch = harnessJsonSrc.match(TOOL_SCHEMA_REL_RE);
const toolSchemaRelationArity = toolSchemaRelMatch
  ? (toolSchemaRelMatch[1].match(/"[^"]+"/g) ?? []).length
  : 0;
const hasStateIndexedToolInterfaceTree = POLYTR_REFINEMENT_RE.test(
  `${harnessJsonSrc}\n${runtimeSrc}\n${toolStatusSrc}`
);

// 2. Contract refinement phase & action audit
const contractActions = [
  ...new Set(
    [...contractRefinementSrc.matchAll(CONTRACT_ACTION_RE)].map((m) => m[1])
  ),
];
const contractStates = [
  ...new Set(
    [...contractRefinementSrc.matchAll(CONTRACT_STATE_RE)].map((m) => m[1])
  ),
];

// 3. Declarative workflow, compiled workflow & Para(Optic) audit
const workflowKinds = [
  ...new Set(
    [...declarativeWorkflowSrc.matchAll(WORKFLOW_KIND_RE)].map((m) => m[1])
  ),
];
const hasForwardReturnSchema = declarativeWorkflowSrc.includes(
  "checkWorkflowReturnSchema"
);
const workflowCompilerHasOutputSchema =
  workflowCompilerSrc.includes("readonly outputSchema?: unknown") &&
  workflowCompilerSrc.includes("node.outputSchema");
const workflowCompilerHasCoplayOrReparam =
  WORKFLOW_BACKWARD_RE.test(workflowCompilerSrc);
const hasBidirectionalCoplayChannel = WORKFLOW_BACKWARD_RE.test(
  `${declarativeWorkflowSrc}\n${workflowCompilerSrc}\n${metaOptimizeSrc}`
);
const hasParaReparametrizationPort = WORKFLOW_BACKWARD_RE.test(
  `${governanceSrc}\n${metaOptimizeSrc}`
);

// 4. Protocol refinement, fork allowlist security blind spot & equilibrium audit
const hasFlatForkBlocklist = metaOptimizeSrc.includes(
  "computeBlockedToolsForFork"
);
const forkBlocklistBody =
  metaOptimizeSrc.match(FORK_BLOCKLIST_BODY_RE)?.[0] ?? "";
const forkBlocklistIteratesStaticCatalogOnly =
  forkBlocklistBody.includes("for (const entry of DEFAULT_TOOL_CATALOG)") &&
  !forkBlocklistBody.includes("tool_schema");
const harnessHasPositiveToolAllowlist = harnessJsonSrc.includes(
  '"policy_allowed_tool"'
);
const forkBlocklistLeaksNonCatalogTools =
  forkBlocklistIteratesStaticCatalogOnly && !harnessHasPositiveToolAllowlist;
const buildToolSchemasBody =
  modelsSrc.match(BUILD_TOOL_SCHEMAS_BODY_RE)?.[0] ?? "";
const buildAgentToolSchemasFiltersAllowedTools =
  buildToolSchemasBody.includes("allowedTools") ||
  buildToolSchemasBody.includes("blockedTools") ||
  buildToolSchemasBody.includes("policy_blocked_tool");
const hasPolytrProtocolRefinementVerifier = POLYTR_REFINEMENT_RE.test(
  `${metaOptimizeSrc}\n${declarativeWorkflowSrc}\n${runtimeSrc}`
);
const hasSelectionRelationEquilibriumAuditor = EQUILIBRIUM_AUDIT_RE.test(
  `${boardOntologySrc}\n${metaOptimizeSrc}\n${governanceSrc}`
);

// 5. CLI & Rex MCP / UI & Core boundary audit
const rexMcpTools = [...rexMcpSrc.matchAll(REX_MCP_TOOL_RE)].map((m) => m[1]);
const cliMcpInlineTools = [
  ...cliMcpProtoSrc.matchAll(CLI_MCP_INLINE_TOOL_RE),
].map((m) => m[1]);
const cliMcpTotalToolsCount =
  cliMcpInlineTools.length +
  (cliMcpProtoSrc.includes("FACTS_SINCE_WRITTEN_TOOL") ? 1 : 0) +
  (cliMcpProtoSrc.includes("REX_MCP_TOOLS") ? rexMcpTools.length : 0);
const cliMcpProtocolVersion =
  cliMcpProtoSrc.match(CLI_MCP_VERSION_RE)?.[1] ?? "unknown";
const cliMcpHasOutputSchemas = TOOL_OUTPUT_SCHEMA_RE.test(cliMcpProtoSrc);
const cliMcpDeclaresListChanged = MCP_LIST_CHANGED_RE.test(
  `${cliMcpSrc}\n${cliMcpProtoSrc}`
);
const hasMcpListChangedEpochHandler = MCP_LIST_CHANGED_RE.test(
  `${rexMcpSrc}\n${cliMcpSrc}\n${runtimeSrc}\n${harnessJsonSrc}`
);
const hasRexCanvasElement = rexCanvasSrc.includes("lion-rex-canvas");
const hasUiSession = uiSessionSrc.includes("export const createUiSession");

const hasEffectReconcilerAndPreviewActs =
  reconcileSrc.includes("export const listProposedActs") &&
  reconcileSrc.includes("export const previewActs");
const hasHarnessContractRefinement =
  contractRefinementSrc.includes('"proof/refines"') &&
  contractRefinementSrc.includes('"proof/valid?"');
const hasVerifiedPermissionPrecedence = permissionsKernelSrc.includes(
  "export const resolvePermissionDecisionRank"
);

const coreFiles = readdirSync(join(REPO, "packages/core/src"), {
  recursive: true,
})
  .map((f) => String(f))
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const coreForbiddenCatFiles = coreFiles.filter((f) =>
  CORE_FORBIDDEN_CAT_RE.test(f)
);

const lines = [
  `# Lion Categorical Cybernetics & Polynomial Functors host audit (commit ${head}, @lionlang/core ${coreVersion})`,
  "",
  "1. AGENT TOOL INTERFACE & POLYNOMIAL TREE AUDIT",
  `default_tool_catalog_count=${toolCatalogCount}`,
  `default_tool_catalog_total_chars=${toolCatalogTotalChars}`,
  `default_tool_catalog_avg_chars=${toolCatalogAvgChars}`,
  `default_tool_catalog_est_tokens_per_tool=${toolCatalogEstTokensPerTool}`,
  `frontier_minimal_static_tier_tools_count=${frontierMinimalCount}`,
  `tool_schema_relation_arity=${toolSchemaRelationArity}`,
  `tool_catalog_has_output_direction_schemas=${toolCatalogHasOutputSchema}`,
  `tool_schema_seeded_statically_at_bootstrap=${toolSchemaSeededAtBootstrap}`,
  `has_state_indexed_tool_interface_tree=${hasStateIndexedToolInterfaceTree}`,
  `contract_refinement_source_states_count=${contractStates.length}`,
  `contract_refinement_source_actions_count=${contractActions.length}`,
  "",
  "2. WORKFLOW COMPOSITION & PARA(OPTIC) AUDIT",
  `declarative_workflow_combinators_count=${workflowKinds.length}`,
  `workflow_has_forward_return_schema=${hasForwardReturnSchema}`,
  `workflow_compiler_has_node_output_schema=${workflowCompilerHasOutputSchema}`,
  `workflow_compiler_has_coplay_or_reparam=${workflowCompilerHasCoplayOrReparam}`,
  `workflow_has_bidirectional_coplay_channel=${hasBidirectionalCoplayChannel}`,
  `harness_has_para_reparametrization_port=${hasParaReparametrizationPort}`,
  "",
  "3. PROTOCOL REFINEMENT, SECURITY BLIND SPOT & EQUILIBRIUM AUDIT",
  `subagent_has_flat_fork_blocklist=${hasFlatForkBlocklist}`,
  `harness_has_positive_tool_allowlist=${harnessHasPositiveToolAllowlist}`,
  `fork_blocklist_leaks_non_catalog_tools=${forkBlocklistLeaksNonCatalogTools}`,
  `build_agent_tool_schemas_filters_allowed_tools=${buildAgentToolSchemasFiltersAllowedTools}`,
  `has_polytr_protocol_refinement_verifier=${hasPolytrProtocolRefinementVerifier}`,
  `has_selection_relation_equilibrium_auditor=${hasSelectionRelationEquilibriumAuditor}`,
  "",
  "4. CLI / REX MCP / UI & CORE BOUNDARY AUDIT",
  `cli_mcp_tools_count=${cliMcpTotalToolsCount}`,
  `cli_mcp_protocol_version=${cliMcpProtocolVersion}`,
  `cli_mcp_has_output_schemas=${cliMcpHasOutputSchemas}`,
  `cli_mcp_declares_list_changed=${cliMcpDeclaresListChanged}`,
  `rex_mcp_tools_count=${rexMcpTools.length}`,
  `has_mcp_list_changed_epoch_handler=${hasMcpListChangedEpochHandler}`,
  `has_rex_canvas_element=${hasRexCanvasElement}`,
  `has_ui_session=${hasUiSession}`,
  `has_effect_reconciler_and_preview_acts=${hasEffectReconcilerAndPreviewActs}`,
  `has_harness_contract_refinement=${hasHarnessContractRefinement}`,
  `has_verified_permission_precedence=${hasVerifiedPermissionPrecedence}`,
  `core_non_test_ts_files=${coreFiles.length}`,
  `core_bicategory_or_live_optic_files=${coreForbiddenCatFiles.length}`,
];

emitOrSnapshot(
  REPO,
  "research/sources/lion-host-khio-20261209.txt",
  `${lines.join("\n")}\n`
);
