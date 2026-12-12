/**
 * Open Factory Spec blueprint stage policy compiler (driven directly by Lion Datalog over
 * factory/factory.yaml) and live TLA+-style `proof/trace` conformance program builder.
 */

import {
  evalLion,
  type LogicDatabase,
  query,
  verifyProof,
} from "@lionlang/core";
import {
  createProofEnvelope,
  type ProofEnvelope,
  type SigningKeyPair,
} from "@lionlang/core/logic";
import { Effect } from "effect";
import { loadFactoryDatabase, quoteFactTuple } from "./ofs-loader.ts";

export interface FactoryStagePolicy {
  readonly gateName: string;
  readonly nextStage: string;
  readonly requiresGate: boolean;
  readonly requiresReview: boolean;
  readonly stage: string;
  readonly worker: string;
}

export interface FactoryTraceEntry {
  readonly action: string;
  readonly state: {
    readonly gateApproved: boolean;
    readonly gateRequired: boolean;
    readonly headSha: string;
    readonly retries: number;
    readonly reviewPassed: boolean;
    readonly stage: string;
    readonly status: "completed" | "failed" | "running" | "waiting_gate";
  };
}

export interface TraceConformanceReport {
  readonly kernelValid: boolean;
  readonly matchedActions: readonly string[];
  readonly proof: unknown;
  readonly proved: boolean;
  readonly steps: number;
}

export interface ScoreRecordInput {
  readonly attempt?: number;
  readonly label: string;
  readonly passed: boolean;
  readonly score: number;
  readonly scoredAt: string;
  readonly slug: string;
  readonly stage: string;
  readonly taskId: string;
}

export const DEFAULT_STAGE_POLICIES: readonly FactoryStagePolicy[] = [
  {
    gateName: "",
    nextStage: "spec",
    requiresGate: false,
    requiresReview: false,
    stage: "triage",
    worker: "triage",
  },
  {
    gateName: "proof_architecture_signoff",
    nextStage: "implement",
    requiresGate: true,
    requiresReview: false,
    stage: "spec",
    worker: "architect",
  },
  {
    gateName: "",
    nextStage: "review",
    requiresGate: false,
    requiresReview: false,
    stage: "implement",
    worker: "implementer",
  },
  {
    gateName: "",
    nextStage: "verify",
    requiresGate: false,
    requiresReview: false,
    stage: "review",
    worker: "reviewer",
  },
  {
    gateName: "",
    nextStage: "handoff",
    requiresGate: false,
    requiresReview: true,
    stage: "verify",
    worker: "verifier",
  },
  {
    gateName: "",
    nextStage: "end",
    requiresGate: false,
    requiresReview: true,
    stage: "handoff",
    worker: "foreman",
  },
];

/** Compiles live FactoryStagePolicy records directly from factory/factory.yaml via Lion Datalog. */
export const loadStagePoliciesFromFactory = async (
  factoryDir: string
): Promise<readonly FactoryStagePolicy[]> => {
  const { database } = await loadFactoryDatabase(factoryDir);
  const [stages, edges, gates, doms] = await Promise.all([
    query(database, [
      "blueprint_stage",
      "root",
      "?stage",
      "?worker",
      "?_kind",
      "?_valid",
      "?_prompt",
    ]) as Promise<
      readonly { readonly stage: string; readonly worker: string }[]
    >,
    query(database, [
      "blueprint_edge",
      "root",
      "?from",
      "?to",
      "?_cond",
    ]) as Promise<readonly { readonly from: string; readonly to: string }[]>,
    query(database, ["blueprint_gate", "?stage", "?gate", "?_when"]) as Promise<
      readonly { readonly gate: string; readonly stage: string }[]
    >,
    query(database, ["stage_dominator", "review", "?node"]) as Promise<
      readonly { readonly node: string }[]
    >,
  ]);

  const gateByStage = new Map(gates.map((g) => [g.stage, g.gate]));
  const dominatedByReview = new Set(doms.map((d) => d.node));
  const stageIndex = new Map(stages.map((s, idx) => [s.stage, idx]));

  return stages.map((st) => {
    const out = edges
      .filter((e) => e.from === st.stage && e.to !== st.stage)
      .map((e) => e.to);
    const curIdx = stageIndex.get(st.stage) ?? 0;
    // Prefer the primary forward stage in declaration order (falling back to "end" or first edge)
    const forward = out.find((target) => {
      const idx = stageIndex.get(target);
      return idx !== undefined && idx > curIdx;
    });
    const nextStage =
      forward ?? (out.includes("end") ? "end" : out[0]) ?? "end";
    const gateName = gateByStage.get(st.stage) ?? "";
    return {
      gateName,
      nextStage,
      requiresGate: gateName.length > 0,
      requiresReview: dominatedByReview.has(st.stage),
      stage: st.stage,
      worker: st.worker,
    };
  });
};

