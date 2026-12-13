/** Atomic task transitions, versioned event evidence and replay against the pinned blueprint. */
import { isDeepStrictEqual } from "node:util";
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
import {
  type FactoryStagePolicy,
  quoteFactTuple,
  validatePolicies,
} from "./ofs-loader.ts";
import { digest, requireCondition } from "./plan-world.ts";
import {
  canDispatchStage,
  type ReviewVerdict,
  resolveNextStage,
} from "./runtime-kernel.ts";

interface State {
  readonly gateApproved: boolean;
  readonly gateRequired: boolean;
  readonly headSha: string;
  readonly retries: number;
  readonly reviewPassed: boolean;
  readonly stage: string;
  readonly status: "completed" | "failed" | "running" | "waiting_gate";
}

export interface FactoryTraceEntry {
  readonly action: string;
  readonly seq: number;
  readonly state: State;
  readonly taskId: string;
}
export interface TraceConformanceReport {
  readonly completed: boolean;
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

export type RuntimeEvent =
  | {
      readonly action: "init";
      readonly stage: string;
      readonly worker: string;
      readonly headSha: string;
    }
  | {
      readonly action: "approve_gate";
      readonly gateName: string;
      readonly headSha: string;
      readonly decision: "approved" | "revise";
    }
  | {
      readonly action: "record_review";
      readonly headSha: string;
      readonly verdict: ReviewVerdict;
    }
  | {
      readonly action: "dispatch_stage";
      readonly headSha: string;
      readonly result: "failure" | "success" | "answered" | "changes_requested";
      readonly verdict?: ReviewVerdict;
    }
  | { readonly action: "retry_reset" | "open_gate" | "emit_handoff" };

export interface Machine {
  readonly maxRetries: number;
  readonly policies: readonly FactoryStagePolicy[];
}
const policy = (machine: Machine, stage: string) => {
  const p = machine.policies.find((item) => item.stage === stage);
  requireCondition(p, `Unknown stage ${stage}`);
  return p;
};

const transition = (
  machine: Machine,
  prior: State | undefined,
  event: RuntimeEvent
): State => {
  const { maxRetries } = machine;
  if (event.action === "init") {
    requireCondition(
      !prior &&
        event.stage === "triage" &&
        event.headSha.trim() &&
        event.worker.trim(),
      "Invalid start or duplicate task"
    );
    return {
      gateApproved: false,
      gateRequired: policy(machine, event.stage).requiresGate,
      headSha: event.headSha,
      retries: 0,
      reviewPassed: false,
      stage: event.stage,
      status: "running",
    };
  }
  requireCondition(prior, "Unknown task");
  const p = policy(machine, prior.stage);
  if (event.action === "retry_reset") {
    requireCondition(
      prior.status === "failed" && prior.retries === maxRetries,
      "Only exhausted tasks may reset"
    );
    return { ...prior, gateApproved: false, retries: 0, status: "running" };
  }
  const advance = (
    result: string,
    headSha: string,
    approved: boolean
  ): State => {
    const stage = resolveNextStage(p.routes, result);
    const retry = ["failure", "changes_requested", "revise"].includes(result);
    const retries = prior.retries + Number(retry);
    const complete = stage === "end";
    const next = complete ? undefined : policy(machine, stage);
    requireCondition(!complete || result === "answered", "Missing handoff");
    const reviewPassed =
      approved ||
      Boolean(
        next?.requiresReview && prior.reviewPassed && prior.headSha === headSha
      );
    requireCondition(
      !next?.requiresReview || reviewPassed,
      "Missing current review"
    );
    return {
      gateApproved: false,
      gateRequired: next?.requiresGate ?? false,
      headSha,
      retries,
      reviewPassed,
      stage,
      status: complete
        ? "completed"
        : retries >= maxRetries
          ? "failed"
          : "running",
    };
  };
  if (event.action === "approve_gate") {
    requireCondition(
      prior.status === "waiting_gate" &&
        p.requiresGate &&
        p.gateName === event.gateName &&
        event.headSha === prior.headSha,
      "Gate or SHA mismatch"
    );
    if (event.decision === "revise") {
      return advance("revise", prior.headSha, false);
    }
    requireCondition(event.decision === "approved", "Invalid decision");
    return { ...prior, gateApproved: true, status: "running" };
  }
  requireCondition(
    prior.status === "running" && (!p.requiresReview || prior.reviewPassed),
    "Task not ready"
  );
  if (event.action === "open_gate") {
    requireCondition(
      prior.gateRequired && !prior.gateApproved,
      "No gate required"
    );
    return { ...prior, status: "waiting_gate" };
  }
  requireCondition(
    canDispatchStage(
      p.requiresGate,
      prior.gateApproved,
      prior.retries,
      maxRetries,
      true
    ),
    "Dispatch denied"
  );
  if (event.action === "emit_handoff") {
    requireCondition(
      p.stage === "handoff" && prior.reviewPassed,
      "Premature handoff"
    );
    return { ...prior, status: "completed" };
  }
  requireCondition(p.stage !== "handoff", "Expected handoff");
  if (event.action === "record_review") {
    requireCondition(
      p.stage === "review" &&
        prior.headSha === event.headSha &&
        ["approved", "changes_requested"].includes(event.verdict),
      "Invalid review"
    );
    return advance(
      event.verdict === "approved" ? "success" : "changes_requested",
      event.headSha,
      event.verdict === "approved"
    );
  }
  requireCondition(
    event.action === "dispatch_stage" &&
      event.headSha.trim() &&
      (event.headSha === prior.headSha ||
        (p.stage === "implement" && event.result === "success")),
    "Invalid dispatch evidence"
  );
  const expected =
    p.stage === "review" && event.result !== "failure"
      ? event.result === "changes_requested"
        ? "changes_requested"
        : "approved"
      : undefined;
  requireCondition(
    event.verdict === expected &&
      ["failure", "success", "answered", "changes_requested"].includes(
        event.result
      ),
    "Invalid worker outcome"
  );
  return advance(event.result, event.headSha, event.verdict === "approved");
};

const project = (
  machine: Machine,
  prior: State | undefined,
  event: RuntimeEvent,
  taskId: string,
  seq: number,
  key: string
) => {
  const s = transition(machine, prior, event);
  const worker =
    event.action === "init"
      ? event.worker
      : s.stage === "end"
        ? "foreman"
        : policy(machine, s.stage).worker;
  const facts = [
    [
      "run_task",
      taskId,
      s.stage,
      worker,
      s.headSha,
      s.retries,
      machine.maxRetries,
      s.status,
    ],
    ["run_generation", taskId, seq],
    [
      "trace_step",
      seq,
      key,
      taskId,
      event.action,
      s.stage,
      s.status,
      s.headSha,
      s.retries,
      s.gateRequired,
      s.gateApproved,
      s.reviewPassed,
    ],
    ["trace_event", seq, JSON.stringify({ taskId, key, event })],
  ];
  if (event.action === "approve_gate") {
    facts.push([
      "gate_approval",
      taskId,
      event.gateName,
      event.headSha,
      event.decision,
    ]);
  }
  if (
    (event.action === "record_review" || event.action === "dispatch_stage") &&
    event.verdict
  ) {
    facts.push(["review_verdict", taskId, event.headSha, event.verdict]);
  }
  if (
    event.action === "dispatch_stage" ||
    event.action === "open_gate" ||
    event.action === "emit_handoff"
  ) {
    facts.push([
      event.action === "dispatch_stage" && event.result === "failure"
        ? "act_failed"
        : "act_done",
      key,
      event.action,
      taskId,
    ]);
  }
  return { state: s, facts };
};

export const transitionFacts = (...args: Parameters<typeof project>) => [
  "fact",
  ...project(...args).facts.map(quoteFactTuple),
];

export const policyTuple = (p: FactoryStagePolicy) => [
  "stage_policy",
  p.stage,
  p.requiresGate,
  p.gateName,
  p.requiresReview,
  p.routes.success,
];

const projection = (database: LogicDatabase) => {
  const tuples = new Map<string, Map<string, unknown[]>>();
  const add = ([name, ...values]: unknown[]) => {
    requireCondition(typeof name === "string", "Expected relation name");
    const rows = tuples.get(name) ?? new Map<string, unknown[]>();
    const width = name === "gate_approval" || name === "review_verdict" ? 2 : 1;
    rows.set(JSON.stringify(values.slice(0, width)), values);
    tuples.set(name, rows);
  };
  const check = () => {
    for (const name of [
      "stage_policy",
      "trace_step",
      "trace_event",
      "run_task",
      "run_generation",
      "gate_approval",
      "review_verdict",
      "act_done",
      "act_failed",
    ]) {
      const rows = tuples.get(name);
      const persisted = database.facts.get(name);
      requireCondition(
        (rows?.size ?? 0) === (persisted?.size ?? 0) &&
          [...(rows?.values() ?? [])].every((tuple) => persisted?.has(tuple)),
        `Inconsistent ${name} projection`
      );
    }
  };
  return { add, check };
};

export const loadHistory = async (database: LogicDatabase) => {
  const rows = (await query(database, [
    "trace_step",
    "?seq",
    "?key",
    "?taskId",
    "?action",
    "?stage",
    "?status",
    "?headSha",
    "?retries",
    "?gateRequired",
    "?gateApproved",
    "?reviewPassed",
  ])) as readonly (State &
    Omit<FactoryTraceEntry, "state"> & { key: string })[];
  const trace: FactoryTraceEntry[] = [];
  const tasks = new Map<string, FactoryTraceEntry>();
  const keys = new Map<string, number>();
  for (const { seq, key, taskId, action, ...state } of [...rows].sort(
    (a, b) => a.seq - b.seq
  )) {
    const entry = { seq, action, taskId, state };
    tasks.set(taskId, entry);
    keys.set(key, seq);
    trace.push(entry);
  }
  return { trace, tasks, keys };
};

export const machineRevision = (machine: Machine) =>
  digest(["factory:2", machine.maxRetries, machine.policies]);

export const loadMachine = async (database: LogicDatabase) => {
  if (!database.relations.has("trace_policy")) {
    return;
  }
  const rows = (await query(database, [
    "trace_policy",
    "?revision",
    "?machine",
  ])) as readonly { readonly revision: string; readonly machine: string }[];
  const [row] = rows;
  requireCondition(row && rows.length === 1, "Missing pinned Factory policy");
  const machine = JSON.parse(row.machine) as Machine;
  requireCondition(
    machineRevision(machine) === row.revision &&
      Number.isSafeInteger(machine.maxRetries) &&
      machine.maxRetries > 0 &&
      isDeepStrictEqual(validatePolicies(machine.policies), machine.policies),
    "Invalid Factory policy"
  );
  return machine;
};

// Replay inputs independently of trace_step. Freeze each allowed edge in the Lion
// certificate including its sequence, task, policy revision and exact source state.
const replay = async (
  database: LogicDatabase,
  machine: Machine,
  trace: readonly FactoryTraceEntry[]
) => {
  const { keys, trace: actual } = await loadHistory(database);
  requireCondition(
    isDeepStrictEqual(trace, actual),
    "Trace differs from journal"
  );
  const events = (await query(database, [
    "trace_event",
    "?seq",
    "?event",
  ])) as readonly { readonly seq: number; readonly event: string }[];
  requireCondition(
    events.length === trace.length,
    "Missing transition evidence"
  );
  const bySeq = new Map(events.map((e) => [e.seq, e.event]));
  const states = new Map<string, State>();
  const revision = machineRevision(machine);
  const expectedFacts = projection(database);
  machine.policies.map(policyTuple).forEach(expectedFacts.add);
  const expected = trace.map(({ taskId, seq, action }, i) => {
    const data = bySeq.get(i);
    requireCondition(seq === i && data, "Trace gap");
    const stored = JSON.parse(data) as {
      taskId: string;
      key: string;
      event: RuntimeEvent;
    };
    const { event, key } = stored;
    requireCondition(
      event.action === action &&
        stored.taskId === taskId &&
        keys.get(key) === seq,
      "Wrong action or delivery"
    );
    const { state, facts } = project(
      machine,
      states.get(taskId),
      event,
      taskId,
      seq,
      key
    );
    facts.forEach(expectedFacts.add);
    states.set(taskId, state);
    return { seq, taskId, state, revision, event, key };
  });
  expectedFacts.check();
  const edges = new Map<string, unknown[]>();
  for (let i = 1; i < expected.length; i += 1) {
    const label = trace[i]?.action;
    requireCondition(label, "Missing action");
    const alternatives = edges.get(label) ?? [];
    alternatives.push([
      "and",
      ["value/equals?", "s", ["quote", expected[i - 1]]],
      ["value/equals?", "s2", ["quote", expected[i]]],
    ]);
    edges.set(label, alternatives);
  }
  const actions = Object.fromEntries(
    [...edges].map(([name, choices]) => [
      name,
      ["lambda", ["s", "s2"], ["or", ...choices]],
    ])
  );
  const concrete = trace.map(({ action, ...entry }, i) => ({
    ...(i === 0 ? {} : { action }),
    state: {
      ...entry,
      revision,
      event: expected[i]?.event,
      key: expected[i]?.key,
    },
  }));
  const program = [
    "proof/prove",
    {
      actions,
      mode: "trace",
      stuttering: false,
      trace: ["quote", concrete],
      init: ["lambda", ["s"], ["value/equals?", "s", ["quote", expected[0]]]],
      invariant: [
        "lambda",
        ["s"],
        ["value/equals?", ["object/get", "s", "revision"], ["quote", revision]],
      ],
    },
  ];
  return {
    program,
    completed: [...states.values()].every((s) => s.status === "completed"),
  };
};

export const rejectedTrace = () => ({
  report: {
    proved: false,
    kernelValid: false,
    proof: null,
    steps: 0,
    completed: false,
    matchedActions: [],
  },
});

export const verifyFactoryRunTrace = async (params: {
  readonly database: LogicDatabase;
  readonly keyPair?: SigningKeyPair;
  readonly maxRetriesBound: number;
  readonly policyRevision?: string;
  readonly traceEntries: readonly FactoryTraceEntry[];
}): Promise<{
  readonly report: TraceConformanceReport;
  readonly envelope?: ProofEnvelope;
}> => {
  const rejected = rejectedTrace();
  const { database, traceEntries, keyPair } = params;
  const start = database.revision;
  if (traceEntries.length < 2) {
    return rejected;
  }
  let checked: Awaited<ReturnType<typeof replay>>;
  try {
    const machine = await loadMachine(database);
    if (
      !machine ||
      machine.maxRetries !== params.maxRetriesBound ||
      (params.policyRevision !== undefined &&
        machineRevision(machine) !== params.policyRevision)
    ) {
      return rejected;
    }
    checked = await replay(database, machine, traceEntries);
  } catch {
    return rejected;
  }
  const res = (await evalLion(checked.program)) as TraceConformanceReport;
  const labels = traceEntries.slice(1).map((e) => e.action);
  if (
    database.revision !== start ||
    res.proved !== true ||
    res.steps !== labels.length ||
    !isDeepStrictEqual(labels, res.matchedActions) ||
    !verifyProof(res.proof)
  ) {
    return rejected;
  }
  const report = {
    kernelValid: true,
    proved: true,
    proof: res.proof,
    matchedActions: labels,
    steps: labels.length,
    completed: checked.completed,
  };
  if (!keyPair) {
    return { report };
  }
  const envelope = await Effect.runPromise(
    createProofEnvelope({
      database,
      issuer: "@lionlang/factory",
      keyPair,
      meta: { claim: "factory/trace-conformance/v2", verified: true },
      proof: res.proof,
      query: ["proof/trace", "factory-runtime"],
      result: report,
    })
  );
  return database.revision === start ? { report, envelope } : rejected;
};
