// Generated from specs/rex/barrel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Declaratively synthesized static ESM barrel for @lionlang/rex.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export { executeRexMcpTool, listenHttpServer, type RexBridgeHandle, type RexBridgeOptions, type RexCliActionOptions, runRexCliAction, startRexBridge } from "./bridge.ts";
export { createRexCanvasController, formatVtModeBadge, normalizeBridgeBaseUrl, REX_XTERM_DARK_THEME, type RexCanvasAttentionEntry, type RexCanvasController, type RexCanvasControllerSnapshot } from "./canvas-controller.ts";
export { LION_REX_CANVAS_TAG, LionRexCanvasElement, registerLionRexCanvasElement, type RexCanvasElementState } from "./canvas-element.ts";
export { REX_CANVAS_STYLES, REX_OFFLINE_DEMO_EDGES, REX_OFFLINE_DEMO_TILES, type RexCanvasEdgeView, type RexCanvasTileView, rexStatusDotClass } from "./canvas-kernel.ts";
export { auditLiveHelpAllMethods, auditLiveSubcommandHelpFlags, isDeclaredRexApiMethod, isDeclaredRexCliSubcommand, isDeclaredRexTerminalFormat, normalizeCliFlagToken, REX_API_METHOD_CONTRACTS, REX_CLI_GLOBAL_FLAGS, REX_CLI_SUBCOMMAND_CONTRACTS, REX_TERMINAL_CAPTURE_FORMATS, type RexApiMethodContract, type RexCliSubcommandContract, type RexLiveMethodSchema, validateRexApiParams, validateRexCliFlags } from "./cli-contract-kernel.ts";
export { createRexClient, defaultRexSocketPath, findRexBinary, openInRexBrowser, removeRexLuaConfig, resolveRexConfigPath, type RexClient, type RexClientOptions, type RexCommandResult, type RexCommandRunner, type RexHelpCatalog, type RexHelpMethod, type RexLiveContractReport, type RexLuaSetupOptions, type RexLuaSetupResult, setupRexLuaConfig, verifyRexLiveContracts, verifyRexSocketOwnership } from "./client.ts";
export { REX_CONDUCTOR_PROGRAM, type RexAttentionItem, type RexBlockFact, type RexCanvasEdgeFact, type RexCanvasTileFact, type RexSessionFact, type RexWindowFact, RexWorkspaceConductor, type RexWorkspaceSnapshot, type RexWriteDecision } from "./conductor.ts";
export { type RexEventRecord, RexEventRing, type RexEventRingOptions, type RexEventSubscription, streamRexEvents, type StreamRexEventsOptions } from "./events.ts";
export { classifyLoopbackHttpAdmission, isAllowedCorsOrigin, isCrossSiteFetchMetadata, isExactLoopbackHostHeader, isSameLoopbackOrigin, LOOPBACK_HTTP_HEADERS_TIMEOUT_MS, LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS, LOOPBACK_HTTP_MAX_BODY_BYTES, LOOPBACK_HTTP_MAX_CONNECTIONS, LOOPBACK_HTTP_REQUEST_TIMEOUT_MS, loopbackAdmissionStatusCode, type LoopbackAdmissionVerdict, parseCookieValue } from "./loopback-http-kernel.ts";
export { hasLionRexBlock, LION_REX_BEGIN_MARKER, LION_REX_END_MARKER, patchRexInitLua, removeLionFromRexInitLua, renderLionRexInitSnippet, renderLionRexLuaPlugin } from "./lua-kernel.ts";
export { buildRexCallbackProgram, isRexMcpToolName, REX_MCP_TOOLS } from "./mcp-kernel.ts";
export { agentPhaseToOsc7501Kind, agentPhaseToOsc7501State, canEmitOsc7501, canEmitOsc7577, clampOsc7501Progress, isOsc7501WithinByteLimits, isOsc7577TimeFresh, isSafeOsc7577Command, isValidOsc7501IdDepth, isValidOsc7501Kind, isValidOsc7501State, osc7501SubagentRecordCap } from "./osc-kernel.ts";
export { computeOsc7577Mac, createOsc7501Reporter, createOsc7577Reporter, formatOsc7501Sequence, formatOsc7577Sequence, hasPotentialSecretArg, isValidOsc7501Id, type Osc7501Kind, type Osc7501Report, type Osc7501Reporter, type Osc7501ReporterOptions, type Osc7501State, type Osc7577Reporter, type Osc7577ReporterOptions, type Osc7577ResumeReport, type OscStreamWriter, type VerifiedOsc7577Report, verifyOsc7577Sequence } from "./osc.ts";
export { canAllocateSubagentPane, chooseRexAttachmentTier, clampCanvasZoom, isControlFrameWithinCeiling, isDataFrameWithinCeiling, isHighChurnRexEvent, isSafeRexWriteTarget, rectsIntersect, REX_CONTROL_MAX_BYTES, REX_DATA_MAX_BYTES, REX_EVENT_RING_MAX_BYTES, REX_EVENT_RING_MAX_COUNT, REX_MAX_SUBAGENT_PANES, REX_MIRROR_PER_PANE_BYTES, REX_MIRROR_TOTAL_BYTES, REX_SUPPORTED_MAX_API_REV, REX_SUPPORTED_MIN_API_REV, screenToWorldCoord, shouldAcceptEventIntoRing, worldToScreenCoord } from "./protocol-kernel.ts";
export { buildSafeRexRunArgs, createRexShellAdapter, filterRexSafeEnv, type RexShellAdapter, type RexShellAdapterOptions, type RexShellExecResult, type RexSubagentPaneHandle } from "./shell-adapter.ts";
export { clampRexShellTimeoutS, computeRexCommandTimeoutMs, computeSupervisionProgress, isRexRuntimeEnvActive, matchesRexEnvAllowlistEntry, REX_DEFAULT_MAX_TIMEOUT_S, REX_MIN_TIMEOUT_S, shouldEnableRexSupervision } from "./supervision-kernel.ts";
export { capVtChunk, chooseVtStreamMode, hasUnsafeOsc52, isVtPayloadWithinCap, REX_VT_BUFFER_MAX_BYTES, shouldForwardVtKeystroke, stripUnsafeOsc52 } from "./vt-kernel.ts";