/** Builds the live Lion `proof/prove` (trace mode) conformance spec for an executed factory trajectory. */
export const buildTraceConformanceProgram = (
  entries: readonly FactoryTraceEntry[],
  maxRetries: number
): unknown => [
  "proof/prove",
  {
    actionProperty: [
      "lambda",
      ["s", "s2"],
      [
        "and",
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s2", "retries"],
          maxRetries,
        ],
        [
          "or",
          [
            "not",
            ["=", ["object/get", "s2", "status"], ["quote", "completed"]],
          ],
          [
            "and",
            ["=", ["object/get", "s", "reviewPassed"], true],
            ["=", ["object/get", "s2", "reviewPassed"], true],
          ],
        ],
      ],
    ],
    actions: {
      approve_gate: [
        "lambda",
        ["s", "s2"],
        ["=", ["object/get", "s2", "gateApproved"], true],
      ],
      dispatch_stage: [
        "lambda",
        ["s", "s2"],
        [
          "and",
          [
            "or",
            ["=", ["object/get", "s", "gateRequired"], false],
            ["=", ["object/get", "s", "gateApproved"], true],
          ],
          ["number/lessThan", ["object/get", "s", "retries"], maxRetries],
        ],
      ],
      emit_handoff: [
        "lambda",
        ["s", "s2"],
        [
          "and",
          ["=", ["object/get", "s", "stage"], ["quote", "handoff"]],
          ["=", ["object/get", "s", "reviewPassed"], true],
          ["=", ["object/get", "s2", "status"], ["quote", "completed"]],
        ],
      ],
      open_gate: [
        "lambda",
        ["s", "s2"],
        ["=", ["object/get", "s2", "status"], ["quote", "waiting_gate"]],
      ],
      record_review: [
        "lambda",
        ["s", "s2"],
        ["=", ["object/get", "s", "headSha"], ["object/get", "s2", "headSha"]],
      ],
    },
    init: [
      "lambda",
      ["s"],
      [
        "and",
        ["=", ["object/get", "s", "retries"], 0],
        ["=", ["object/get", "s", "status"], ["quote", "running"]],
      ],
    ],
    invariant: [
      "lambda",
      ["s"],
      [
        "and",
        ["number/greaterThanOrEqualTo", ["object/get", "s", "retries"], 0],
        [
          "number/lessThanOrEqualTo",
          ["object/get", "s", "retries"],
          maxRetries,
        ],
        [
          "or",
          ["not", ["=", ["object/get", "s", "status"], ["quote", "completed"]]],
          ["=", ["object/get", "s", "reviewPassed"], true],
        ],
      ],
    ],
    mode: "trace",
    stuttering: true,
    trace: ["quote", entries],
  },
];

/** Builds a certified `trace_step` Lion fact tuple for WAL persistence. */
export const makeTraceStepFact = (
  seq: number,
  idemKey: string,
  taskId: string,
  action: string,
  state: FactoryTraceEntry["state"]
): unknown =>
  quoteFactTuple([
    "trace_step",
    seq,
    idemKey,
    taskId,
    action,
    state.stage,
    state.status,
    state.headSha,
    state.retries,
    state.gateRequired,
    state.gateApproved,
    state.reviewPassed,
  ]);

/** Rehydrates ordered trace entries, task state cache, and idempotency sequences from a JournaledDatabase WAL. */
export const rehydrateTraceFromDatabase = async (
  database: Parameters<typeof query>[0]
): Promise<{
  readonly keyedSeq: Map<string, number>;
  readonly taskStateCache: Map<string, FactoryTraceEntry["state"]>;
  readonly traceEntries: FactoryTraceEntry[];
}> => {
  const rows = (await query(database, [
    "trace_step",
    "?seq",
    "?idemKey",
    "?taskId",
    "?action",
    "?stage",
    "?status",
    "?headSha",
    "?retries",
    "?gateRequired",
    "?gateApproved",
    "?reviewPassed",
  ])) as readonly {
    readonly action: string;
    readonly gateApproved: boolean;
    readonly gateRequired: boolean;
    readonly headSha: string;
    readonly idemKey: string;
    readonly retries: number;
    readonly reviewPassed: boolean;
    readonly seq: number;
    readonly stage: string;
    readonly status: "completed" | "failed" | "running" | "waiting_gate";
    readonly taskId: string;
  }[];
  const traceEntries: FactoryTraceEntry[] = [];
  const taskStateCache = new Map<string, FactoryTraceEntry["state"]>();
  const keyedSeq = new Map<string, number>();
  for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
    const state: FactoryTraceEntry["state"] = {
      gateApproved: row.gateApproved,
      gateRequired: row.gateRequired,
      headSha: row.headSha,
      retries: row.retries,
      reviewPassed: row.reviewPassed,
      stage: row.stage,
      status: row.status,
    };
    taskStateCache.set(row.taskId, state);
    if (row.idemKey.length > 0) {
      keyedSeq.set(row.idemKey, row.seq);
    }
    traceEntries.push({ action: row.action, state });
  }
  return { keyedSeq, taskStateCache, traceEntries };
};

