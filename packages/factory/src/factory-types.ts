/**
 * Shared types for the live Open Factory Spec orchestrator, tasks, streaming ACP stage runs, and gates.
 */

import type { CandidateVerifier } from "./acceptance.ts";
import type { AcpServerCommand, AcpSettings } from "./acp-client.ts";
import type {
  IntentBrief,
  PolicyAnswer,
  PresentedBrief,
} from "./intent-brief.ts";
import type { Judgment } from "./judgment.ts";
import type { TraceConformanceReport } from "./runtime.ts";
import type { RiskTier, StageExecutionMode } from "./runtime-kernel.ts";

import type { WorkerLimits, WorkerTiming } from "./worker-clock.ts";

export type FactoryOrchestratorOptions = WorkerLimits & {
  readonly acpCommand?: AcpServerCommand;
  readonly autonomyMode?: FactoryAutonomyMode;
  readonly factoryDir: string;
  readonly failureThreshold?: number;
  readonly projectDbPath?: string;
  readonly maxAutoFiles?: number;
  readonly maxConcurrentWorkers?: number;
  readonly maxStageTransitions?: number;
  readonly maxTaskTokens?: number;
  readonly verifyCandidate?: CandidateVerifier;
  readonly repoRoot: string;
  readonly runtimeDir?: string;
  readonly shadowTokenBudget?: number;
};

export const DEFAULT_MAX_AUTO_FILES = 12;

export type FactoryAutonomyMode = "manual" | "risk_tiered";

export interface StageScoreRecord {
  readonly attempt?: number;
  readonly label: string;
  readonly name: string;
  readonly passed: boolean;
  readonly passingScore: number;
  readonly rationale: string;
  readonly score: number;
  readonly scoredAt: string;
  readonly slug: string;
  readonly stage: string;
}

export interface FactoryHealthMetrics {
  readonly autoLandedCount: number;
  readonly autonomyRate: number;
  readonly circuitBreakerOpen: boolean;
  readonly consecutiveFailures: number;
  readonly consecutiveReverts: number;
  readonly escalationPrecision: number;
  readonly harnessFaultRate: number;
  readonly humanEscalations: number;
  readonly maxConcurrentWorkers: number;
  readonly mergedCount: number;
  readonly outcomes: {
    readonly terminalTasks: number;
    readonly independentCompletionRate: number | null;
    readonly tasksWithFailures: number;
    readonly recoveredTasks: number;
    readonly recoveryRate: number | null;
    readonly humanInterventions: number;
    readonly interventionRate: number | null;
    readonly verifiedUnreverted: number;
    readonly retries: number;
    readonly verificationRejections: number;
    readonly missingUsage: number;
    readonly tokensPerVerifiedChange: number | null;
    readonly millisecondsPerVerifiedChange: number | null;
    readonly promptBytesPerVerifiedChange: number | null;
  };
  readonly p95ChangedFiles: number;
  readonly p95StageDurationMs: number;
  readonly revertedCount: number;
  readonly revertRate: number;
  readonly runningWorkers: number;
  readonly scorerPassRate: number;
  readonly scoutEnqueuedCount: number;
  readonly scoutLandedCount: number;
  readonly scoutSignalToNoise: number;
  readonly totalCompleted: number;
  readonly totalScores: number;
  readonly totalTasks: number;
  readonly totalTokens: number;
  readonly wastedTokenRatio: number;
  readonly wouldHaveStoppedByBudget: number;
}

export interface LiveStageRun extends AcpSettings {
  readonly acceptedSha?: string;
  readonly application?: import("./application.ts").Assessment;
  readonly candidateStatus?: "contradicted" | "unknown";
  durationMs?: number;
  readonly executionMode: StageExecutionMode;
  readonly exitCode: number | null;
  readonly faultKind?: "harness" | "model";
  readonly finishedAt: string | null;
  readonly headSha: string;
  readonly intentBrief?: IntentBrief | "invalid";
  readonly judgment?: Judgment;
  readonly methodRevision?: string;
  readonly ok: boolean | null;
  output: string;
  readonly promptBytes?: number;
  readonly promptPreview: string;
  readonly reviewVerdict?: "approved" | "changes_requested";
  readonly sessionId?: string;
  readonly stage: string;
  readonly startedAt: string;
  readonly stopReason?: string;
  readonly timing?: WorkerTiming;
  totalTokens?: number;
  readonly treeSha?: string;
  readonly worker: string;
  workerEvidence?: string;
}

export interface LiveGateState {
  readonly autoApproved?: boolean;
  readonly decidedAt?: string;
  readonly decision: "approved" | "pending" | "revise";
  readonly feedback?: string;
  readonly gateName: string;
  readonly intent?: PresentedBrief | "invalid";
  readonly openedRevision?: number;
  readonly requiredSha: string;
  readonly stage: string;
}

