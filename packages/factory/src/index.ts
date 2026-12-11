/**
 * Curated public API for @lionlang/factory:
 * - Verified Lion kernels for OFS v0.1, intent cataloging, and runtime safety guards
 * - Open Factory Spec YAML/frontmatter parser, Datalog loader, non-vacuous prover, and semantic PR differ
 * - Durable JournaledDatabase + Effect Reconciler + live proof/trace conformance runtime
 * - Pluggable local/mock worker harnesses and agent-session Intent Fact Database
 */

export {
  type AgyStreamEventSummary,
  formatAgyStreamEvent,
} from "./factory-exec.ts";
export {
  type CreateFactoryTaskInput,
  createFactoryOrchestrator,
  type FactoryEventListener,
  type FactoryOrchestrator,
  type LiveFactoryTask,
  type LiveGateState,
  type LiveStageRun,
} from "./factory-orchestrator.ts";
export {
  assembleStagePrompt,
  type StagePromptContext,
} from "./factory-prompts.ts";
export {
  buildSanitizedGitEnv,
  createLocalCliHarness,
  createMockHarness,
  type StageRunRequest,
  type StageRunResult,
  type WorkerHarness,
} from "./harness.ts";
export {
  type AgentSessionMeta,
  type ExtractedIntentCandidate,
  extractIntentsFromDecisionMarkdown,
  extractIntentsFromJsonl,
  type IntentDatabaseHandle,
  type IntentProofObligation,
  type IntentVerificationReport,
  openIntentDatabase,
  scanLocalAgentTranscripts,
} from "./intent-db.ts";
export {
  classifyIntentPolarity,
  classifyIntentScope,
  type IntentPolarity,
  type IntentScope,
  type IntentSourceKind,
  intentConfidenceBps,
  isSecretBearingText,
  shouldSupersedeIntent,
} from "./intent-kernel.ts";
export {
  collectFactoryFacts,
  type LoadedFactoryTree,
  loadFactoryDatabase,
} from "./ofs-loader.ts";
export {
  classifyResourceKind,
  isCredentialHeader,
  isValidCommitSha,
  isValidRunnerPlatform,
  isValidSamplingRate,
  isValidScorerThresholds,
  isValidStageName,
  isValidWebhookAuth,
  type OfsResourceKind,
  resolveClearableOverride,
} from "./ofs-spec-kernel.ts";
export {
  diffFactoryTrees,
  explainFactoryFact,
  type OfsSemanticDiffReport,
  type OfsVerificationReport,
  type OfsViolation,
  type ProofObligationReport,
  queryFactory,
  verifyFactoryEnvelope,
  verifyFactoryTree,
} from "./ofs-verifier.ts";
export {
  type FactoryRuntime,
  type FactoryStagePolicy,
  type FactoryTraceEntry,
  loadStagePoliciesFromFactory,
  openFactoryRuntime,
  type TraceConformanceReport,
} from "./runtime.ts";
export {
  canDispatchStage,
  canMergeOrDismiss,
  computeIdempotencyKey,
  executionModeForStage,
  isAgySuccessStatus,
  type ReviewVerdict,
  resolveNextStage,
  type StageExecutionMode,
  selectWorkerHarness,
  type WorkerHarnessKind,
} from "./runtime-kernel.ts";
export {
  type RenderStudioOptions,
  renderFactoryStudioHtml,
  renderLiveShellPageHtml,
  resolveLionUiAssetPath,
} from "./studio-html.ts";
export {
  type FactoryStudioServerHandle,
  startFactoryStudioServer,
} from "./studio-server.ts";
export {
  buildFactoryStudioSnapshot,
  runStudioMutation,
  runStudioRuntimeDemo,
  type StudioBreakScenario,
  type StudioDeltaEntry,
  type StudioIntentEntry,
  type StudioKernelSpec,
  type StudioMutationRequest,
  type StudioRuntimeSnapshot,
  type StudioRuntimeStep,
  type StudioSnapshot,
} from "./studio-snapshot.ts";
export {
  createInitialUiState,
  dispatchFactoryUiAction,
  evaluateFactoryUiTree,
  type FactoryUiSessionState,
  type FactoryUiTab,
  verifyFactoryUiTree,
} from "./studio-ui.ts";
export {
  type FrontmatterDocument,
  normalizeLineEndings,
  parseFrontmatterMarkdown,
  parseYamlMapping,
} from "./yaml-frontmatter.ts";