/** Builds the certified Lion `fact` expression committed by `reconcileOnce` after a stage/gate/handoff act completes. */
export const buildReconcilerResultFacts = (
  outcome: {
    readonly kind: string;
    readonly payload: unknown;
    readonly result?: unknown;
  },
  policyByStage: ReadonlyMap<string, FactoryStagePolicy>,
  maxRetriesBound: number
): unknown => {
  const payload = outcome.payload as Record<string, unknown>;
  const taskId = String(payload.taskId ?? "");
  const headSha = String(payload.headSha ?? "");
  const resWithTrace = outcome.result as
    | { readonly traceFact?: unknown }
    | undefined;
  const extraTrace =
    resWithTrace?.traceFact === undefined ? [] : [resWithTrace.traceFact];
  if (outcome.kind === "open_gate") {
    const stage = String(payload.stage ?? "");
    const pol = policyByStage.get(stage);
    return [
      "fact",
      quoteFactTuple([
        "run_task",
        taskId,
        stage,
        pol?.worker ?? "foreman",
        headSha,
        0,
        maxRetriesBound,
        "waiting_gate",
      ]),
      ...extraTrace,
    ];
  }
  if (outcome.kind === "emit_handoff") {
    return [
      "fact",
      quoteFactTuple([
        "run_task",
        taskId,
        "handoff",
        "foreman",
        headSha,
        0,
        maxRetriesBound,
        "completed",
      ]),
      ...extraTrace,
    ];
  }
  const resObj = outcome.result as
    | {
        readonly loopedBack?: boolean;
        readonly nextStage?: string;
        readonly runOut?: {
          readonly nextHeadSha?: string;
          readonly ok?: boolean;
          readonly reviewVerdict?: "approved" | "changes_requested";
        };
      }
    | undefined;
  const nextStage = resObj?.nextStage ?? "end";
  const nextPol = policyByStage.get(nextStage);
  const nextSha = resObj?.runOut?.nextHeadSha ?? headSha;
  const nextRetries =
    resObj?.runOut?.ok === false || resObj?.loopedBack === true
      ? Number(payload.attempt ?? 0) + 1
      : Number(payload.attempt ?? 0);
  const exhausted = nextStage !== "end" && nextRetries >= maxRetriesBound;
  const factsToAdd: unknown[] = [
    quoteFactTuple([
      "run_task",
      taskId,
      nextStage,
      nextPol?.worker ?? "foreman",
      nextSha,
      nextRetries,
      maxRetriesBound,
      nextStage === "end" ? "completed" : exhausted ? "failed" : "running",
    ]),
    ...extraTrace,
  ];
  if (resObj?.runOut?.reviewVerdict !== undefined) {
    factsToAdd.push(
      quoteFactTuple([
        "review_verdict",
        taskId,
        nextSha,
        resObj.runOut.reviewVerdict,
      ])
    );
  }
  return ["fact", ...factsToAdd];
};

/** Builds the certified Lion `begin` expression committed on `approveGate` (approval or revision). */
export const buildApproveGateCommit = (params: {
  readonly approvedSha: string;
  readonly decision: "approved" | "revise";
  readonly gateName: string;
  readonly maxRetriesBound: number;
  readonly nextRetries: number;
  readonly nextStatus: FactoryTraceEntry["state"]["status"];
  readonly policyByStage: ReadonlyMap<string, FactoryStagePolicy>;
  readonly prevStage?: string;
  readonly taskId: string;
  readonly traceFact: unknown;
}): unknown => [
  "begin",
  [
    "fact",
    quoteFactTuple([
      "gate_approval",
      params.taskId,
      params.gateName,
      params.approvedSha,
      params.decision,
    ]),
    params.traceFact,
  ],
  ...(params.prevStage === undefined
    ? []
    : [
        [
          "fact",
          quoteFactTuple([
            "run_task",
            params.taskId,
            params.prevStage,
            params.policyByStage.get(params.prevStage)?.worker ?? "foreman",
            params.approvedSha,
            params.nextRetries,
            params.maxRetriesBound,
            params.nextStatus,
          ]),
        ],
      ]),
];

/** Evaluates live `proof/trace` conformance on `traceEntries` and optionally signs a `ProofEnvelope`. */
export const verifyFactoryRunTrace = async (params: {
  readonly database: LogicDatabase;
  readonly keyPair?: SigningKeyPair;
  readonly maxRetriesBound: number;
  readonly traceEntries: readonly FactoryTraceEntry[];
}): Promise<{
  readonly envelope?: ProofEnvelope;
  readonly report: TraceConformanceReport;
}> => {
  const normalized = params.traceEntries.map((e, idx) =>
    idx === 0 ? { state: e.state } : { action: e.action, state: e.state }
  );
  const prog = buildTraceConformanceProgram(
    normalized as readonly FactoryTraceEntry[],
    params.maxRetriesBound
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
  if (params.keyPair !== undefined) {
    envelope = await Effect.runPromise(
      createProofEnvelope({
        database: params.database,
        issuer: "@lionlang/factory",
        keyPair: params.keyPair,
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
};
