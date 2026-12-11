/**
 * Shared types for the live Open Factory Spec orchestrator, tasks, streaming stage runs, and gates.
 */

import type { TraceConformanceReport } from "./runtime.ts";
import type {
  StageExecutionMode,
  WorkerHarnessKind,
} from "./runtime-kernel.ts";

export interface LiveStageRun {
  readonly executionMode: StageExecutionMode;
  readonly exitCode: number | null;
  readonly finishedAt: string | null;
  readonly harness: WorkerHarnessKind;
  readonly headSha: string;
  readonly ok: boolean | null;
  output: string;
  readonly promptPreview: string;
  readonly reviewVerdict?: "approved" | "changes_requested";
  readonly stage: string;
  readonly startedAt: string;
  readonly worker: string;
}

export interface LiveGateState {
  readonly decidedAt?: string;
  readonly decision: "approved" | "pending" | "revise";
  readonly feedback?: string;
  readonly gateName: string;
  readonly requiredSha: string;
  readonly stage: string;
}

export interface LiveFactoryTask {
  activeStageRunning: boolean;
  autoRunning: boolean;
  readonly baseSha: string;
  readonly branch: string | null;
  readonly createdAt: string;
  envelopeHash: string | null;
  gate: LiveGateState | null;
  gitDiff: string;
  gitStatus: string;
  readonly goal: string;
  readonly harness: WorkerHarnessKind;
  headSha: string;
  readonly id: string;
  mergeAuthorized: boolean;
  mergedAt: string | null;
  mergedSha: string | null;
  proposedActs: readonly {
    readonly id: string;
    readonly kind: string;
    readonly payload: unknown;
  }[];
  revision: number;
  readonly shellCommand?: string;
  stage: string;
  readonly stageRuns: LiveStageRun[];
  status: "completed" | "failed" | "running" | "waiting_gate";
  readonly title: string;
  traceReport: TraceConformanceReport | null;
  updatedAt: string;
  worktreePath: string | null;
}

export interface CreateFactoryTaskInput {
  readonly autoStart?: boolean;
  readonly goal: string;
  readonly harness?: WorkerHarnessKind;
  readonly recordIntent?: boolean;
  readonly shellCommand?: string;
  readonly title: string;
}

export type FactoryEventListener = (event: {
  readonly task: LiveFactoryTask;
  readonly type: "task_updated";
}) => void;

export interface FactoryOrchestrator {
  readonly cleanupWorktree: (taskId: string) => Promise<LiveFactoryTask>;
  readonly createTask: (
    input: CreateFactoryTaskInput
  ) => Promise<LiveFactoryTask>;
  readonly decideGate: (
    taskId: string,
    input: {
      readonly decision: "approved" | "revise";
      readonly feedback?: string;
      readonly recordIntent?: boolean;
    }
  ) => Promise<LiveFactoryTask>;
  readonly dispose: () => void;
  readonly getTask: (taskId: string) => LiveFactoryTask | undefined;
  readonly listTasks: () => readonly LiveFactoryTask[];
  readonly mergeTaskBranch: (taskId: string) => Promise<LiveFactoryTask>;
  readonly runTaskUntilPause: (taskId: string) => Promise<LiveFactoryTask>;
  readonly stepTask: (taskId: string) => Promise<LiveFactoryTask>;
  readonly stopTask: (taskId: string) => LiveFactoryTask;
  readonly subscribe: (listener: FactoryEventListener) => () => void;
  readonly verifyTaskTrace: (taskId: string) => Promise<LiveFactoryTask>;
}
