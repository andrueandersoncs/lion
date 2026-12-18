/**
 * Kernel-checked `invSafe` trace conformance proof certificates built directly on
 * `@lionlang/core`'s `checkSafety`, `verifyProof`, `canonicalSortedJson`, and `sha256Hex`.
 *
 * Non-tautological safety invariant: `prop` contains ONLY state digests whose concrete
 * step satisfies strict temporal ordering, revision binding, per-state Factory safety
 * invariants, and exact pinned policy replay (`spec.policy` bound to `revision`). Any
 * missing policy, unpinned policy, or violating step is excluded from `prop`, causing
 * `checkSafety` and `verifyProof` to reject the trace as unsafe.
 */

import {
  canonicalSortedJson,
  checkSafety,
  type FinSys,
  type ProofCert,
  type ProofClaim,
  sha256Hex,
  verifyProof,
} from "@lionlang/core";
import { digest } from "./plan-world.ts";
import {
  canDispatchStage,
  resolveNextStage,
  type StageRoutes,
} from "./runtime-kernel.ts";

export interface TraceStagePolicy {
  readonly gateName: string | null;
  readonly requiresGate: boolean;
  readonly requiresReview: boolean;
  readonly routes: StageRoutes;
  readonly stage: string;
}

export interface TracePolicySpec {
  readonly maxRetries: number;
  readonly policies: readonly TraceStagePolicy[];
}

export interface TraceProofCertificate {
  readonly cert: { readonly inv: readonly string[]; readonly tag: "inv" };
  readonly kind: "trace";
  readonly matchedActions: readonly string[];
  readonly revision: string;
  readonly spec: {
    readonly policy: TracePolicySpec;
    readonly trace: readonly ["quote", readonly unknown[]];
  };
  readonly stateDigests: readonly string[];
  readonly steps: number;
}

interface ConcreteTaskState {
  readonly gateApproved: boolean;
  readonly gateRequired: boolean;
  readonly headSha: string;
  readonly retries: number;
  readonly reviewPassed: boolean;
  readonly stage: string;
  readonly status: "completed" | "failed" | "running" | "waiting_gate";
}

interface ConcreteTraceEnvelope {
  readonly event?: {
    readonly action?: string;
    readonly decision?: string;
    readonly gateName?: string;
    readonly headSha?: string;
    readonly result?: string;
    readonly stage?: string;
    readonly verdict?: string;
    readonly worker?: string;
  };
  readonly key?: string;
  readonly revision?: string;
  readonly seq?: number;
  readonly state?: ConcreteTaskState;
  readonly taskId?: string;
}

