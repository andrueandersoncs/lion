/**
 * Declarative Lion JSON workflow combinators (phase, parallel, pipeline, agent) and compositional parametrized bidirectional workflow optics (Para(Optic)) with keyed immutable JSON parameter spaces, JournaledDatabase/tool_output_spill residual references, backward coplay counterexample routing, composable reparametrization 2-cells, and explicit bounded external feedback-loop drivers in outer @lionlang/agent (0 @lionlang/core LOC).
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { omitUndefined } from "./context-helpers.ts";
import type { AgentHost, SubagentInvokeRequest } from "./runtime.ts";
import {
  clampOpticFeedbackIterations,
  isOpticCoplayCheaperThanFullReplay,
  shouldRouteOpticCoplay,
  shouldUseSpillResidualRef,
} from "./workflow-optics-kernel.ts";

export interface WorkflowAgentStepSpec {
  readonly allowedTools?: readonly string[] | undefined;
  readonly blockedTools?: readonly string[] | undefined;
  readonly id?: string | undefined;
  readonly inputs?: Readonly<Record<string, unknown>> | undefined;
  readonly instructions?: string | undefined;
  readonly kind: "agent";
  readonly maxSteps?: number | undefined;
  readonly name?: string | undefined;
  readonly returnSchema?: unknown;
  readonly task: string;
  readonly workspaceMode?: "inherit" | "worktree" | undefined;
}

export interface WorkflowPhaseStepSpec {
  readonly kind: "phase";
  readonly name: string;
  readonly returnSchema?: unknown;
  readonly step: WorkflowStepSpec;
}

export interface WorkflowParallelStepSpec {
  readonly kind: "parallel";
  readonly maxConcurrency?: number | undefined;
  readonly returnSchema?: unknown;
  readonly steps: readonly WorkflowStepSpec[];
}

export interface WorkflowPipelineStepSpec {
  readonly kind: "pipeline";
  readonly returnSchema?: unknown;
  readonly steps: readonly WorkflowStepSpec[];
}

export interface DeclarativeWorkflowResult {
  readonly children?: readonly DeclarativeWorkflowResult[] | undefined;
  readonly error?: string | undefined;
  readonly kind: "agent" | "parallel" | "phase" | "pipeline";
  readonly ok: boolean;
  readonly output: unknown;
  readonly phaseName?: string | undefined;
  readonly schemaValid: boolean;
}

export interface WorkflowOpticResidualRef {
  readonly inlinePayload?: unknown;
  readonly journalRevision: number;
  readonly payloadChars: number;
  readonly spillId?: string | undefined;
  readonly stageId: string;
  readonly storedInSpill: boolean;
}

export interface WorkflowReparametrization2Cell {
  readonly backward: (
    outerParams: WorkflowParamRecord,
    innerParamUpdate: WorkflowParamRecord
  ) => WorkflowParamRecord;
  readonly forward: (outerParams: WorkflowParamRecord) => WorkflowParamRecord;
  readonly id: string;
}

export interface WorkflowCoplaySignal {
  readonly counterexample?: unknown;
  readonly error?: string | undefined;
  readonly failedStageId?: string | undefined;
  readonly failedStageIndex?: number | undefined;
  readonly feedback?: unknown;
  readonly kind: "counterexample" | "feedback" | "schema-violation";
  readonly sourceStageId: string;
}

export interface WorkflowCoplayContext {
  readonly host: AgentHost;
  readonly input: unknown;
  readonly params: WorkflowParamRecord;
  readonly residual: WorkflowOpticResidualRef;
  readonly resolveResidual: () => unknown;
  readonly result: DeclarativeWorkflowResult;
}

export interface WorkflowCoplayOutput {
  readonly inputFeedback?: WorkflowCoplaySignal | undefined;
  readonly paramUpdate?: WorkflowParamRecord | undefined;
  readonly recoveryOutput?: unknown;
  readonly repaired?: boolean | undefined;
}

export interface WorkflowOpticLeafSpec {
  readonly coplay?: WorkflowCoplayHandler | undefined;
  readonly id: string;
  readonly inlineResidualMaxChars?: number | undefined;
  readonly kind: "optic";
  readonly maxCoplayDepth?: number | undefined;
  readonly params?: WorkflowParamRecord | undefined;
  readonly play: WorkflowStepSpec;
  readonly reparametrizations?:
    | readonly WorkflowReparametrization2Cell[]
    | undefined;
  readonly returnSchema?: unknown;
  readonly routeCoplayOnSuccess?: boolean | undefined;
  readonly stageCostEstimate?: number | undefined;
}

export interface WorkflowOpticSeqSpec {
  readonly id?: string | undefined;
  readonly inlineResidualMaxChars?: number | undefined;
  readonly kind: "optic-seq";
  readonly maxCoplayDepth?: number | undefined;
  readonly params?: WorkflowParamRecord | undefined;
  readonly reparametrizations?:
    | readonly WorkflowReparametrization2Cell[]
    | undefined;
  readonly returnSchema?: unknown;
  readonly routeCoplayOnSuccess?: boolean | undefined;
  readonly stageCostEstimate?: number | undefined;
  readonly stages: readonly WorkflowOpticNode[];
}

export interface WorkflowOpticParSpec {
  readonly id?: string | undefined;
  readonly inlineResidualMaxChars?: number | undefined;
  readonly kind: "optic-par";
  readonly maxConcurrency?: number | undefined;
  readonly maxCoplayDepth?: number | undefined;
  readonly params?: WorkflowParamRecord | undefined;
  readonly reparametrizations?:
    | readonly WorkflowReparametrization2Cell[]
    | undefined;
  readonly returnSchema?: unknown;
  readonly routeCoplayOnSuccess?: boolean | undefined;
  readonly stageCostEstimate?: number | undefined;
  readonly stages: readonly WorkflowOpticNode[];
}

export interface WorkflowOpticCoplayTraceEntry {
  readonly depth: number;
  readonly inputFeedback?: WorkflowCoplaySignal | undefined;
  readonly paramUpdate: WorkflowParamRecord;
  readonly residual: WorkflowOpticResidualRef;
  readonly signal: WorkflowCoplaySignal;
  readonly stageId: string;
}

export interface WorkflowOpticRunOptions {
  readonly downstreamSignal?: WorkflowCoplaySignal | undefined;
  readonly initialInput?: unknown;
  readonly inlineResidualMaxChars?: number | undefined;
  readonly maxCoplayDepth?: number | undefined;
  readonly params?: WorkflowParamRecord | undefined;
  readonly stageCostEstimate?: number | undefined;
}

export interface WorkflowOpticResult {
  readonly children?: readonly WorkflowOpticResult[] | undefined;
  readonly coplaySavingsVerified?: boolean | undefined;
  readonly coplayTrace: readonly WorkflowOpticCoplayTraceEntry[];
  readonly error?: string | undefined;
  readonly failedStageIndex?: number | undefined;
  readonly id: string;
  readonly inputFeedback?: WorkflowCoplaySignal | undefined;
  readonly kind: "optic" | "optic-par" | "optic-seq";
  readonly ok: boolean;
  readonly output: unknown;
  readonly paramUpdate: WorkflowParamRecord;
  readonly residuals: readonly WorkflowOpticResidualRef[];
  readonly resolvedParams: WorkflowParamRecord;
  readonly schemaValid: boolean;
}

export interface WorkflowOpticFeedbackLoopOptions {
  readonly accept?: ((result: WorkflowOpticResult) => boolean) | undefined;
  readonly hardCap?: number | undefined;
  readonly initialInput?: unknown;
  readonly initialParams?: WorkflowParamRecord | undefined;
  readonly inlineResidualMaxChars?: number | undefined;
  readonly maxCoplayDepth?: number | undefined;
  readonly maxIterations?: number | undefined;
  readonly stageCostEstimate?: number | undefined;
  readonly updateParameters?: (
    currentParams: WorkflowParamRecord,
    paramUpdate: WorkflowParamRecord,
    result: WorkflowOpticResult
  ) => Promise<WorkflowParamRecord> | WorkflowParamRecord;
}

export interface WorkflowOpticFeedbackLoopResult {
  readonly converged: boolean;
  readonly finalParams: WorkflowParamRecord;
  readonly history: readonly WorkflowOpticResult[];
  readonly iterations: number;
  readonly lastResult: WorkflowOpticResult;
}

interface OpticInheritedConfig {
  readonly inlineResidualMaxChars: number;
  readonly maxCoplayDepth: number;
  readonly stageCostEstimate: number;
}

interface OpticPlayFrame {
  readonly childFrames?: readonly OpticPlayFrame[] | undefined;
  readonly config: OpticInheritedConfig;
  readonly effectiveParams: WorkflowParamRecord;
  readonly error?: string | undefined;
  readonly failedStageIndex?: number | undefined;
  readonly id: string;
  readonly input: unknown;
  readonly intermediateParams: readonly WorkflowParamRecord[];
  readonly kind: "optic" | "optic-par" | "optic-seq";
  readonly leafResult?: DeclarativeWorkflowResult | undefined;
  readonly node: WorkflowOpticNode;
  readonly ok: boolean;
  readonly output: unknown;
  readonly residual?: WorkflowOpticResidualRef | undefined;
  readonly schemaValid: boolean;
}

interface OpticCoplayPassResult {
  readonly childResults?: readonly WorkflowOpticResult[] | undefined;
  readonly coplaySavingsVerified?: boolean | undefined;
  readonly coplayTrace: readonly WorkflowOpticCoplayTraceEntry[];
  readonly errorOverride?: string | undefined;
  readonly inputFeedback?: WorkflowCoplaySignal | undefined;
  readonly okOverride?: boolean | undefined;
  readonly outputOverride?: unknown;
  readonly paramUpdate: WorkflowParamRecord;
  readonly stagesVisited: number;
}

export type WorkflowStepSpec =
  | WorkflowAgentStepSpec
  | WorkflowParallelStepSpec
  | WorkflowPhaseStepSpec
  | WorkflowPipelineStepSpec;

export type WorkflowParamRecord = Readonly<Record<string, unknown>>;

export type WorkflowCoplayHandler = (
  ctx: WorkflowCoplayContext,
  signal: WorkflowCoplaySignal
) => Promise<WorkflowCoplayOutput> | WorkflowCoplayOutput;

export type WorkflowOpticNode =
  | WorkflowOpticLeafSpec
  | WorkflowOpticParSpec
  | WorkflowOpticSeqSpec;

export const DEFAULT_OPTIC_INLINE_RESIDUAL_MAX_CHARS: number = 512;

export const DEFAULT_OPTIC_MAX_COPLAY_DEPTH: number = 32;

export const DEFAULT_OPTIC_STAGE_COST_ESTIMATE: number = 100;

const OPTIC_SPILL_COUNTER_STATE: { next: number } = { next: 0 };

/** Constructs a declarative agent workflow leaf node. */
export const agentStep = (
  config: Omit<WorkflowAgentStepSpec, "kind">
): WorkflowAgentStepSpec => ({ ...config, kind: "agent" });