export interface LiveFactoryTask {
  activeStageRunning: boolean;
  autoLanded?: boolean;
  autoRunning: boolean;
  readonly baseSha: string;
  readonly branch: string | null;
  changedFiles?: readonly string[];
  readonly createdAt: string;
  readonly detectorDigest?: string;
  envelopeHash: string | null;
  failureKind?: "infra_transient" | "task_failed" | undefined;
  readonly findingKey?: string;
  gate: LiveGateState | null;
  gitDiff: string;
  gitDiffStat?: string;
  gitStatus: string;
  readonly goal: string;
  headSha: string;
  readonly id: string;
  intervened?: boolean;
  mergeAuthorized: boolean;
  mergedAt: string | null;
  mergedSha: string | null;
  preMergeRef?: string | null;
  proposedActs: readonly {
    readonly id: string;
    readonly kind: string;
    readonly payload: unknown;
  }[];
  revertedAt?: string | null;
  revision: number;
  riskTier?: RiskTier;
  scores?: StageScoreRecord[];
  readonly sourceAutomation?: string;
  stage: string;
  readonly stageRuns: LiveStageRun[];
  status: "completed" | "failed" | "running" | "waiting_gate";
  readonly targetPaths?: readonly string[];
  readonly title: string;
  traceReport: TraceConformanceReport | null;
  treeSha?: string;
  updatedAt: string;
  worktreePath: string | null;
}

export interface CreateFactoryTaskInput {
  readonly autoStart?: boolean;
  readonly detectorDigest?: string;
  readonly findingKey?: string;
  readonly goal: string;
  readonly initialWorker?: string;
  readonly recordIntent?: boolean;
  readonly sourceAutomation?: string;
  readonly targetPaths?: readonly string[];
  readonly title: string;
}

export type FactoryEventListener = (event: {
  readonly task?: LiveFactoryTask;
  readonly taskId: string;
  readonly type: "task_deleted" | "task_updated";
}) => void;

export interface FactoryOrchestrator {
  readonly cleanupWorktree: (taskId: string) => Promise<LiveFactoryTask>;
  readonly createTask: (
    input: CreateFactoryTaskInput
  ) => Promise<LiveFactoryTask>;
  readonly decideGate: (
    taskId: string,
    input:
      | PolicyAnswer
      | {
          readonly decision: "approved" | "revise";
          readonly feedback?: string;
          readonly recordIntent?: boolean;
        }
  ) => Promise<LiveFactoryTask>;
  readonly deleteTask: (taskId: string) => Promise<void>;
  readonly dispose: () => void;
  readonly getMetrics: () => FactoryHealthMetrics;
  readonly getTask: (taskId: string) => LiveFactoryTask | undefined;
  readonly listTasks: () => readonly LiveFactoryTask[];
  readonly mergeTaskBranch: (taskId: string) => Promise<LiveFactoryTask>;
  readonly recordRevert: (taskId: string) => LiveFactoryTask;
  readonly resumeInFlightTasks: () => void;
  readonly retryTask: (taskId: string) => Promise<LiveFactoryTask>;
  readonly runTaskUntilPause: (taskId: string) => Promise<LiveFactoryTask>;
  readonly stepTask: (taskId: string) => Promise<LiveFactoryTask>;
  readonly stopTask: (taskId: string) => LiveFactoryTask;
  readonly subscribe: (listener: FactoryEventListener) => () => void;
  readonly verifyTaskTrace: (taskId: string) => Promise<LiveFactoryTask>;
}

/** Constructs a fresh LiveFactoryTask record from input + worktree metadata. */
export const buildInitialFactoryTask = (params: {
  readonly baseSha: string;
  readonly branch: string | null;
  readonly id: string;
  readonly input: CreateFactoryTaskInput;
  readonly worktreePath: string | null;
}): LiveFactoryTask => {
  const now = new Date().toISOString();
  return {
    activeStageRunning: false,
    autoRunning: false,
    baseSha: params.baseSha,
    branch: params.branch,
    createdAt: now,
    envelopeHash: null,
    gate: null,
    gitDiff: "",
    gitStatus: "",
    goal: params.input.goal.trim(),
    headSha: params.baseSha,
    id: params.id,
    mergeAuthorized: false,
    mergedAt: null,
    mergedSha: null,
    proposedActs: [],
    revision: 0,
    ...(params.input.detectorDigest
      ? { detectorDigest: params.input.detectorDigest }
      : {}),
    ...(params.input.findingKey ? { findingKey: params.input.findingKey } : {}),
    ...(params.input.sourceAutomation === undefined
      ? {}
      : { sourceAutomation: params.input.sourceAutomation }),
    stage: "triage",
    stageRuns: [],
    status: "running",
    ...(params.input.targetPaths === undefined
      ? {}
      : { targetPaths: [...params.input.targetPaths] }),
    title: params.input.title.trim(),
    traceReport: null,
    updatedAt: now,
    worktreePath: params.worktreePath,
  };
};
