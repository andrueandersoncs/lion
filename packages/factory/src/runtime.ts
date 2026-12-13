/**
 * Durable Open Factory Spec runtime powered by Lion's JournaledDatabase WAL,
 * declarative Effect Reconciler (reconcileOnce / previewProposedActs), CALM analysis,
 * Datomic time travel (viewDatabaseAsOf), live proof/trace conformance, and ProofEnvelopes.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  analyzeCalm,
  type CalmAnalysis,
  evalLion,
  MemoryJournalStore,
  openJournal,
  previewProposedActs,
  safeStdlib,
} from "@lionlang/core";
import {
  type JournaledDatabase,
  ObjectStoreJournalStore,
  type ProofEnvelope,
  type ProposedAct,
  reconcileOnce,
  type SigningKeyPair,
  viewDatabaseAsOf,
} from "@lionlang/core/logic";
import { FsObjectStore } from "@lionlang/store";
import { Effect } from "effect";
import {
  createMockHarness,
  type StageRunResult,
  type WorkerHarness,
} from "./harness.ts";
import {
  type FactoryStagePolicy,
  quoteFactTuple,
  readPolicies,
  validatePolicies,
} from "./ofs-loader.ts";
import { requireCondition } from "./plan-world.ts";
import {
  canDispatchStage,
  canMergeOrDismiss,
  computeIdempotencyKey,
  isAcpSuccessStopReason,
} from "./runtime-kernel.ts";
import {
  type FactoryTraceEntry,
  loadHistory,
  loadMachine,
  machineRevision,
  policyTuple,
  type RuntimeEvent,
  rejectedTrace,
  type ScoreRecordInput,
  type TraceConformanceReport,
  transitionFacts,
  verifyFactoryRunTrace,
} from "./runtime-trace.ts";

export {
  type FactoryStagePolicy,
  loadStagePoliciesFromFactory,
} from "./ofs-loader.ts";
export type {
  FactoryTraceEntry,
  TraceConformanceReport,
} from "./runtime-trace.ts";

const dispatchEvent = (
  prior: FactoryTraceEntry["state"],
  canAnswer: boolean,
  outcome: { readonly ok: boolean; readonly result?: unknown }
): RuntimeEvent => {
  const result = outcome.result as StageRunResult | undefined;
  const failure = {
    action: "dispatch_stage",
    result: "failure",
    headSha: prior.headSha,
  } as const;
  if (
    !outcome.ok ||
    result?.ok !== true ||
    result.exitCode !== 0 ||
    typeof result.nextHeadSha !== "string" ||
    !result.nextHeadSha.trim() ||
    typeof result.output !== "string" ||
    !Array.isArray(result.capturedIntentExcerpts) ||
    !(
      result.executionMode === "inline" || result.executionMode === "child_run"
    ) ||
    (result.stopReason !== undefined &&
      (typeof result.stopReason !== "string" ||
        !isAcpSuccessStopReason(result.stopReason))) ||
    (prior.stage !== "implement" && prior.headSha !== result.nextHeadSha)
  ) {
    return failure;
  }
  const verdict = result.reviewVerdict;
  if (
    prior.stage === "review"
      ? verdict !== "approved" && verdict !== "changes_requested"
      : verdict !== undefined
  ) {
    return failure;
  }
  if (
    result.requestedNextStage !== undefined &&
    !(canAnswer && result.requestedNextStage === "end")
  ) {
    return failure;
  }
  return {
    action: "dispatch_stage",
    headSha: result.nextHeadSha,
    result:
      verdict === "changes_requested"
        ? "changes_requested"
        : result.requestedNextStage === "end"
          ? "answered"
          : "success",
    ...(verdict === undefined ? {} : { verdict }),
  };
};

export interface FactoryRuntime {
  readonly approveGate: (
    taskId: string,
    gateName: string,
    approvedSha: string,
    decision: "approved" | "revise"
  ) => Promise<number>;
  readonly authorizeMerge: (
    explicitHumanApproval: boolean,
    reviewPassed: boolean,
    traceReport: TraceConformanceReport
  ) => boolean;
  readonly calm: () => CalmAnalysis;
  readonly enqueueTask: (input: {
    readonly deliveryId: string;
    readonly headSha: string;
    readonly maxRetries: number;
    readonly sourceKind: string;
    readonly stage: string;
    readonly taskId: string;
    readonly worker: string;
  }) => Promise<number>;
  readonly gateFor: (stage: string) => string;
  readonly inspectAsOf: (revision: number) => Promise<readonly unknown[]>;
  readonly journal: JournaledDatabase;
  readonly previewNextActs: () => Promise<readonly ProposedAct[]>;
  readonly recordReviewVerdict: (
    taskId: string,
    reviewedSha: string,
    verdict: "approved" | "changes_requested"
  ) => Promise<number>;
  readonly recordScore: (input: ScoreRecordInput) => Promise<number>;
  readonly resetTaskForRetry: (taskId: string) => Promise<number>;
  readonly step: () => Promise<{
    readonly executedCount: number;
    readonly idle: boolean;
    readonly revision: number;
  }>;
  readonly trace: () => readonly FactoryTraceEntry[];
  readonly verifyRunTrace: (keyPair?: SigningKeyPair) => Promise<{
    readonly envelope?: ProofEnvelope;
    readonly report: TraceConformanceReport;
  }>;
}

// Only this runtime can issue a handoff. A direct database mutation does not
// advance the journal revision and a journal commit can replace the database.
const handoffs = new WeakMap<
  TraceConformanceReport,
  (journal: JournaledDatabase) => boolean
>();
export const currentHandoff = (
  journal: JournaledDatabase,
  report: TraceConformanceReport | null
) =>
  report?.completed === true &&
  report.proved &&
  report.kernelValid &&
  handoffs.get(report)?.(journal) === true;

const RECONCILE_RULES_PATH = join(
  import.meta.dirname,
  "lion",
  "reconcile-rules.json"
);

/** Opens a durable Lion-backed Open Factory Spec runtime with reconciler, WAL journal, and live proof/trace conformance. */
export const openFactoryRuntime = async (options?: {
  readonly factoryDir?: string;
  readonly harness?: WorkerHarness;
  readonly maxRetries?: number;
  readonly policies?: readonly FactoryStagePolicy[];
  readonly repoRoot?: string;
  readonly storeDir?: string;
}): Promise<FactoryRuntime> => {
  const store =
    options?.storeDir === undefined
      ? new MemoryJournalStore()
      : new ObjectStoreJournalStore(new FsObjectStore(options.storeDir));
  const journal = await Effect.runPromise(
    openJournal(store, { ...safeStdlib })
  );
  const policies = validatePolicies(
    structuredClone(options?.policies ?? readPolicies(options?.factoryDir))
  );
  const harness = options?.harness ?? createMockHarness();
  const pinned = await loadMachine(journal.database);
  const maxRetries = options?.maxRetries ?? pinned?.maxRetries ?? 3;
  requireCondition(
    Number.isSafeInteger(maxRetries) && maxRetries > 0,
    "Expected a positive retry limit"
  );
  const machine = { maxRetries, policies };
  const revision = machineRevision(machine);
  const matchesPolicy = () => {
    try {
      return (
        compatible &&
        (!options?.factoryDir ||
          Boolean(options.policies) ||
          machineRevision({
            maxRetries,
            policies: readPolicies(options.factoryDir),
          }) === revision)
      );
    } catch {
      return false;
    }
  };
  const current = () =>
    requireCondition(
      matchesPolicy(),
      "Legacy or changed Factory policy. Start a new run to collect current evidence."
    );
  const compatible =
    journal.revision === 0 ||
    Boolean(pinned && machineRevision(pinned) === revision);
  if (journal.revision === 0) {
    const rules = JSON.parse(
      readFileSync(RECONCILE_RULES_PATH, "utf8")
    ) as readonly unknown[];
    const policyFacts = policies.map((p) => quoteFactTuple(policyTuple(p)));
    await Effect.runPromise(
      journal.commit(
        [
          "begin",
          ...rules.slice(1),
          [
            "fact",
            quoteFactTuple(["trace_policy", revision, JSON.stringify(machine)]),
            ...policyFacts,
          ],
        ],
        { idempotencyKey: "bootstrap:reconcile-rules:v2" }
      )
    );
  }
  let history = await loadHistory(journal.database);
  // One writer across approval, reset and all stage deliveries. Never publish a
  // tentative trace, including when an earlier act commits and a later one fails.
  let tail = Promise.resolve();
  const write = <T>(operation: () => Promise<T>) => {
    const completed = tail.then(async () => {
      current();
      try {
        return await operation();
      } finally {
        history = await loadHistory(journal.database);
      }
    });
    tail = completed.then(
      () => undefined,
      () => undefined
    );
    return completed;
  };
  const record = (taskId: string, event: RuntimeEvent, delivery?: string) =>
    write(async () => {
      const previous = history.tasks.get(taskId);
      const key =
        delivery ?? JSON.stringify([event.action, taskId, previous?.seq]);
      const existing = history.keys.get(key);
      const facts = transitionFacts(
        machine,
        existing === undefined ? previous?.state : undefined,
        event,
        taskId,
        existing ?? history.trace.length,
        key
      );
      return (
        await Effect.runPromise(journal.commit(facts, { idempotencyKey: key }))
      ).revision;
    });
  return {
    approveGate: (taskId, gateName, headSha, decision) =>
      record(taskId, { action: "approve_gate", gateName, headSha, decision }),
    authorizeMerge: (explicit, review, report) =>
      canMergeOrDismiss(explicit, review, currentHandoff(journal, report)),
    gateFor: (stage) => policies.find((p) => p.stage === stage)?.gateName ?? "",
    calm: () => analyzeCalm(journal.database),
    enqueueTask: async (input) => {
      requireCondition(
        input.taskId.trim() && input.maxRetries === maxRetries,
        "Invalid task or retry policy"
      );
      const { taskId, sourceKind, deliveryId, stage, worker, headSha } = input;
      return await record(
        taskId,
        { action: "init", stage, worker, headSha },
        computeIdempotencyKey(
          "init",
          JSON.stringify([sourceKind, deliveryId]),
          stage,
          0
        )
      );
    },

    inspectAsOf: async (revision) => {
      const historical = viewDatabaseAsOf(journal.database, revision);
      return (await evalLion(
        [
          "find",
          { taskId: "?id", stage: "?st", status: "?s" },
          ["run_task", "?id", "?st", "?_", "?_", "?_", "?_", "?s"],
        ],
        { database: historical }
      )) as readonly unknown[];
    },

    journal,

    previewNextActs: async () => {
      if (!matchesPolicy()) {
        return [];
      }
      const preview = await Effect.runPromise(
        previewProposedActs(journal.database, {
          protocol: {
            doneRelation: "act_done",
            failedRelation: "act_failed",
            wantRelation: "want_act",
          },
        })
      );
      return preview.all;
    },

    recordReviewVerdict: (taskId, headSha, verdict) =>
      record(taskId, { action: "record_review", headSha, verdict }),
    recordScore: async (i) => {
      current();
      return (
        await Effect.runPromise(
          journal.commit(
            [
              "fact",
              quoteFactTuple([
                "score_record",
                i.taskId,
                i.slug,
                i.stage,
                i.attempt ?? 0,
                i.label,
                i.score,
                i.passed,
                i.scoredAt,
              ]),
            ],
            {
              idempotencyKey: JSON.stringify([
                "score",
                i.taskId,
                i.slug,
                i.stage,
                i.attempt ?? 0,
              ]),
            }
          )
        )
      ).revision;
    },
    resetTaskForRetry: (taskId) => record(taskId, { action: "retry_reset" }),
    step: () =>
      write(async () => {
        let seq = history.trace.length;
        const result = await Effect.runPromise(
          reconcileOnce(
            journal,
            {
              dispatch_stage: (payload, { id }) =>
                Effect.tryPromise(async () => {
                  const { taskId, stage, worker, headSha, attempt } =
                    payload as {
                      taskId: string;
                      stage: string;
                      worker: string;
                      headSha: string;
                      attempt: number;
                    };
                  const prior = history.tasks.get(taskId)?.state;
                  requireCondition(
                    prior &&
                      prior.stage === stage &&
                      prior.status === "running" &&
                      attempt === prior.retries &&
                      canDispatchStage(
                        prior.gateRequired,
                        prior.gateApproved,
                        attempt,
                        maxRetries,
                        prior.headSha === headSha
                      ),
                    "Dispatch guard rejected act"
                  );
                  return await harness.executeStage({
                    taskId,
                    stage,
                    worker,
                    headSha,
                    attempt,
                    idempotencyKey: id,
                    ...(options?.factoryDir === undefined
                      ? {}
                      : { factoryDir: options.factoryDir }),
                    scopeWorker: "foreman",
                    prompt: `Execute factory stage ${stage} for task ${taskId}. Delivery key ${id}`,
                    ...(options?.repoRoot === undefined
                      ? {}
                      : { repoRoot: options.repoRoot }),
                  });
                }),
              open_gate: () => Effect.succeed(true),
              emit_handoff: () => Effect.succeed(true),
            },
            {
              onResult: (outcome) => {
                const { taskId } = outcome.payload as { taskId: string };
                const prior = history.tasks.get(taskId)?.state;
                requireCondition(prior, "Unknown action owner");
                const event =
                  outcome.kind === "dispatch_stage"
                    ? dispatchEvent(
                        prior,
                        policies.some(
                          (p) =>
                            p.stage === prior.stage &&
                            p.routes.answered === "end"
                        ),
                        outcome
                      )
                    : { action: outcome.kind as "open_gate" | "emit_handoff" };
                const program = transitionFacts(
                  machine,
                  prior,
                  event,
                  taskId,
                  seq,
                  outcome.id
                );
                seq += 1;
                return program;
              },
            }
          )
        );
        requireCondition(
          !result.pending.length,
          `Unresolved worker delivery: ${result.pending.join(", ")}. Check the destination before retrying.`
        );
        return {
          executedCount: result.executed.length,
          idle: result.idle,
          revision: result.revision,
        };
      }),
    trace: () => structuredClone(history.trace),
    verifyRunTrace: async (keyPair) => {
      const { database, revision: journalRevision } = journal;
      const dbRevision = database.revision;
      const unchanged = () =>
        journal.revision === journalRevision &&
        journal.database === database &&
        database.revision === dbRevision &&
        matchesPolicy();
      const result = await verifyFactoryRunTrace({
        database,
        ...(keyPair ? { keyPair } : {}),
        maxRetriesBound: maxRetries,
        policyRevision: revision,
        traceEntries: matchesPolicy() ? history.trace : [],
      });
      if (!unchanged()) {
        return rejectedTrace();
      }
      if (
        result.report.completed &&
        result.report.kernelValid &&
        history.tasks.size === 1 &&
        history.trace.at(-1)?.action === "emit_handoff"
      ) {
        handoffs.set(
          result.report,
          (target) => target === journal && unchanged()
        );
      }
      return result;
    },
  };
};