/** Constructs a named declarative phase workflow combinator with optional Lion returnSchema check. */
export const phase = (
  name: string,
  step: WorkflowStepSpec,
  returnSchema?: unknown
): WorkflowPhaseStepSpec => ({ kind: "phase", name, returnSchema, step });

/** Constructs a declarative bounded-concurrency parallel fan-out workflow combinator. */
export const parallel = (
  steps: readonly WorkflowStepSpec[],
  options: {
    readonly maxConcurrency?: number | undefined;
    readonly returnSchema?: unknown;
  } = {}
): WorkflowParallelStepSpec => ({
  kind: "parallel",
  maxConcurrency: options.maxConcurrency,
  returnSchema: options.returnSchema,
  steps,
});

/** Constructs a declarative sequential pipeline workflow combinator threading each stage's output into the next stage's inputs. */
export const pipeline = (
  steps: readonly WorkflowStepSpec[],
  returnSchema?: unknown
): WorkflowPipelineStepSpec => ({ kind: "pipeline", returnSchema, steps });

/** Evaluates a Lion schema/fits? check over a workflow step output using safeStdlib (0 @lionlang/core extensions). */
export const checkWorkflowReturnSchema = (
  value: unknown,
  returnSchema: unknown
): { readonly error?: string; readonly valid: boolean } => {
  if (returnSchema === undefined) {
    return { valid: true };
  }
  try {
    const fits = Effect.runSync(
      run(["schema/fits?", quoteData(value), returnSchema], safeStdlib)
    );
    if (fits === true) {
      return { valid: true };
    }
    return {
      error: "Workflow output failed returnSchema validation.",
      valid: false,
    };
  } catch (schemaErr) {
    return {
      error: schemaErr instanceof Error ? schemaErr.message : String(schemaErr),
      valid: false,
    };
  }
};

