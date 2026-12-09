// Generated from specs/agent/lib.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Side-effect-free public workspace entrypoint for @lionlang/agent re-exporting headless/quarantined runners, worktree dogfood runner, multi-provider model adapters, reactive runtime, governance/ATIF, board, and workflow compiler.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export { computeAgyUsageDelta, selectAgySessionAction, shouldIncludeAgyJsonSchema } from "./agy-session-kernel.ts";
export { type LionAgentWorktreeTaskOptions, type LionAgentWorktreeTaskResult, runLionAgentWorktreeTask } from "./dogfood-runner.ts";
export { type AgentHook, type AtifTrajectoryExport, type BudgetPool, type BudgetPoolSnapshot, createBudgetPool, type HookContext } from "./governance.ts";
export { assertQuarantinedToolBoundary, clampHeadlessBudgetUsd, clampHeadlessMaxTurns, formatHeadlessAgentJsonOutput, HEADLESS_AGENT_USAGE, type HeadlessAgentCliOptions, type HeadlessAgentResult, type HeadlessAgentRunOptions, type HeadlessOutputFormat, isHeadlessCliInvocation, parseHeadlessAgentArgs, QUARANTINED_BLOCKED_TOOLS, QUARANTINED_FORBIDDEN_TOOL_RE, type QuarantinedAgentRunOptions, runHeadlessAgent, runHeadlessAgentCli, runQuarantinedAgent } from "./headless.ts";
export { AGENT_TOOL_SCHEMAS, type AgentModelProvider, AGY_DEFAULT_MODEL_ID, AGY_LION_TURN_JSON_SCHEMA, AGY_NEON_PRICING_PER_MILLION, type AgyCliModelAdapterOptions, buildAgyPersistentArgs, createAgyModelAdapter, createFireworksModelAdapter, createSubqModelAdapter, DEFAULT_AGENT_SYSTEM_PROMPT, formatAgyStreamInputLine, parseAgyStreamJsonOutput, parseAgyStructuredTurn, resolveAgentModelFromEnv, SUBQ_SAVANT_PRICING_PER_MILLION } from "./models.ts";
export { type AgentHost, type AgentModelPricing, type AgentModelRequest, type AgentModelResponse, type AgentPhaseLatency, applyMultiEditOperations, createAgentHost, createEmptyPhaseLatency, createMemoryWorkspace, createNodeShellAdapter, createNodeWorkspace, formatGrepFilesOutput, grepTextLinesWithContext, type MetaOptimizeCandidate, type MetaOptimizeTask, type ModelAdapter, type MultiEditOperation, type ShellAdapter, sliceReadFileContent, type WorkspaceAdapter } from "./runtime.ts";
export type { CompiledWorkflowGraph } from "./workflow-compiler.ts";
export { canPrefetchReadOnlyBatch, clampToolBatchConcurrency, isReadOnlyParallelAct, isReadOnlyParallelTool, isReadOnlyShellCommand } from "./tool-batch-kernel.ts";
export { classifyGuardrailHealth, computeGuardrailPriorityScore, computeGuardrailUtilityPermille, shouldAutoFlagDemotion, shouldDistillContrastiveBounce } from "./guardrail-utility-kernel.ts";
export { canCommitEpochReshape, computeEpochReshapeNextEpoch, estimateCatalogSchemaTokens, isActiveSchemaEpochSafe, isFiniteTreeDepthWithinBound } from "./polynomial-tool-interface-kernel.ts";
export { approvePolynomialReshape, beginPolynomialTurn, buildPolynomialInterfaceFacts, buildPolynomialStateFactAtom, checkPolynomialEpochSafety, commitEpochGatedReshape, computePolynomialTokenSavings, createInitialPolynomialEpochState, createPolynomialInterfaceFacade, DEFAULT_AGENT_POLYNOMIAL_TREE, DEFAULT_TOKENS_PER_TOOL_SCHEMA, finishPolynomialTurn, getActivePolynomialPositions, getActivePolynomialToolNames, type PolynomialDirectionCheckResult, type PolynomialEpochRuntimeState, type PolynomialInterfaceFacade, type PolynomialInterfaceState, type PolynomialReshapeOutcome, type PolynomialTokenSavings, type PolynomialToolInterfaceTree, type PolynomialToolPosition, type PolynomialTreeValidationResult, stagePolynomialReshape, type ToolDirectionSchema, validatePolynomialInterfaceTree, validateToolOutputAgainstDirection } from "./polynomial-tool-interface.ts";
export { getToolDirectionSchema } from "./context-helpers.ts";
