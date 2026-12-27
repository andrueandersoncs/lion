/**
 * Curated public API for @lionlang/factory:
 * - Verified Lion kernels for OFS v0.1, intent cataloging, and runtime safety guards
 * - Open Factory Spec YAML/frontmatter parser, Datalog loader, non-vacuous prover, and semantic PR differ
 * - Durable JournaledDatabase + Promise Reconciler + live proof/trace conformance runtime
 * - ACP JSON-RPC 2.0 execution client, live orchestrator, guardrails DB, and @lionlang/ui console
 */

export {
  type AcpActiveSessionHandle,
  type AcpServerCommand,
  type AcpSessionUpdateSummary,
  type AcpSettings,
  type AcpStageRunOutput,
  type AcpStageRunParams,
  formatAcpSessionUpdate,
  runAcpStage,
} from "./acp-client.ts";
export type {
  BenchmarkConfigSummary,
  BenchmarkRunOutcome,
  FactoryBenchReport,
} from "./bench-report.ts";
export {
  type BenchmarkConfigSpec,
  type BenchmarkTaskSpec,
  type LoadedBenchmarkSuite,
  loadBenchmarkSuite,
  runFactoryBenchmarkSuite,
} from "./bench-runner.ts";
export {
  type CloverCounterexample,
  type CloverDocSpecDirection,
  type CloverDocSpecResult,
  type CloverEdgeName,
  type CloverReport,
  type CloverSpecFunctionalResult,
  checkCloverPoint,
  type SynthesizeCloverResult,
  synthesizeCloverClosed,
  verifyCloverTriangle,
  verifyDocSpecEquivalence,
  verifySpecFunctional,
} from "./clover.ts";
export {
  answerIntent,
  discoverIntent,
  type IntentAnswer,
  type IntentDiscovery,
} from "./discover-intent.ts";
export { classifyChangeRisk, isProtectedPath } from "./factory-exec.ts";
export {
  type CreateFactoryTaskInput,
  createFactoryOrchestrator,
  type FactoryAutonomyMode,
  type FactoryEventListener,
  type FactoryHealthMetrics,
  type FactoryOrchestrator,
  type LiveFactoryTask,
  type LiveGateState,
  type LiveStageRun,
  type StageScoreRecord,
} from "./factory-orchestrator.ts";
export {
  assembleStagePrompt,
  type StagePromptContext,
} from "./factory-prompts.ts";
export {
  buildSanitizedGitEnv,
  buildWorkerEnv,
  createAcpHarness,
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
export * from "./pareto-planner.ts";
export {
  type HoleProblem,
  type LionImports,
  lionImportProblem,
  planHole,
} from "./plan-domains.ts";
export {
  approveProgram,
  type ProgramProblem,
  planProgram,
  verifyProgram,
} from "./plan-program.ts";
export {
  planWorkflow,
  verifyWorkflow,
  type WorkerChoice,
} from "./plan-workflow.ts";
export { openProjectDatabase } from "./project.ts";
export { openProjectTopic } from "./project-topic.ts";
export {
  type FactoryRuntime,
  type FactoryStagePolicy,
  type FactoryTraceEntry,
  loadStagePoliciesFromFactory,
  openFactoryRuntime,
  type TraceConformanceReport,
} from "./runtime.ts";
export {
  type AcpPermissionOption,
  buildAcpSpawnArgs,
  canAutoApproveGate,
  canAutoMergeBranch,
  canDispatchStage,
  canDispatchWithBudget,
  canMergeOrDismiss,
  computeIdempotencyKey,
  computePassPowK,
  executionModeForStage,
  isAcpSuccessStopReason,
  isCircuitBreakerOpen,
  isTokenBudgetWarning,
  isTreeShaVerificationFresh,
  parseFailClosedReviewVerdict,
  type ReviewVerdict,
  type RiskTier,
  resolveNextStage,
  type StageExecutionMode,
  type StageRoutes,
  selectAcpPermissionOption,
  selectAcpPermissionOptionForRole,
} from "./runtime-kernel.ts";
export {
  createFactoryScheduler,
  type FactoryScheduler,
  matchesCronExpression,
  parseAutomationSchedules,
  type ScheduledAutomation,
} from "./scheduler.ts";
export {
  type CustomScorerEvaluator,
  deterministicSampleBucket,
  evaluateApplicableScorers,
  type LoadedFactoryScorer,
  type LoadedScorerLabel,
  loadFactoryScorers,
  type ScorerEvaluationContext,
  scorerAppliesToEvent,
  shouldSampleScorer,
} from "./scorers.ts";
export {
  type LocalHealthScoutReport,
  runLocalHealthScout,
  type ScoutFinding,
} from "./scout.ts";
export {
  renderLiveShellPageHtml,
  resolveLionUiAssetPath,
} from "./studio-html.ts";
export { startFactoryStudioServer } from "./studio-server.ts";
export {
  type FactoryAutomationSummary,
  type FactoryConfigSnapshot,
  type FactoryGuardrailEntry,
  type FactoryRuntimeTelemetry,
  type FactoryStageSummary,
  type FactoryWebhookSummary,
  type FactoryWorkerSummary,
  loadFactoryConfigSnapshot,
} from "./studio-snapshot.ts";
export type { FactoryStudioServerHandle } from "./studio-types.ts";
export {
  createInitialUiState,
  dispatchFactoryUiAction,
  evaluateFactoryUiTree,
  type FactoryUiSessionState,
  type FactoryUiTab,
  type OutputViewMode,
  type RunQueueFilter,
  verifyFactoryUiTree,
} from "./studio-ui.ts";
export * from "./symbolic-synth.ts";
export type { WorkerLimits, WorkerTiming } from "./worker-clock.ts";
export {
  type FrontmatterDocument,
  normalizeLineEndings,
  parseFrontmatterMarkdown,
  parseYamlMapping,
} from "./yaml-frontmatter.ts";