/** Executes a declarative Lion JSON workflow tree (agent, phase, parallel, pipeline) over an AgentHost with fail-fast propagation and Lion returnSchema checks. */
export const runDeclarativeWorkflow = async (
  host: AgentHost,
  spec: WorkflowStepSpec,
  previousOutput?: unknown
): Promise<DeclarativeWorkflowResult> => {
  if (spec.kind === "agent") {
    const mergedInputs =
      previousOutput === undefined
        ? spec.inputs
        : { ...(spec.inputs ?? {}), previous: previousOutput };
    const req = {
      ...omitUndefined({
        allowedTools: spec.allowedTools,
        blockedTools: spec.blockedTools,
        inputs: mergedInputs,
        instructions: spec.instructions,
        maxSteps: spec.maxSteps,
        name: spec.name ?? spec.id,
        returnSchema: spec.returnSchema,
        workspaceMode: spec.workspaceMode,
      }),
      task: spec.task,
    } as SubagentInvokeRequest;
    const res = await host.invokeSubagent(req);
    const outVal = res.parsed === undefined ? res.answer : res.parsed;
    const schemaCheck = checkWorkflowReturnSchema(outVal, spec.returnSchema);
    return {
      error: res.ok ? schemaCheck.error : (res.error ?? "subagent failed"),
      kind: "agent",
      ok: res.ok && schemaCheck.valid,
      output: outVal,
      schemaValid: schemaCheck.valid,
    };
  }
  if (spec.kind === "phase") {
    const inner = await runDeclarativeWorkflow(host, spec.step, previousOutput);
    const schemaCheck = inner.ok
      ? checkWorkflowReturnSchema(inner.output, spec.returnSchema)
      : { error: inner.error, valid: false };
    return {
      children: [inner],
      error: inner.error ?? schemaCheck.error,
      kind: "phase",
      ok: inner.ok && schemaCheck.valid,
      output: inner.output,
      phaseName: spec.name,
      schemaValid: inner.schemaValid && schemaCheck.valid,
    };
  }
  if (spec.kind === "parallel") {
    const limit = Math.max(1, Math.floor(spec.maxConcurrency ?? 4));
    const children = [] as DeclarativeWorkflowResult[];
    let idx = 0;
    while (idx < spec.steps.length) {
      const chunk = spec.steps.slice(idx, idx + limit);
      const batchResults = await Promise.all(
        chunk.map((s) => runDeclarativeWorkflow(host, s, previousOutput))
      );
      for (const br of batchResults) {
        children.push(br);
      }
      idx += limit;
    }
    const allOk = children.every((c) => c.ok);
    const outputs = children.map((c) => c.output);
    const firstErr = children.find((c) => !c.ok)?.error;
    const schemaCheck = allOk
      ? checkWorkflowReturnSchema(outputs, spec.returnSchema)
      : { error: firstErr, valid: false };
    return {
      children,
      error: firstErr ?? schemaCheck.error,
      kind: "parallel",
      ok: allOk && schemaCheck.valid,
      output: outputs,
      schemaValid: schemaCheck.valid,
    };
  }
  const children = [] as DeclarativeWorkflowResult[];
  let current: unknown = previousOutput;
  let pipeOk = true;
  let pipeErr: string | undefined;
  for (const step of spec.steps) {
    const res = await runDeclarativeWorkflow(host, step, current);
    children.push(res);
    current = res.output;
    if (!res.ok) {
      pipeOk = false;
      pipeErr = res.error ?? "pipeline stage failed";
      break;
    }
  }
  const schemaCheck = pipeOk
    ? checkWorkflowReturnSchema(current, spec.returnSchema)
    : { error: pipeErr, valid: false };
  return {
    children,
    error: pipeErr ?? schemaCheck.error,
    kind: "pipeline",
    ok: pipeOk && schemaCheck.valid,
    output: current,
    schemaValid: schemaCheck.valid,
  };
};

