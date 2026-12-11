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
  verifyProof,
} from "@lionlang/core";
import {
  createProofEnvelope,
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
import { createMockHarness, type WorkerHarness } from "./harness.ts";
import { quoteFactTuple } from "./ofs-loader.ts";
import {
  canDispatchStage,
  canMergeOrDismiss,
  computeIdempotencyKey,
  resolveNextStage,
} from "./runtime-kernel.ts";
import {
  buildReconcilerResultFacts,
  buildTraceConformanceProgram,
  DEFAULT_STAGE_POLICIES,
  type FactoryStagePolicy,
  type FactoryTraceEntry,
  loadStagePoliciesFromFactory,
  makeTraceStepFact,
  rehydrateTraceFromDatabase,
  type ScoreRecordInput,
  type TraceConformanceReport,
} from "./runtime-trace.ts";

export type {
  FactoryStagePolicy,
  FactoryTraceEntry,
  TraceConformanceReport,
} from "./runtime-trace.ts";
export { loadStagePoliciesFromFactory } from "./runtime-trace.ts";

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
  readonly inspectAsOf: (revision: number) => Promise<readonly unknown[]>;
  readonly journal: JournaledDatabase;
  readonly previewNextActs: () => Promise<readonly ProposedAct[]>;
  readonly recordReviewVerdict: (
    taskId: string,
    reviewedSha: string,
    verdict: "approved" | "changes_requested"
  ) => Promise<number>;
  readonly recordScore: (input: ScoreRecordInput) => Promise<number>;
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
  const policies =
    options?.policies ??
    (options?.factoryDir === undefined
      ? DEFAULT_STAGE_POLICIES
      : await loadStagePoliciesFromFactory(options.factoryDir));
  const policyByStage = new Map(policies.map((p) => [p.stage, p]));
  const harness = options?.harness ?? createMockHarness();
  const maxRetriesBound = options?.maxRetries ?? 3;
  let traceEntries: FactoryTraceEntry[] = [];
  let taskStateCache = new Map<string, FactoryTraceEntry["state"]>();
  let keyedSeq = new Map<string, number>();

  if (journal.revision === 0) {
    const rulesProgram = JSON.parse(
      readFileSync(RECONCILE_RULES_PATH, "utf8")
    ) as readonly unknown[];
    const policyFacts = policies.map((p) =>
      quoteFactTuple([
        "stage_policy",
        p.stage,
        p.requiresGate,
        p.gateName,
        p.requiresReview,
        p.nextStage,
      ])
    );
    await Effect.runPromise(
      journal.commit(
        ["begin", ...rulesProgram.slice(1), ["fact", ...policyFacts]],
        {
          idempotencyKey: "bootstrap:reconcile-rules:v1",
        }
      )
    );
  } else {
    const rehydrated = await rehydrateTraceFromDatabase(journal.database);
    traceEntries = rehydrated.traceEntries;
    taskStateCache = rehydrated.taskStateCache;
    keyedSeq = rehydrated.keyedSeq;
  }

  const computeNextTrace = (
    action: string,
    taskId: string,
    patch: Partial<FactoryTraceEntry["state"]>,
    idemKey = ""
  ): {
    readonly fact: unknown;
    readonly seq: number;
    readonly state: FactoryTraceEntry["state"];
  } => {
    const prev = taskStateCache.get(taskId) ?? {
      gateApproved: false,
      gateRequired: false,
      headSha: "",
      retries: 0,
      reviewPassed: false,
      stage: "triage",
      status: "running" as const,
    };
    const next: FactoryTraceEntry["state"] = { ...prev, ...patch };
    const seq =
      idemKey.length > 0 && keyedSeq.has(idemKey)
        ? (keyedSeq.get(idemKey) ?? traceEntries.length)
        : traceEntries.length;
    return {
      fact: makeTraceStepFact(seq, idemKey, taskId, action, next),
      seq,
      state: next,
    };
  };

  const commitTraceLocal = (
    action: string,
    taskId: string,
    state: FactoryTraceEntry["state"],
    idemKey = "",
    seq = traceEntries.length
  ): void => {
    taskStateCache.set(taskId, state);
    if (idemKey.length > 0) {
      keyedSeq.set(idemKey, seq);
    }
    traceEntries.push({ action, state });
  };

  return {
    approveGate: async (taskId, gateName, approvedSha, decision) => {
      const prev = taskStateCache.get(taskId);
      const idemKey = computeIdempotencyKey(
        "gate",
        `${taskId}-${approvedSha}`,
        gateName,
        0
      );
      const nextTrace = computeNextTrace(
        "approve_gate",
        taskId,
        {
          gateApproved: decision === "approved",
          headSha: approvedSha,
          status: "running",
        },
        idemKey
      );
      const res = await Effect.runPromise(
        journal.commit(
          [
            "begin",
            [
              "fact",
              quoteFactTuple([
                "gate_approval",
                taskId,
                gateName,
                approvedSha,
                decision,
              ]),
              nextTrace.fact,
            ],
            ...(prev === undefined
              ? []
              : [
                  [
                    "fact",
                    quoteFactTuple([
                      "run_task",
                      taskId,
                      prev.stage,
                      policyByStage.get(prev.stage)?.worker ?? "foreman",
                      approvedSha,
                      prev.retries,
                      maxRetriesBound,
                      "running",
                    ]),
                  ],
                ]),
          ],
          { idempotencyKey: idemKey }
        )
      );
      if (!res.deduplicated) {
        commitTraceLocal(
          "approve_gate",
          taskId,
          nextTrace.state,
          idemKey,
          nextTrace.seq
        );
      }
      return res.revision;
    },

    authorizeMerge: (explicitHumanApproval, reviewPassed, traceReport) =>
      canMergeOrDismiss(
        explicitHumanApproval,
        reviewPassed,
        traceReport.proved && traceReport.kernelValid
      ),

    calm: () => analyzeCalm(journal.database),

    enqueueTask: async (input) => {
      const pol = policyByStage.get(input.stage);
      const idemKey = computeIdempotencyKey(
        input.sourceKind,
        input.deliveryId,
        input.stage,
        0
      );
      const initialState: FactoryTraceEntry["state"] = {
        gateApproved: false,
        gateRequired: pol?.requiresGate ?? false,
        headSha: input.headSha,
        retries: 0,
        reviewPassed: false,
        stage: input.stage,
        status: "running",
      };
      const seq = keyedSeq.get(idemKey) ?? traceEntries.length;
      const traceFact = makeTraceStepFact(
        seq,
        idemKey,
        input.taskId,
        "init",
        initialState
      );
      const res = await Effect.runPromise(
        journal.commit(
          [
            "fact",
            quoteFactTuple([
              "run_task",
              input.taskId,
              input.stage,
              input.worker,
              input.headSha,
              0,
              input.maxRetries,
              "running",
            ]),
            traceFact,
          ],
          { idempotencyKey: idemKey }
        )
      );
      if (!res.deduplicated) {
        commitTraceLocal("init", input.taskId, initialState, idemKey, seq);
      }
      return res.revision;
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

    recordReviewVerdict: async (taskId, reviewedSha, verdict) => {
      const idemKey = computeIdempotencyKey(
        "review",
        `${taskId}-${reviewedSha}`,
        verdict,
        0
      );
      const nextTrace = computeNextTrace(
        "record_review",
        taskId,
        {
          headSha: reviewedSha,
          reviewPassed: verdict === "approved",
        },
        idemKey
      );
      const res = await Effect.runPromise(
        journal.commit(
          [
            "fact",
            quoteFactTuple(["review_verdict", taskId, reviewedSha, verdict]),
            nextTrace.fact,
          ],
          { idempotencyKey: idemKey }
        )
      );
      if (!res.deduplicated) {
        commitTraceLocal(
          "record_review",
          taskId,
          nextTrace.state,
          idemKey,
          nextTrace.seq
        );
      }
      return res.revision;
    },

    recordScore: async (i) =>
      (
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
              idempotencyKey: computeIdempotencyKey(
                "score",
                `${i.taskId}-${i.slug}`,
                i.stage,
                i.attempt ?? 0
              ),
            }
          )
        )
      ).revision,

    step: async () => {
      const stepRes = await Effect.runPromise(
        reconcileOnce(
          journal,
          {
            dispatch_stage: (rawPayload) =>
              Effect.tryPromise(async () => {
                const payload = rawPayload as Record<string, unknown>;
                const taskId = String(payload.taskId ?? "");
                const stage = String(payload.stage ?? "handoff");
                const headSha = String(payload.headSha ?? "");
                const pol = policyByStage.get(stage);
                const cur = taskStateCache.get(taskId);
                const allowed = canDispatchStage(
                  pol?.requiresGate ?? false,
                  cur?.gateApproved ?? false,
                  cur?.retries ?? 0,
                  maxRetriesBound,
                  (cur?.headSha ?? headSha) === headSha
                );
                if (!allowed) {
                  throw new Error(
                    `Dispatch guard rejected stage "${stage}" for task "${taskId}"`
                  );
                }
                const runOut = await harness.executeStage({
                  attempt: Number(payload.attempt ?? 0),
                  headSha,
                  prompt: `Execute factory stage ${stage} for task ${taskId}`,
                  ...(options?.repoRoot === undefined
                    ? {}
                    : { repoRoot: options.repoRoot }),
                  scopeWorker: "foreman",
                  stage,
                  taskId,
                  worker: String(payload.worker ?? pol?.worker ?? "foreman"),
                });
                const nextStage = resolveNextStage(
                  stage,
                  pol?.nextStage ?? "end",
                  runOut.ok,
                  runOut.reviewVerdict ?? "",
                  "",
                  runOut.requestedNextStage ?? ""
                );
                const loopedBack =
                  (stage === "review" || stage === "verify") &&
                  nextStage === "implement";
                const nextPol = policyByStage.get(nextStage);
                const nextTrace = computeNextTrace("dispatch_stage", taskId, {
                  gateRequired: nextPol?.requiresGate ?? false,
                  headSha: runOut.nextHeadSha,
                  retries:
                    !runOut.ok || loopedBack
                      ? (cur?.retries ?? 0) + 1
                      : (cur?.retries ?? 0),
                  ...(runOut.reviewVerdict === undefined
                    ? {}
                    : { reviewPassed: runOut.reviewVerdict === "approved" }),
                  stage: nextStage,
                  status: nextStage === "end" ? "completed" : "running",
                });
                commitTraceLocal("dispatch_stage", taskId, nextTrace.state);
                return {
                  loopedBack,
                  nextStage,
                  runOut,
                  traceFact: nextTrace.fact,
                };
              }),
            emit_handoff: (rawPayload) =>
              Effect.sync(() => {
                const payload = rawPayload as Record<string, unknown>;
                const taskId = String(payload.taskId ?? "");
                const headSha = String(payload.headSha ?? "");
                const nextTrace = computeNextTrace("emit_handoff", taskId, {
                  stage: "handoff",
                  status: "completed",
                });
                commitTraceLocal("emit_handoff", taskId, nextTrace.state);
                return {
                  completed: true,
                  headSha,
                  taskId,
                  traceFact: nextTrace.fact,
                };
              }),
            open_gate: (rawPayload) =>
              Effect.sync(() => {
                const payload = rawPayload as Record<string, unknown>;
                const taskId = String(payload.taskId ?? "");
                const stage = String(payload.stage ?? "");
                const nextTrace = computeNextTrace("open_gate", taskId, {
                  gateRequired: true,
                  stage,
                  status: "waiting_gate",
                });
                commitTraceLocal("open_gate", taskId, nextTrace.state);
                return { status: "waiting_gate", traceFact: nextTrace.fact };
              }),
          },
          {
            doneRelation: "act_done",
            failedRelation: "act_failed",
            onResult: (outcome) =>
              buildReconcilerResultFacts(
                outcome,
                policyByStage,
                maxRetriesBound
              ),
            wantRelation: "want_act",
          }
        )
      );
      return {
        executedCount: stepRes.executed.length,
        idle: stepRes.idle,
        revision: stepRes.revision,
      };
    },

    trace: () => traceEntries,

    verifyRunTrace: async (keyPair) => {
      const normalized = traceEntries.map((e, idx) =>
        idx === 0 ? { state: e.state } : { action: e.action, state: e.state }
      );
      const prog = buildTraceConformanceProgram(
        normalized as readonly FactoryTraceEntry[],
        maxRetriesBound
      );
      const res = (await evalLion(prog)) as {
        readonly matchedActions?: readonly string[];
        readonly proof?: unknown;
        readonly proved?: boolean;
        readonly steps?: number;
      };
      const proved = res.proved === true;
      const kernelValid = proved && verifyProof(res.proof);
      const report: TraceConformanceReport = {
        kernelValid,
        matchedActions: res.matchedActions ?? [],
        proof: res.proof,
        proved,
        steps: res.steps ?? 0,
      };
      let envelope: ProofEnvelope | undefined;
      if (keyPair !== undefined) {
        envelope = await Effect.runPromise(
          createProofEnvelope({
            database: journal.database,
            issuer: "@lionlang/factory",
            keyPair,
            meta: {
              claim: "factory/trace-conformance",
              verified: proved && kernelValid,
            },
            proof: res.proof,
            query: ["proof/trace", "factory-runtime"],
            result: report,
          })
        );
      }
      return { ...(envelope === undefined ? {} : { envelope }), report };
    },
  };
};