const VALID_STATUSES = new Set([
  "completed",
  "failed",
  "running",
  "waiting_gate",
]);
const VALID_RESULTS = new Set([
  "answered",
  "changes_requested",
  "failure",
  "success",
]);
const VALID_VERDICTS = new Set(["approved", "changes_requested"]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const parseTaskState = (v: unknown): ConcreteTaskState | null => {
  if (
    !isRecord(v) ||
    typeof v.gateApproved !== "boolean" ||
    typeof v.gateRequired !== "boolean" ||
    typeof v.headSha !== "string" ||
    v.headSha.trim().length === 0 ||
    typeof v.retries !== "number" ||
    !Number.isSafeInteger(v.retries) ||
    v.retries < 0 ||
    typeof v.reviewPassed !== "boolean" ||
    typeof v.stage !== "string" ||
    v.stage.length === 0 ||
    typeof v.status !== "string" ||
    !VALID_STATUSES.has(v.status)
  ) {
    return null;
  }
  return v as unknown as ConcreteTaskState;
};

const hasAllowedKeys = (
  v: unknown,
  allowed: ReadonlySet<string>
): v is Record<string, unknown> =>
  isRecord(v) && Object.keys(v).every((k) => allowed.has(k));

const ALLOWED_STAGE_ROUTES_KEYS = new Set([
  "answered",
  "changes_requested",
  "failure",
  "revise",
  "success",
]);
const ALLOWED_STAGE_POLICY_KEYS = new Set([
  "gateName",
  "requiresGate",
  "requiresReview",
  "routes",
  "stage",
  "worker",
]);
const ALLOWED_POLICY_SPEC_KEYS = new Set(["maxRetries", "policies"]);

const isValidStageRoutes = (routes: unknown): routes is StageRoutes =>
  hasAllowedKeys(routes, ALLOWED_STAGE_ROUTES_KEYS) &&
  typeof routes.success === "string" &&
  routes.success.length > 0 &&
  typeof routes.failure === "string" &&
  routes.failure.length > 0 &&
  typeof routes.changes_requested === "string" &&
  typeof routes.revise === "string" &&
  typeof routes.answered === "string";

const isString = (x: unknown): x is string => typeof x === "string";

const denseEvery = <T>(
  arr: unknown,
  pred: (x: unknown) => x is T
): arr is readonly T[] => {
  if (!Array.isArray(arr)) {
    return false;
  }
  for (let i = 0; i < arr.length; i += 1) {
    if (!(i in arr && pred(arr[i]))) {
      return false;
    }
  }
  return true;
};

const isAny = (_: unknown): _ is unknown => true;
const isDenseArray = (arr: unknown): arr is readonly unknown[] =>
  denseEvery(arr, isAny);

const ALLOWED_PROOF_KEYS = new Set([
  "cert",
  "kind",
  "matchedActions",
  "revision",
  "spec",
  "stateDigests",
  "steps",
]);
const ALLOWED_SPEC_KEYS = new Set(["policy", "trace"]);
const ALLOWED_CERT_KEYS = new Set(["inv", "tag"]);

const isValidStagePolicy = (entry: unknown): entry is TraceStagePolicy =>
  hasAllowedKeys(entry, ALLOWED_STAGE_POLICY_KEYS) &&
  typeof entry.stage === "string" &&
  entry.stage.length > 0 &&
  (entry.gateName === null || typeof entry.gateName === "string") &&
  typeof entry.requiresGate === "boolean" &&
  typeof entry.requiresReview === "boolean" &&
  isValidStageRoutes(entry.routes);

const isValidPolicySpec = (
  policy: unknown,
  revision: string
): policy is TracePolicySpec =>
  hasAllowedKeys(policy, ALLOWED_POLICY_SPEC_KEYS) &&
  typeof policy.maxRetries === "number" &&
  Number.isSafeInteger(policy.maxRetries) &&
  policy.maxRetries > 0 &&
  Array.isArray(policy.policies) &&
  policy.policies.length > 0 &&
  denseEvery(policy.policies, isValidStagePolicy) &&
  digest(["factory:2", policy.maxRetries, policy.policies]) === revision;

const replayPolicyTransition = (
  policy: TracePolicySpec,
  prior: ConcreteTaskState | undefined,
  event: NonNullable<ConcreteTraceEnvelope["event"]>
): ConcreteTaskState | null => {
  const findStage = (stage: string) =>
    policy.policies.find((p) => p.stage === stage);
  if (event.action === "init") {
    const p = event.stage === "triage" ? findStage("triage") : undefined;
    if (
      prior !== undefined ||
      !p ||
      typeof event.headSha !== "string" ||
      !event.headSha.trim() ||
      typeof event.worker !== "string" ||
      !event.worker.trim()
    ) {
      return null;
    }
    return {
      gateApproved: false,
      gateRequired: p.requiresGate,
      headSha: event.headSha,
      retries: 0,
      reviewPassed: false,
      stage: "triage",
      status: "running",
    };
  }
  const p = prior ? findStage(prior.stage) : undefined;
  if (!(prior && p)) {
    return null;
  }
  if (event.action === "retry_reset") {
    return prior.status === "failed" && prior.retries === policy.maxRetries
      ? { ...prior, gateApproved: false, retries: 0, status: "running" }
      : null;
  }
  const advance = (
    result: string,
    headSha: string,
    approved: boolean
  ): ConcreteTaskState | null => {
    const stage = resolveNextStage(p.routes, result);
    const retries =
      prior.retries +
      Number(["failure", "changes_requested", "revise"].includes(result));
    const complete = stage === "end";
    const next = complete ? undefined : findStage(stage);
    if (!(complete || next) || (complete && result !== "answered")) {
      return null;
    }
    const reviewPassed =
      approved ||
      Boolean(
        next?.requiresReview && prior.reviewPassed && prior.headSha === headSha
      );
    if (next?.requiresReview && !reviewPassed) {
      return null;
    }
    return {
      gateApproved: false,
      gateRequired: next?.requiresGate ?? false,
      headSha,
      retries,
      reviewPassed,
      stage,
      status: complete
        ? "completed"
        : retries >= policy.maxRetries
          ? "failed"
          : "running",
    };
  };
  if (event.action === "approve_gate") {
    if (
      prior.status !== "waiting_gate" ||
      !p.requiresGate ||
      p.gateName !== event.gateName ||
      event.headSha !== prior.headSha
    ) {
      return null;
    }
    if (event.decision === "revise") {
      return advance("revise", prior.headSha, false);
    }
    return event.decision === "approved"
      ? { ...prior, gateApproved: true, status: "running" }
      : null;
  }
  if (prior.status !== "running" || (p.requiresReview && !prior.reviewPassed)) {
    return null;
  }
  if (event.action === "open_gate") {
    return prior.gateRequired && !prior.gateApproved
      ? { ...prior, status: "waiting_gate" }
      : null;
  }
  if (
    !canDispatchStage(
      p.requiresGate,
      prior.gateApproved,
      prior.retries,
      policy.maxRetries,
      true
    )
  ) {
    return null;
  }
  if (event.action === "emit_handoff") {
    return p.stage === "handoff" && prior.reviewPassed
      ? { ...prior, status: "completed" }
      : null;
  }
  if (p.stage === "handoff") {
    return null;
  }
  if (event.action === "record_review") {
    if (
      p.stage !== "review" ||
      prior.headSha !== event.headSha ||
      typeof event.verdict !== "string" ||
      !VALID_VERDICTS.has(event.verdict)
    ) {
      return null;
    }
    return advance(
      event.verdict === "approved" ? "success" : "changes_requested",
      event.headSha,
      event.verdict === "approved"
    );
  }
  if (
    event.action !== "dispatch_stage" ||
    typeof event.headSha !== "string" ||
    !event.headSha.trim() ||
    (event.headSha !== prior.headSha &&
      !(p.stage === "implement" && event.result === "success"))
  ) {
    return null;
  }
  const expectedVerdict =
    p.stage === "review" && event.result !== "failure"
      ? event.result === "changes_requested"
        ? "changes_requested"
        : "approved"
      : undefined;
  return event.verdict === expectedVerdict &&
    typeof event.result === "string" &&
    VALID_RESULTS.has(event.result)
    ? advance(event.result, event.headSha, event.verdict === "approved")
    : null;
};

/** Evaluates non-tautological Factory safety + pinned policy transition conformance for every trace step. */
const evaluateTraceSafety = (
  concrete: readonly { readonly action?: string; readonly state?: unknown }[],
  matchedActions: readonly string[],
  revision: string,
  policy?: TracePolicySpec
): readonly boolean[] => {
  if (policy === undefined || !isValidPolicySpec(policy, revision)) {
    return concrete.map(() => false);
  }
  const taskStates = new Map<string, ConcreteTaskState>();
  const safeMask: boolean[] = [];
  let prevSeq = -1;

  for (let i = 0; i < concrete.length; i += 1) {
    const raw = concrete[i];
    if (!isRecord(raw?.state)) {
      safeMask.push(false);
      continue;
    }
    const env = raw.state as ConcreteTraceEnvelope;
    const curState = parseTaskState(env.state);
    const ev = env.event;
    const validEnvelope =
      curState !== null &&
      typeof env.seq === "number" &&
      Number.isSafeInteger(env.seq) &&
      env.seq > prevSeq &&
      env.revision === revision &&
      typeof env.taskId === "string" &&
      env.taskId.length > 0 &&
      isRecord(ev) &&
      typeof ev.action === "string" &&
      (i === 0
        ? ev.action === "init"
        : ev.action === matchedActions[i - 1] &&
          raw.action === matchedActions[i - 1]);
    if (!validEnvelope) {
      safeMask.push(false);
      continue;
    }
    const stateSafe =
      (curState.status !== "completed" ||
        (curState.stage === "end" && ev.result === "answered") ||
        (curState.stage === "handoff" && curState.reviewPassed)) &&
      (curState.status !== "waiting_gate" ||
        (curState.gateRequired && !curState.gateApproved));
    if (!stateSafe) {
      safeMask.push(false);
      continue;
    }
    const prior = taskStates.get(env.taskId as string);
    const expected = replayPolicyTransition(policy, prior, ev);
    const stepOk =
      expected !== null &&
      canonicalSortedJson(expected) === canonicalSortedJson(curState);
    if (stepOk) {
      prevSeq = env.seq as number;
      taskStates.set(env.taskId as string, curState);
    }
    safeMask.push(stepOk);
  }
  return safeMask;
};

const computeTraceDigests = (
  concrete: readonly { readonly action?: string; readonly state?: unknown }[],
  revision: string
): readonly string[] => {
  const digests: string[] = [];
  for (let idx = 0; idx < concrete.length; idx += 1) {
    const entry = concrete[idx];
    const prevDigest = idx === 0 ? null : (digests[idx - 1] as string);
    digests.push(
      sha256Hex(
        canonicalSortedJson({
          action: entry?.action ?? null,
          index: idx,
          prevDigest,
          revision,
          state: entry?.state,
        })
      )
    );
  }
  return digests;
};

const buildTraceFinSys = (
  stateDigests: readonly string[],
  safeMask: readonly boolean[]
): { readonly prop: ReadonlySet<string>; readonly sys: FinSys } => {
  const step = new Map<string, Set<string>>();
  const prop = new Set<string>();
  for (let i = 0; i < stateDigests.length; i += 1) {
    const cur = stateDigests[i] as string;
    const next = stateDigests[i + 1] ?? cur;
    const existing = step.get(cur) ?? new Set<string>();
    existing.add(next);
    step.set(cur, existing);
    if (safeMask[i] === true) {
      prop.add(cur);
    }
  }
  return {
    prop,
    sys: {
      init: new Set(stateDigests.length > 0 ? [stateDigests[0] as string] : []),
      states: stateDigests,
      step,
    },
  };
};

/** Constructs a kernel-checked `invSafe` proof certificate binding every concrete trace step to non-tautological safety invariants. */
export const buildTraceProof = (params: {
  readonly concrete: readonly {
    readonly action?: string;
    readonly state: unknown;
  }[];
  readonly matchedActions: readonly string[];
  readonly policy?: TracePolicySpec;
  readonly revision: string;
}): TraceProofCertificate | null => {
  if (
    params.policy === undefined ||
    !isDenseArray(params.concrete) ||
    params.concrete.length < 2 ||
    !isRecord(params.concrete[0]) ||
    !Object.keys(params.concrete[0]).every((k) => k === "state") ||
    params.concrete[0].action !== undefined ||
    params.matchedActions.length !== params.concrete.length - 1
  ) {
    return null;
  }
  const stateDigests = computeTraceDigests(params.concrete, params.revision);
  if (new Set(stateDigests).size !== stateDigests.length) {
    return null;
  }
  const safeMask = evaluateTraceSafety(
    params.concrete,
    params.matchedActions,
    params.revision,
    params.policy
  );
  const { sys, prop } = buildTraceFinSys(stateDigests, safeMask);
  const checked = checkSafety(sys, prop);
  if (checked.status !== "safe" || checked.cert.tag !== "inv") {
    return null;
  }
  const claim: ProofClaim = { prop, sys, tag: "invSafe" };
  if (!verifyProof(checked.cert, claim).ok) {
    return null;
  }
  return {
    cert: { inv: [...checked.cert.inv], tag: "inv" },
    kind: "trace",
    matchedActions: [...params.matchedActions],
    revision: params.revision,
    spec: {
      policy: params.policy,
      trace: ["quote", params.concrete],
    },
    stateDigests,
    steps: params.matchedActions.length,
  };
};

/** Independently replays a `TraceProofCertificate` through non-tautological safety evaluation and `@lionlang/core`'s `verifyProof`. */
export const verifyTraceProof = (proof: unknown): boolean => {
  try {
    if (!hasAllowedKeys(proof, ALLOWED_PROOF_KEYS)) {
      return false;
    }
    const p = proof as Partial<TraceProofCertificate>;
    if (
      p.kind !== "trace" ||
      typeof p.revision !== "string" ||
      !denseEvery(p.matchedActions, isString) ||
      !denseEvery(p.stateDigests, isString) ||
      !hasAllowedKeys(p.spec, ALLOWED_SPEC_KEYS) ||
      p.spec.policy === undefined ||
      !isDenseArray(p.spec.trace) ||
      p.spec.trace.length !== 2 ||
      p.spec.trace[0] !== "quote" ||
      !isDenseArray(p.spec.trace[1]) ||
      !hasAllowedKeys(p.cert, ALLOWED_CERT_KEYS) ||
      p.cert.tag !== "inv" ||
      !denseEvery(p.cert.inv, isString)
    ) {
      return false;
    }
    const concrete = p.spec.trace[1] as readonly {
      readonly action?: string;
      readonly state?: unknown;
    }[];
    if (
      concrete.length < 2 ||
      concrete.length !== p.stateDigests.length ||
      p.matchedActions.length !== concrete.length - 1 ||
      p.steps !== p.matchedActions.length ||
      new Set(p.stateDigests).size !== p.stateDigests.length
    ) {
      return false;
    }
    const expectedDigests = computeTraceDigests(concrete, p.revision);
    for (let i = 0; i < concrete.length; i += 1) {
      const entry = concrete[i];
      if (!isRecord(entry)) {
        return false;
      }
      const keys = Object.keys(entry);
      const entryKeysOk =
        i === 0
          ? keys.every((k) => k === "state") && entry.action === undefined
          : keys.every((k) => k === "action" || k === "state") &&
            entry.action === p.matchedActions[i - 1];
      if (!entryKeysOk || expectedDigests[i] !== p.stateDigests[i]) {
        return false;
      }
    }
    const safeMask = evaluateTraceSafety(
      concrete,
      p.matchedActions,
      p.revision,
      p.spec.policy
    );
    const { sys, prop } = buildTraceFinSys(p.stateDigests, safeMask);
    const claim: ProofClaim = { prop, sys, tag: "invSafe" };
    const cert: ProofCert = { inv: new Set(p.cert.inv), tag: "inv" };
    return verifyProof(cert, claim).ok;
  } catch {
    return false;
  }
};