/** Produces a frozen, canonically sorted keyed JSON parameter record (omitting undefined values) so Para(Optic) parameter composition is commutative by key lookup. */
export const canonicalizeParamRecord = (
  params?: WorkflowParamRecord
): WorkflowParamRecord => {
  const out = {} as Record<string, unknown>;
  if (params !== undefined) {
    const keys = Object.keys(params).sort((a: string, b: string) =>
      a.localeCompare(b)
    );
    for (const key of keys) {
      const val = params[key];
      if (val !== undefined) {
        out[key] = val;
      }
    }
  }
  return Object.freeze(out);
};

/** Merges two keyed immutable JSON parameter records into a single canonically ordered record (strictly commutative on disjoint keys; right wins on collisions). */
export const mergeParamRecords = (
  left?: WorkflowParamRecord,
  right?: WorkflowParamRecord
): WorkflowParamRecord => {
  const merged = {} as Record<string, unknown>;
  if (left !== undefined) {
    for (const key of Object.keys(left)) {
      const val = left[key];
      if (val !== undefined) {
        merged[key] = val;
      }
    }
  }
  if (right !== undefined) {
    for (const key of Object.keys(right)) {
      const val = right[key];
      if (val !== undefined) {
        merged[key] = val;
      }
    }
  }
  return canonicalizeParamRecord(merged);
};

/** Constructs the identity reparametrization 2-cell id : M -> M in Para(Optic). */
export const identityReparametrization = (
  id = "id"
): WorkflowReparametrization2Cell => ({
  backward: (
    _outerParams: WorkflowParamRecord,
    innerParamUpdate: WorkflowParamRecord
  ) => canonicalizeParamRecord(innerParamUpdate),
  forward: (outerParams: WorkflowParamRecord) =>
    canonicalizeParamRecord(outerParams),
  id,
});

/** Constructs a canonicalized Para(Optic) reparametrization 2-cell (forward parameter map and backward reverse-mode parameter pullback). */
export const reparametrization2Cell = (
  config: WorkflowReparametrization2Cell
): WorkflowReparametrization2Cell => ({
  backward: (
    outerParams: WorkflowParamRecord,
    innerParamUpdate: WorkflowParamRecord
  ) =>
    canonicalizeParamRecord(
      config.backward(
        canonicalizeParamRecord(outerParams),
        canonicalizeParamRecord(innerParamUpdate)
      )
    ),
  forward: (outerParams: WorkflowParamRecord) =>
    canonicalizeParamRecord(
      config.forward(canonicalizeParamRecord(outerParams))
    ),
  id: config.id,
});

/** Composes two Para(Optic) reparametrization 2-cells outer : P0 -> P1 and inner : P1 -> P2 into (inner o outer) : P0 -> P2 obeying reverse-mode chain-rule pullback. */
export const composeReparametrizations = (
  outer: WorkflowReparametrization2Cell,
  inner: WorkflowReparametrization2Cell
): WorkflowReparametrization2Cell => ({
  backward: (
    outerParams: WorkflowParamRecord,
    innerParamUpdate: WorkflowParamRecord
  ) => {
    const c0 = canonicalizeParamRecord(outerParams);
    const p1 = canonicalizeParamRecord(outer.forward(c0));
    const dp1 = canonicalizeParamRecord(
      inner.backward(p1, canonicalizeParamRecord(innerParamUpdate))
    );
    return canonicalizeParamRecord(outer.backward(c0, dp1));
  },
  forward: (outerParams: WorkflowParamRecord) =>
    canonicalizeParamRecord(
      inner.forward(
        canonicalizeParamRecord(
          outer.forward(canonicalizeParamRecord(outerParams))
        )
      )
    ),
  id: `${outer.id};${inner.id}`,
});

/** Applies a Para(Optic) reparametrization 2-cell r : M' -> M to any workflow optic node so reparametrize(reparametrize(phi, r2), r1) = reparametrize(phi, composeReparametrizations(r1, r2)). */
export const reparametrizeWorkflowOptic = (
  optic: WorkflowOpticNode,
  cell: WorkflowReparametrization2Cell
): WorkflowOpticNode => {
  const wrapped = reparametrization2Cell(cell);
  const existing = optic.reparametrizations ?? [];
  return { ...optic, reparametrizations: [wrapped, ...existing] };
};

const applyReparametrizationsForward = (
  initialParams: WorkflowParamRecord,
  cells: readonly WorkflowReparametrization2Cell[]
): {
  readonly effectiveParams: WorkflowParamRecord;
  readonly intermediateParams: readonly WorkflowParamRecord[];
} => {
  const intermediateParams = [] as WorkflowParamRecord[];
  let current: WorkflowParamRecord = canonicalizeParamRecord(initialParams);
  for (const cell of cells) {
    intermediateParams.push(current);
    current = canonicalizeParamRecord(cell.forward(current));
  }
  return { effectiveParams: current, intermediateParams };
};

const applyReparametrizationsBackward = (
  intermediateParams: readonly WorkflowParamRecord[],
  cells: readonly WorkflowReparametrization2Cell[],
  innerUpdate: WorkflowParamRecord
): WorkflowParamRecord => {
  let current: WorkflowParamRecord = canonicalizeParamRecord(innerUpdate);
  let idx = cells.length - 1;
  while (idx >= 0) {
    const cell = cells[idx];
    const outerAtIdx = intermediateParams[idx] ?? canonicalizeParamRecord();
    if (cell !== undefined) {
      current = canonicalizeParamRecord(cell.backward(outerAtIdx, current));
    }
    idx -= 1;
  }
  return current;
};

const serializeResidualPayload = (payload: unknown): string => {
  try {
    const raw = JSON.stringify(payload);
    return raw ?? "null";
  } catch (_err) {
    return String(payload);
  }
};

/** Records a forward optic residual as a JournaledDatabase / tool_output_spill sequence reference whenever payload size exceeds inlineMaxChars (gated by verified kernel shouldUseSpillResidualRef) to avoid linear payload duplication in memory. */
export const recordOpticResidualRef = (
  host: AgentHost,
  stageId: string,
  payload: unknown,
  inlineMaxChars: number = DEFAULT_OPTIC_INLINE_RESIDUAL_MAX_CHARS
): WorkflowOpticResidualRef => {
  const serialized = serializeResidualPayload(payload);
  const payloadChars = serialized.length;
  const mustSpill = shouldUseSpillResidualRef(payloadChars, inlineMaxChars);
  const hasSpillRelation =
    host.journal.database.relations.has("tool_output_spill");
  if (mustSpill && hasSpillRelation) {
    OPTIC_SPILL_COUNTER_STATE["next"] = OPTIC_SPILL_COUNTER_STATE.next + 1;
    const spillId = `optic-res:${stageId}:${host.journal.revision}:${OPTIC_SPILL_COUNTER_STATE.next}`;
    Effect.runSync(
      host.journal.commit([
        "fact",
        [
          "tool_output_spill",
          quoteData(spillId),
          quoteData(`optic-residual:${stageId}`),
          payloadChars,
          quoteData(serialized),
        ],
      ])
    );
    return {
      journalRevision: host.journal.revision,
      payloadChars,
      spillId,
      stageId,
      storedInSpill: true,
    };
  }
  return {
    inlinePayload: payload,
    journalRevision: host.journal.revision,
    payloadChars,
    stageId,
    storedInSpill: false,
  };
};

/** Lazily resolves a recorded forward optic residual payload from JournaledDatabase tool_output_spill (if spilled) or inline payload. */
export const resolveOpticResidualPayload = (
  host: AgentHost,
  ref: WorkflowOpticResidualRef
): unknown => {
  if (!ref.storedInSpill || ref.spillId === undefined) {
    return ref.inlinePayload;
  }
  const rows = Effect.runSync(
    host.journal.read([
      "query",
      [
        "tool_output_spill",
        quoteData(ref.spillId),
        "?_tool",
        "?_chars",
        "?content",
      ],
      { limit: 1 },
    ])
  ) as readonly { readonly content?: string }[];
  const raw = rows[0]?.content;
  if (typeof raw !== "string") {
    return undefined;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch (_parseErr) {
    return raw;
  }
};

/** Lifts a declarative WorkflowStepSpec into a parametrized bidirectional Para(Optic) workflow optic pairing forward play with backward coplay counterexample/feedback routing and keyed immutable parameters. */
export const workflowOptic = (
  config: Omit<WorkflowOpticLeafSpec, "kind">
): WorkflowOpticLeafSpec => ({
  ...config,
  kind: "optic",
  ...(config.params === undefined
    ? {}
    : { params: canonicalizeParamRecord(config.params) }),
});

/** Sequentially composes workflow optics (f ; g ; ...) in Para(Optic), threading forward outputs and journal residual references and routing backward coplay counterexamples in reverse stage order. */
export const composeWorkflowOptics = (
  stages: readonly WorkflowOpticNode[],
  options: Omit<WorkflowOpticSeqSpec, "kind" | "stages"> = {}
): WorkflowOpticSeqSpec => ({
  ...options,
  kind: "optic-seq",
  stages,
  ...(options.params === undefined
    ? {}
    : { params: canonicalizeParamRecord(options.params) }),
});

/** Tensor-composes workflow optics in parallel (f (x) g) with bounded concurrency and commutative keyed parameter merging. */
export const parallelWorkflowOptics = (
  stages: readonly WorkflowOpticNode[],
  options: Omit<WorkflowOpticParSpec, "kind" | "stages"> = {}
): WorkflowOpticParSpec => ({
  ...options,
  kind: "optic-par",
  stages,
  ...(options.params === undefined
    ? {}
    : { params: canonicalizeParamRecord(options.params) }),
});

const injectParamsIntoWorkflowStep = (
  spec: WorkflowStepSpec,
  params: WorkflowParamRecord
): WorkflowStepSpec => {
  if (Object.keys(params).length === 0) {
    return spec;
  }
  if (spec.kind === "agent") {
    return { ...spec, inputs: mergeParamRecords(params, spec.inputs) };
  }
  if (spec.kind === "phase") {
    return { ...spec, step: injectParamsIntoWorkflowStep(spec.step, params) };
  }
  return {
    ...spec,
    steps: spec.steps.map((s) => injectParamsIntoWorkflowStep(s, params)),
  };
};

const collectFrameResiduals = (
  frame: OpticPlayFrame
): readonly WorkflowOpticResidualRef[] => {
  const out = [] as WorkflowOpticResidualRef[];
  if (frame.residual !== undefined) {
    out.push(frame.residual);
  }
  if (frame.childFrames !== undefined) {
    for (const child of frame.childFrames) {
      for (const r of collectFrameResiduals(child)) {
        out.push(r);
      }
    }
  }
  return out;
};

const estimateResidualOverheadCost = (
  residuals: readonly WorkflowOpticResidualRef[]
): number => {
  let total = 0;
  for (const r of residuals) {
    total += r.storedInSpill ? 1 : Math.max(1, Math.ceil(r.payloadChars / 64));
  }
  return total;
};

const playOpticNode = async (
  host: AgentHost,
  node: WorkflowOpticNode,
  input: unknown,
  incomingParams: WorkflowParamRecord,
  inherited: OpticInheritedConfig
): Promise<OpticPlayFrame> => {
  const config = {
    inlineResidualMaxChars:
      node.inlineResidualMaxChars ?? inherited.inlineResidualMaxChars,
    maxCoplayDepth: node.maxCoplayDepth ?? inherited.maxCoplayDepth,
    stageCostEstimate: node.stageCostEstimate ?? inherited.stageCostEstimate,
  };
  const outerParams = mergeParamRecords(node.params, incomingParams);
  const reparam = applyReparametrizationsForward(
    outerParams,
    node.reparametrizations ?? []
  );
  const effectiveParams = reparam.effectiveParams;
  const intermediateParams = reparam.intermediateParams;
  if (node.kind === "optic") {
    const stepWithParams = injectParamsIntoWorkflowStep(
      node.play,
      effectiveParams
    );
    const playRes = await runDeclarativeWorkflow(host, stepWithParams, input);
    const schemaCheck = playRes.ok
      ? checkWorkflowReturnSchema(playRes.output, node.returnSchema)
      : { error: playRes.error, valid: false };
    const ok = playRes.ok && schemaCheck.valid;
    const schemaValid = playRes.schemaValid && schemaCheck.valid;
    const error = playRes.error ?? schemaCheck.error;
    const residual = recordOpticResidualRef(
      host,
      node.id,
      { input, output: playRes.output, params: effectiveParams },
      config.inlineResidualMaxChars
    );
    return {
      config,
      effectiveParams,
      error,
      id: node.id,
      input,
      intermediateParams,
      kind: "optic",
      leafResult: playRes,
      node,
      ok,
      output: playRes.output,
      residual,
      schemaValid,
    };
  }
  if (node.kind === "optic-seq") {
    const childFrames = [] as OpticPlayFrame[];
    let currentInput: unknown = input;
    let seqOk = true;
    let seqSchemaValid = true;
    let seqErr: string | undefined;
    let failedIdx: number | undefined;
    let idx = 0;
    while (idx < node.stages.length) {
      const stage = node.stages[idx];
      if (stage !== undefined) {
        const cf = await playOpticNode(
          host,
          stage,
          currentInput,
          effectiveParams,
          config
        );
        childFrames.push(cf);
        currentInput = cf.output;
        if (!cf.ok) {
          seqOk = false;
          seqSchemaValid = cf.schemaValid;
          seqErr = cf.error ?? "optic sequence stage failed";
          failedIdx = idx;
          break;
        }
      }
      idx += 1;
    }
    const schemaCheck = seqOk
      ? checkWorkflowReturnSchema(currentInput, node.returnSchema)
      : { error: seqErr, valid: seqSchemaValid };
    const finalOk = seqOk && schemaCheck.valid;
    const finalFailedIdx =
      failedIdx === undefined
        ? !finalOk && childFrames.length > 0
          ? childFrames.length - 1
          : undefined
        : failedIdx;
    return {
      childFrames,
      config,
      effectiveParams,
      error: seqErr ?? schemaCheck.error,
      failedStageIndex: finalFailedIdx,
      id: node.id ?? "optic-seq",
      input,
      intermediateParams,
      kind: "optic-seq",
      node,
      ok: finalOk,
      output: currentInput,
      schemaValid: seqSchemaValid && schemaCheck.valid,
    };
  }
  const limit = Math.max(1, Math.floor(node.maxConcurrency ?? 4));
  const childFrames = [] as OpticPlayFrame[];
  let idx = 0;
  while (idx < node.stages.length) {
    const chunk = node.stages.slice(idx, idx + limit);
    const batch = await Promise.all(
      chunk.map((s) => playOpticNode(host, s, input, effectiveParams, config))
    );
    for (const bf of batch) {
      childFrames.push(bf);
    }
    idx += limit;
  }
  const allOk = childFrames.every((c) => c.ok);
  const outputs = childFrames.map((c) => c.output);
  const firstErr = childFrames.find((c) => !c.ok)?.error;
  const schemaCheck = allOk
    ? checkWorkflowReturnSchema(outputs, node.returnSchema)
    : { error: firstErr, valid: false };
  return {
    childFrames,
    config,
    effectiveParams,
    error: firstErr ?? schemaCheck.error,
    id: node.id ?? "optic-par",
    input,
    intermediateParams,
    kind: "optic-par",
    node,
    ok: allOk && schemaCheck.valid,
    output: outputs,
    schemaValid: schemaCheck.valid,
  };
};

const buildOpticResultFromFrame = (
  frame: OpticPlayFrame,
  back?: OpticCoplayPassResult
): WorkflowOpticResult => {
  const defaultChildren =
    frame.childFrames === undefined
      ? undefined
      : frame.childFrames.map((cf) => buildOpticResultFromFrame(cf));
  const finalOk = back?.okOverride ?? frame.ok;
  const finalOutput =
    back !== undefined && back.outputOverride !== undefined
      ? back.outputOverride
      : frame.output;
  const finalError = finalOk ? undefined : (back?.errorOverride ?? frame.error);
  return {
    children: back?.childResults ?? defaultChildren,
    coplaySavingsVerified: back?.coplaySavingsVerified,
    coplayTrace: back?.coplayTrace ?? [],
    error: finalError,
    failedStageIndex: frame.failedStageIndex,
    id: frame.id,
    inputFeedback: back?.inputFeedback,
    kind: frame.kind,
    ok: finalOk,
    output: finalOutput,
    paramUpdate: back?.paramUpdate ?? canonicalizeParamRecord(),
    resolvedParams: frame.effectiveParams,
    residuals: collectFrameResiduals(frame),
    schemaValid: frame.schemaValid,
  };
};

const coplayOpticNode = async (
  host: AgentHost,
  frame: OpticPlayFrame,
  signal: WorkflowCoplaySignal,
  depth: number,
  forceRouteOnSuccess: boolean
): Promise<OpticCoplayPassResult> => {
  const node = frame.node;
  const reparams = node.reparametrizations ?? [];
  if (node.kind === "optic") {
    const residual = frame.residual;
    const leafResult = frame.leafResult;
    const routeOnSuccess =
      forceRouteOnSuccess || node.routeCoplayOnSuccess === true;
    const canRoute = shouldRouteOpticCoplay(
      node.coplay !== undefined,
      routeOnSuccess,
      frame.ok,
      depth,
      frame.config.maxCoplayDepth
    );
    if (
      !canRoute ||
      node.coplay === undefined ||
      residual === undefined ||
      leafResult === undefined
    ) {
      return {
        coplayTrace: [],
        inputFeedback: signal,
        paramUpdate: canonicalizeParamRecord(),
        stagesVisited: 1,
      };
    }
    const coplayCtx = {
      host,
      input: frame.input,
      params: frame.effectiveParams,
      residual,
      resolveResidual: () => resolveOpticResidualPayload(host, residual),
      result: leafResult,
    };
    const coplayOut = await node.coplay(coplayCtx, signal);
    const pulledUpdate = applyReparametrizationsBackward(
      frame.intermediateParams,
      reparams,
      canonicalizeParamRecord(coplayOut.paramUpdate)
    );
    const traceEntry = {
      depth,
      inputFeedback: coplayOut.inputFeedback,
      paramUpdate: pulledUpdate,
      residual,
      signal,
      stageId: node.id,
    };
    let okOverride: boolean | undefined;
    let outputOverride: unknown;
    let errorOverride: string | undefined;
    if (coplayOut.repaired === true && coplayOut.recoveryOutput !== undefined) {
      const recoveryCheck = checkWorkflowReturnSchema(
        coplayOut.recoveryOutput,
        node.returnSchema
      );
      if (recoveryCheck.valid) {
        okOverride = true;
        outputOverride = coplayOut.recoveryOutput;
      } else {
        errorOverride = recoveryCheck.error;
      }
    }
    return {
      coplayTrace: [traceEntry],
      errorOverride,
      inputFeedback: coplayOut.inputFeedback,
      okOverride,
      outputOverride,
      paramUpdate: pulledUpdate,
      stagesVisited: 1,
    };
  }
  if (node.kind === "optic-seq") {
    const childFrames = frame.childFrames ?? [];
    const childResults = childFrames.map((cf) => buildOpticResultFromFrame(cf));
    const coplayTrace = [] as WorkflowOpticCoplayTraceEntry[];
    let accParamUpdate: WorkflowParamRecord = canonicalizeParamRecord();
    let currentSignal: WorkflowCoplaySignal | undefined = signal;
    let visited = 0;
    const startIdx =
      frame.failedStageIndex === undefined
        ? childFrames.length - 1
        : frame.failedStageIndex;
    let idx = startIdx;
    while (idx >= 0 && currentSignal !== undefined) {
      const cf = childFrames[idx];
      if (cf !== undefined) {
        const childBack = await coplayOpticNode(
          host,
          cf,
          currentSignal,
          depth + visited,
          true
        );
        childResults[idx] = buildOpticResultFromFrame(cf, childBack);
        for (const te of childBack.coplayTrace) {
          coplayTrace.push(te);
        }
        accParamUpdate = mergeParamRecords(
          accParamUpdate,
          childBack.paramUpdate
        );
        currentSignal = childBack.inputFeedback;
        visited += childBack.stagesVisited;
      }
      idx -= 1;
    }
    const pulledUpdate = applyReparametrizationsBackward(
      frame.intermediateParams,
      reparams,
      accParamUpdate
    );
    let savingsVerified: boolean | undefined;
    if (frame.failedStageIndex !== undefined && node.stages.length >= 2) {
      const residuals = collectFrameResiduals(frame);
      const residualCost = estimateResidualOverheadCost(residuals);
      savingsVerified = isOpticCoplayCheaperThanFullReplay(
        node.stages.length,
        frame.failedStageIndex + 1,
        frame.config.stageCostEstimate,
        residualCost
      );
    }
    return {
      childResults,
      coplaySavingsVerified: savingsVerified,
      coplayTrace,
      inputFeedback: currentSignal,
      paramUpdate: pulledUpdate,
      stagesVisited: visited,
    };
  }
  const childFrames = frame.childFrames ?? [];
  const childResults = childFrames.map((cf) => buildOpticResultFromFrame(cf));
  const coplayTrace = [] as WorkflowOpticCoplayTraceEntry[];
  let accParamUpdate: WorkflowParamRecord = canonicalizeParamRecord();
  let firstInputFeedback: WorkflowCoplaySignal | undefined;
  let visited = 0;
  let idx = 0;
  while (idx < childFrames.length) {
    const cf = childFrames[idx];
    if (
      cf !== undefined &&
      (forceRouteOnSuccess || !cf.ok || node.routeCoplayOnSuccess === true)
    ) {
      const childBack = await coplayOpticNode(
        host,
        cf,
        signal,
        depth,
        forceRouteOnSuccess || node.routeCoplayOnSuccess === true
      );
      childResults[idx] = buildOpticResultFromFrame(cf, childBack);
      for (const te of childBack.coplayTrace) {
        coplayTrace.push(te);
      }
      accParamUpdate = mergeParamRecords(accParamUpdate, childBack.paramUpdate);
      if (
        firstInputFeedback === undefined &&
        childBack.inputFeedback !== undefined
      ) {
        firstInputFeedback = childBack.inputFeedback;
      }
      visited += childBack.stagesVisited;
    }
    idx += 1;
  }
  const pulledUpdate = applyReparametrizationsBackward(
    frame.intermediateParams,
    reparams,
    accParamUpdate
  );
  return {
    childResults,
    coplayTrace,
    inputFeedback: firstInputFeedback,
    paramUpdate: pulledUpdate,
    stagesVisited: visited,
  };
};

/** Executes a compositional Para(Optic) workflow optic over an AgentHost: runs forward play with keyed immutable parameters and journal/spill residual references, checks returnSchema, and routes backward coplay counterexamples/feedback through reparametrization 2-cells. */
export const runWorkflowOptic = async (
  host: AgentHost,
  optic: WorkflowOpticNode,
  options: WorkflowOpticRunOptions = {}
): Promise<WorkflowOpticResult> => {
  const inherited = {
    inlineResidualMaxChars:
      options.inlineResidualMaxChars ?? DEFAULT_OPTIC_INLINE_RESIDUAL_MAX_CHARS,
    maxCoplayDepth: options.maxCoplayDepth ?? DEFAULT_OPTIC_MAX_COPLAY_DEPTH,
    stageCostEstimate:
      options.stageCostEstimate ?? DEFAULT_OPTIC_STAGE_COST_ESTIMATE,
  };
  const frame = await playOpticNode(
    host,
    optic,
    options.initialInput,
    canonicalizeParamRecord(options.params),
    inherited
  );
  let rootSignal: WorkflowCoplaySignal | undefined = options.downstreamSignal;
  const hasExternalSignal = rootSignal !== undefined;
  if (rootSignal === undefined && !frame.ok) {
    rootSignal = {
      counterexample: frame.output,
      error: frame.error,
      failedStageId: frame.id,
      failedStageIndex: frame.failedStageIndex,
      kind: frame.schemaValid ? "counterexample" : "schema-violation",
      sourceStageId: frame.id,
    };
  }
  if (rootSignal === undefined && optic.routeCoplayOnSuccess === true) {
    rootSignal = {
      feedback: frame.output,
      kind: "feedback",
      sourceStageId: frame.id,
    };
  }
  if (rootSignal === undefined) {
    return buildOpticResultFromFrame(frame);
  }
  const back = await coplayOpticNode(
    host,
    frame,
    rootSignal,
    0,
    hasExternalSignal || optic.routeCoplayOnSuccess === true
  );
  return buildOpticResultFromFrame(frame, back);
};

/** Explicit external closed-loop dynamical driver around a Para(Optic) workflow optic (resolving Capucci et al. Section 4 caveat that Para(Optic) has no internal feedback loop) bounded strictly by verified kernel clampOpticFeedbackIterations. */
export const runWorkflowOpticFeedbackLoop = async (
  host: AgentHost,
  optic: WorkflowOpticNode,
  options: WorkflowOpticFeedbackLoopOptions = {}
): Promise<WorkflowOpticFeedbackLoopResult> => {
  const maxIters = clampOpticFeedbackIterations(
    Math.floor(options.maxIterations ?? 4),
    Math.floor(options.hardCap ?? 16)
  );
  let currentParams: WorkflowParamRecord = canonicalizeParamRecord(
    options.initialParams
  );
  const history = [] as WorkflowOpticResult[];
  let converged = false;
  let iter = 0;
  while (iter < maxIters) {
    const res = await runWorkflowOptic(host, optic, {
      initialInput: options.initialInput,
      inlineResidualMaxChars: options.inlineResidualMaxChars,
      maxCoplayDepth: options.maxCoplayDepth,
      params: currentParams,
      stageCostEstimate: options.stageCostEstimate,
    });
    history.push(res);
    const accepted =
      res.ok && (options.accept === undefined || options.accept(res));
    if (accepted) {
      converged = true;
      break;
    }
    if (options.updateParameters === undefined) {
      currentParams = mergeParamRecords(currentParams, res.paramUpdate);
    } else {
      currentParams = canonicalizeParamRecord(
        await options.updateParameters(currentParams, res.paramUpdate, res)
      );
    }
    iter += 1;
  }
  const lastResult = history[history.length - 1];
  return {
    converged,
    finalParams: currentParams,
    history,
    iterations: history.length,
    lastResult: lastResult as WorkflowOpticResult,
  };
};

/** Creates ready-to-spread outer-package Lion bindings under workflow/* (workflow/agent, workflow/phase, workflow/parallel, workflow/pipeline, workflow/run, workflow/optic, workflow/composeOptics, workflow/parallelOptics, workflow/reparametrize, workflow/runOptic, workflow/runOpticLoop). */
export const makeWorkflowBindings = (
  host: AgentHost,
  namespace = "workflow"
): Record<string, unknown> => ({
  [`${namespace}/agent`]: agentStep,
  [`${namespace}/phase`]: phase,
  [`${namespace}/parallel`]: parallel,
  [`${namespace}/pipeline`]: pipeline,
  [`${namespace}/run`]: (spec: WorkflowStepSpec, initialInput?: unknown) =>
    runDeclarativeWorkflow(host, spec, initialInput),
  [`${namespace}/optic`]: workflowOptic,
  [`${namespace}/composeOptics`]: composeWorkflowOptics,
  [`${namespace}/parallelOptics`]: parallelWorkflowOptics,
  [`${namespace}/reparametrize`]: reparametrizeWorkflowOptic,
  [`${namespace}/runOptic`]: (
    optic: WorkflowOpticNode,
    options?: WorkflowOpticRunOptions
  ) => runWorkflowOptic(host, optic, options),
  [`${namespace}/runOpticLoop`]: (
    optic: WorkflowOpticNode,
    options?: WorkflowOpticFeedbackLoopOptions
  ) => runWorkflowOpticFeedbackLoop(host, optic, options),
});
