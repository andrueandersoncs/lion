/**
 * Stage-2 typed workflow compiler and engine-owned fallback dispatcher: compiles k >= 3 diverse verified clean-pass traces into Lion JSON workflow graphs (EXECUTE, DECIDE, non-routing schema-checked GENERATE) gated by recurrence break-even R >= C / (a - r), validates bindings and DAG/routing invariants on compile and startup, and dispatches deterministically with automatic fallback to @lionlang/agent.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import type { JournaledDatabase } from "@lionlang/core/logic/journal";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  hasEnoughDiverseTraces,
  isValidWorkflowNodeRouting,
  meetsWorkflowRecurrenceBreakeven,
  shadowDecisionRouteIsLocal,
  shouldDispatchCompiledWorkflow,
  workflowHeldOutGateAllows,
  workflowOutputPassesFallbackGuard,
} from "./workflow-compiler-kernel.ts";

export interface WorkflowNode {
  readonly argsTemplate?: Readonly<Record<string, unknown>>;
  readonly branches?: Readonly<Record<string, string>>;
  readonly id: string;
  readonly kind: WorkflowNodeKind;
  readonly lionExpr?: unknown;
  readonly next?: string | null;
  readonly onFalse?: string | null;
  readonly onTrue?: string | null;
  readonly outputSchema?: unknown;
  readonly predicateExpr?: unknown;
  readonly promptTemplate?: string;
  readonly shadowJevLabel?: string;
  readonly tool?: string;
}

export interface CompiledWorkflowGraph {
  readonly agentRunCostMicroUsd: number;
  readonly compileCostMicroUsd: number;
  readonly entryNodeId: string;
  readonly id: string;
  readonly inputMatcherKeys?: readonly string[];
  readonly minBreakevenRuns: number;
  readonly nodes: readonly WorkflowNode[];
  readonly requiredBindings: readonly string[];
  readonly sourceRunIds: readonly string[];
  readonly taskFamily: string;
  readonly version: number;
  readonly workflowRunCostMicroUsd: number;
}

export interface WorkflowValidationResult {
  readonly errors: readonly string[];
  readonly missingBindings: readonly string[];
  readonly ok: boolean;
}

export interface WorkflowHeldOutCase {
  readonly expectedOutput?: unknown;
  readonly id: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly predicate?: (output: unknown) => boolean;
}

export interface WorkflowHeldOutSummary {
  readonly failedCaseIds: readonly string[];
  readonly passed: number;
  readonly passRate: number;
  readonly total: number;
}

export interface ShadowProxyLike {
  readonly decide: (input: string) => Effect.Effect<
    {
      readonly abstained?: boolean;
      readonly audited?: boolean;
      readonly demoted?: boolean;
      readonly graduated?: boolean;
      readonly label: string;
      readonly route?: string;
    },
    unknown
  >;
  readonly getStatus?: () => {
    readonly mode: string;
    readonly samples: number;
    readonly wilson: number;
  };
}

export interface ShadowDecideAdapterStats {
  readonly auditCalls: number;
  readonly demotions: number;
  readonly graduatedLocalCalls: number;
  readonly teacherCalls: number;
  readonly totalCalls: number;
}

export interface CompileWorkflowRequest {
  readonly agentRunCostMicroUsd: number;
  readonly availableBindings?: readonly string[];
  readonly compileCostMicroUsd: number;
  readonly expectedRuns: number;
  readonly graphOverride?: CompiledWorkflowGraph;
  readonly heldOutCases?: readonly WorkflowHeldOutCase[];
  readonly heldOutDeps?: {
    readonly executeTool?: (
      tool: string,
      args: Readonly<Record<string, unknown>>
    ) => Promise<unknown>;
    readonly generateText?: (
      prompt: string,
      state: Readonly<Record<string, unknown>>
    ) => Promise<unknown>;
    readonly shadowDecide?: (
      label: string,
      state: Readonly<Record<string, unknown>>
    ) => Promise<boolean>;
  };
  readonly heldOutMinPassRate?: number;
  readonly inputMatcherKeys?: readonly string[];
  readonly minTraces?: number;
  readonly requiredBindings?: readonly string[];
  readonly taskFamily: string;
  readonly traceRunIds?: readonly string[];
  readonly workflowId?: string;
  readonly workflowRunCostMicroUsd: number;
}

export interface CompileWorkflowResult {
  readonly compiled: boolean;
  readonly errors: readonly string[];
  readonly graph?: CompiledWorkflowGraph;
  readonly heldOut?: WorkflowHeldOutSummary;
  readonly minBreakevenRuns: number;
  readonly reason: string;
  readonly revision: number;
  readonly verifiedTraceCount: number;
  readonly workflowId?: string;
}

export interface WorkflowStepTrace {
  readonly kind: WorkflowNodeKind;
  readonly nodeId: string;
  readonly output: unknown;
}

export interface DispatchWorkflowRequest {
  readonly input: Readonly<Record<string, unknown>>;
  readonly invokeFallbackOnMiss?: boolean;
  readonly taskFamily: string;
  readonly workflowId?: string;
}

export interface HostDispatchWorkflowRequest {
  readonly availableBindings?: readonly string[];
  readonly generateText?: (
    prompt: string,
    state: Readonly<Record<string, unknown>>
  ) => Promise<unknown>;
  readonly input: Readonly<Record<string, unknown>>;
  readonly invokeFallbackOnMiss?: boolean;
  readonly shadowDecide?: (
    label: string,
    state: Readonly<Record<string, unknown>>
  ) => Promise<boolean>;
  readonly taskFamily: string;
  readonly workflowId?: string;
}

export interface DispatchWorkflowDeps {
  readonly availableBindings: readonly string[];
  readonly executeTool: (
    tool: string,
    args: Readonly<Record<string, unknown>>
  ) => Promise<unknown>;
  readonly fallbackAgent?: (
    input: Readonly<Record<string, unknown>>,
    reason: string
  ) => Promise<unknown>;
  readonly generateText?: (
    prompt: string,
    state: Readonly<Record<string, unknown>>
  ) => Promise<unknown>;
  readonly journal: JournaledDatabase;
  readonly shadowDecide?: (
    label: string,
    state: Readonly<Record<string, unknown>>
  ) => Promise<boolean>;
}

export interface DispatchWorkflowResult {
  readonly dispatched: boolean;
  readonly fallbackReason?: string;
  readonly fallbackResult?: unknown;
  readonly fallbackToAgent: boolean;
  readonly llmCalls: number;
  readonly output?: unknown;
  readonly stepsExecuted: number;
  readonly trace: readonly WorkflowStepTrace[];
  readonly workflowId?: string;
}

export type WorkflowNodeKind = "DECIDE" | "EXECUTE" | "GENERATE";

export const DEFAULT_HOST_WORKFLOW_BINDINGS: readonly string[] = [
  "fs-list",
  "fs-read",
  "fs-write",
  "lion-check",
  "lion-eval",
  "memory-commit",
  "shell-exec",
  "subagent-invoke",
];

const WORKFLOW_NODE_KIND_TO_RANK_TABLE: Readonly<Record<string, number>> = {
  DECIDE: 1,
  EXECUTE: 0,
  GENERATE: 2,
};

/** Maps workflow node kinds to verified kernel integer ranks: EXECUTE=0, DECIDE=1, GENERATE=2, unknown=-1. */
export const workflowNodeKindToRank = (kind: string): number =>
  WORKFLOW_NODE_KIND_TO_RANK_TABLE[kind] ?? -1;

/** Validates a CompiledWorkflowGraph on compile and startup: checks entry node, non-routing GENERATE invariant via verified kernel, edge target integrity, DAG acyclicity, and required tool/binding availability. */
export const validateWorkflowGraph = (
  graph: CompiledWorkflowGraph,
  availableBindings: readonly string[] | undefined = undefined
): WorkflowValidationResult => {
  const errors = [] as string[];
  const missingBindings = [] as string[];
  if (graph.nodes.length === 0) {
    errors.push("Workflow graph has zero nodes.");
  }
  const nodeMap = new Map<string, WorkflowNode>();
  for (const node of graph.nodes) {
    if (nodeMap.has(node.id)) {
      errors.push(`Duplicate workflow node id: ${node.id}`);
    }
    nodeMap.set(node.id, node);
    const rank = workflowNodeKindToRank(node.kind);
    const emitsRoute = !(
      node.onTrue === undefined &&
      node.onFalse === undefined &&
      node.branches === undefined
    );
    if (!isValidWorkflowNodeRouting(rank, emitsRoute)) {
      errors.push(
        `Workflow node ${node.id} (${node.kind}) violates routing invariant: GENERATE nodes cannot emit control-flow routes.`
      );
    }
  }
  if (graph.nodes.length > 0 && !nodeMap.has(graph.entryNodeId)) {
    errors.push(`Entry node not found: ${graph.entryNodeId}`);
  }
  for (const node of graph.nodes) {
    const targets = [] as string[];
    if (typeof node.next === "string" && node.next.length > 0) {
      targets.push(node.next);
    }
    if (typeof node.onTrue === "string" && node.onTrue.length > 0) {
      targets.push(node.onTrue);
    }
    if (typeof node.onFalse === "string" && node.onFalse.length > 0) {
      targets.push(node.onFalse);
    }
    for (const tgt of targets) {
      if (!nodeMap.has(tgt)) {
        errors.push(`Node ${node.id} references missing target node ${tgt}`);
      }
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  let hasCycle = false;
  const dfs = (id: string) => {
    if (visited.has(id)) {
      return;
    }
    if (visiting.has(id)) {
      hasCycle = true;
      return;
    }
    visiting.add(id);
    const cur = nodeMap.get(id);
    if (!(cur === undefined)) {
      if (typeof cur.next === "string") {
        dfs(cur.next);
      }
      if (typeof cur.onTrue === "string") {
        dfs(cur.onTrue);
      }
      if (typeof cur.onFalse === "string") {
        dfs(cur.onFalse);
      }
    }
    visiting.delete(id);
    return visited.add(id);
  };
  if (nodeMap.has(graph.entryNodeId)) {
    dfs(graph.entryNodeId);
  }
  if (hasCycle) {
    errors.push(
      "Workflow graph contains a cycle; compiled workflows must be acyclic DAGs."
    );
  }
  if (!(availableBindings === undefined) && Array.isArray(availableBindings)) {
    const availSet = new Set<string>(availableBindings);
    for (const req of graph.requiredBindings) {
      if (!availSet.has(req)) {
        missingBindings.push(req);
        errors.push(`Missing required workflow binding: ${req}`);
      }
    }
  }
  return { errors, missingBindings, ok: errors.length === 0 };
};

/** Compiles k >= 3 diverse verified clean-pass traces into a deterministic typed Lion JSON workflow graph gated by recurrence break-even R >= C / (a - r), validates bindings and non-routing invariants, and commits compiled_workflow to the journal. */
export const compileTracesToWorkflow = async (
  journal: JournaledDatabase,
  request: CompileWorkflowRequest
): Promise<CompileWorkflowResult> => {
  const minTraces = request.minTraces ?? 3;
  const savingsPerRun =
    request.agentRunCostMicroUsd - request.workflowRunCostMicroUsd;
  const minBreakevenRuns =
    savingsPerRun > 0 && request.compileCostMicroUsd >= 0
      ? Math.ceil(request.compileCostMicroUsd / savingsPerRun)
      : -1;
  const screenRows = Effect.runSync(
    journal.read([
      "query",
      ["trace_screening", "?run_id", "?outcome", "?contaminated", "?_e", "?_r"],
      { order: "run_id" },
    ])
  ) as readonly {
    readonly contaminated: boolean;
    readonly outcome: string;
    readonly run_id: string;
  }[];
  const cleanSet = new Set<string>();
  for (const row of screenRows) {
    if (row.outcome === "clean_pass" && !row.contaminated) {
      cleanSet.add(row.run_id);
    }
  }
  const candidateIds =
    request.traceRunIds === undefined
      ? Array.from(cleanSet)
      : request.traceRunIds;
  const verifiedUnique = [] as string[];
  const seenIds = new Set<string>();
  for (const rid of candidateIds) {
    if (!seenIds.has(rid) && cleanSet.has(rid)) {
      seenIds.add(rid);
      verifiedUnique.push(rid);
    }
  }
  if (!hasEnoughDiverseTraces(verifiedUnique.length, minTraces)) {
    return {
      compiled: false,
      errors: [
        `Need at least ${Math.max(3, minTraces)} diverse clean_pass traces; found ${verifiedUnique.length}.`,
      ],
      minBreakevenRuns,
      reason: "insufficient_diverse_traces",
      revision: journal.revision,
      verifiedTraceCount: verifiedUnique.length,
    };
  }
  if (
    !meetsWorkflowRecurrenceBreakeven(
      request.expectedRuns,
      request.compileCostMicroUsd,
      request.agentRunCostMicroUsd,
      request.workflowRunCostMicroUsd
    )
  ) {
    return {
      compiled: false,
      errors: [
        `Recurrence break-even not met: expectedRuns=${request.expectedRuns} < minBreakevenRuns=${minBreakevenRuns}`,
      ],
      minBreakevenRuns,
      reason: "below_recurrence_breakeven",
      revision: journal.revision,
      verifiedTraceCount: verifiedUnique.length,
    };
  }
  const wfId =
    request.workflowId ?? `wf:${request.taskFamily}:${verifiedUnique.length}`;
  let graph = request.graphOverride as CompiledWorkflowGraph | undefined;
  if (graph === undefined) {
    const firstRun = verifiedUnique[0] ?? "";
    const stepRows = Effect.runSync(
      journal.read([
        "query",
        [
          "trace_step",
          quoteData(firstRun),
          "?step_idx",
          "?role",
          "?tool",
          "?status",
          "?_c",
          "?_h",
          "?_s",
          "?_tok",
          "?_tier",
        ],
        { order: "step_idx" },
      ])
    ) as readonly {
      readonly role: string;
      readonly status: string;
      readonly step_idx: number;
      readonly tool: string;
    }[];
    const toolNames = [] as string[];
    for (const st of stepRows) {
      if (st.tool.length > 0 && st.status === "ok") {
        toolNames.push(st.tool);
      }
    }
    const nodes = [] as WorkflowNode[];
    const reqBindings = new Set<string>(request.requiredBindings ?? []);
    if (toolNames.length === 0) {
      nodes.push({
        id: "step_0",
        kind: "EXECUTE",
        lionExpr: ["+", 0, 0],
        next: null,
      });
    } else {
      for (let i = 0; i < toolNames.length; i += 1) {
        const tName = toolNames[i] ?? "";
        reqBindings.add(tName);
        nodes.push({
          id: `step_${i}`,
          kind: "EXECUTE",
          next: i + 1 < toolNames.length ? `step_${i + 1}` : null,
          tool: tName,
        });
      }
    }
    graph = {
      agentRunCostMicroUsd: request.agentRunCostMicroUsd,
      compileCostMicroUsd: request.compileCostMicroUsd,
      entryNodeId: "step_0",
      id: wfId,
      ...(request.inputMatcherKeys === undefined
        ? {}
        : { inputMatcherKeys: request.inputMatcherKeys }),
      minBreakevenRuns,
      nodes,
      requiredBindings: Array.from(reqBindings),
      sourceRunIds: verifiedUnique,
      taskFamily: request.taskFamily,
      version: 1,
      workflowRunCostMicroUsd: request.workflowRunCostMicroUsd,
    };
  }
  const validation = validateWorkflowGraph(graph, request.availableBindings);
  if (!validation.ok) {
    return {
      compiled: false,
      errors: validation.errors,
      minBreakevenRuns,
      reason: "invalid_workflow_graph",
      revision: journal.revision,
      verifiedTraceCount: verifiedUnique.length,
    };
  }
  const commitWfFact = [
    "fact",
    [
      "compiled_workflow",
      quoteData(graph.id),
      quoteData(graph.taskFamily),
      quoteData(JSON.stringify(graph)),
      quoteData(verifiedUnique),
      request.compileCostMicroUsd,
      minBreakevenRuns,
      "active",
    ],
  ];
  let heldOutSummary = undefined as WorkflowHeldOutSummary | undefined;
  if (
    !(request.heldOutCases === undefined) &&
    request.heldOutCases.length > 0
  ) {
    const cowBranch = await Effect.runPromise(
      journal.fork(`wf-heldout-${graph.id}`)
    );
    await Effect.runPromise(cowBranch.journal.commit(commitWfFact));
    const hoCases = request.heldOutCases;
    const hoDeps = request.heldOutDeps ?? {};
    const failedCaseIds = [] as string[];
    let passedCount = 0;
    for (const hc of hoCases) {
      const simRes = await dispatchCompiledWorkflow(
        {
          ...(hoDeps.generateText === undefined
            ? {}
            : { generateText: hoDeps.generateText }),
          ...(hoDeps.shadowDecide === undefined
            ? {}
            : { shadowDecide: hoDeps.shadowDecide }),
          availableBindings:
            request.availableBindings ?? DEFAULT_HOST_WORKFLOW_BINDINGS,
          executeTool:
            hoDeps.executeTool ??
            (async (
              _tool: string,
              _args: Readonly<Record<string, unknown>>
            ) => {
              throw new Error(
                "No heldOutDeps.executeTool configured for held-out validation."
              );
            }),
          journal: cowBranch.journal,
        },
        { input: hc.input, taskFamily: graph.taskFamily, workflowId: graph.id }
      );
      let caseOk = simRes.dispatched && !simRes.fallbackToAgent;
      if (caseOk && !(hc.predicate === undefined)) {
        caseOk = hc.predicate(simRes.output) === true;
      }
      if (caseOk && !(hc.expectedOutput === undefined)) {
        caseOk =
          JSON.stringify(simRes.output) === JSON.stringify(hc.expectedOutput);
      }
      if (caseOk) {
        passedCount += 1;
      } else {
        failedCaseIds.push(hc.id);
      }
    }
    const totalCases = hoCases.length;
    const minRate = request.heldOutMinPassRate ?? 1;
    const minPermille = Math.round(minRate * 1000);
    heldOutSummary = {
      failedCaseIds,
      passRate: passedCount / totalCases,
      passed: passedCount,
      total: totalCases,
    };
    if (
      !workflowHeldOutGateAllows(true, passedCount, totalCases, minPermille)
    ) {
      return {
        compiled: false,
        errors: [
          `Held-out CoW validation failed: passed ${passedCount}/${totalCases} (failed: ${failedCaseIds.join(", ")})`,
        ],
        heldOut: heldOutSummary,
        minBreakevenRuns,
        reason: "held_out_validation_failed",
        revision: journal.revision,
        verifiedTraceCount: verifiedUnique.length,
      };
    }
  }
  await Effect.runPromise(journal.commit(commitWfFact));
  return {
    compiled: true,
    errors: [],
    graph,
    ...(heldOutSummary === undefined ? {} : { heldOut: heldOutSummary }),
    minBreakevenRuns,
    reason: "compiled_and_committed",
    revision: journal.revision,
    verifiedTraceCount: verifiedUnique.length,
    workflowId: graph.id,
  };
};

const finalizeWorkflowFallback = async (
  deps: DispatchWorkflowDeps,
  request: DispatchWorkflowRequest,
  reason: string,
  llmCalls: number,
  trace: readonly WorkflowStepTrace[],
  wfId: string | undefined
): Promise<DispatchWorkflowResult> => {
  let fbRes = undefined as unknown;
  if (
    request.invokeFallbackOnMiss === true &&
    !(deps.fallbackAgent === undefined)
  ) {
    fbRes = await deps.fallbackAgent(request.input, reason);
  }
  return {
    dispatched: false,
    fallbackReason: reason,
    ...(fbRes === undefined ? {} : { fallbackResult: fbRes }),
    fallbackToAgent: true,
    llmCalls,
    stepsExecuted: trace.length,
    trace,
    ...(wfId === undefined ? {} : { workflowId: wfId }),
  };
};

/** Engine-owned dispatcher: checks active_compiled_workflow for taskFamily, validates live bindings and graph invariants, runs EXECUTE/DECIDE/schema-checked non-routing GENERATE nodes with zero agent-loop LLM calls, and automatically signals/invokes fallback to @lionlang/agent on any miss, binding drift, or schema violation. */
export const dispatchCompiledWorkflow = async (
  deps: DispatchWorkflowDeps,
  request: DispatchWorkflowRequest
): Promise<DispatchWorkflowResult> => {
  const rows = Effect.runSync(
    deps.journal.read([
      "query",
      [
        "active_compiled_workflow",
        "?wf_id",
        quoteData(request.taskFamily),
        "?graph_json",
        "?_sr",
        "?_c",
        "?_m",
      ],
      { order: "wf_id" },
    ])
  ) as readonly { readonly graph_json: string; readonly wf_id: string }[];
  const chosen =
    request.workflowId === undefined
      ? rows[0]
      : rows.find((r) => r.wf_id === request.workflowId);
  if (chosen === undefined) {
    return await finalizeWorkflowFallback(
      deps,
      request,
      "no_active_compiled_workflow",
      0,
      [],
      undefined
    );
  }
  let graph = undefined as CompiledWorkflowGraph | undefined;
  try {
    graph = JSON.parse(chosen.graph_json) as CompiledWorkflowGraph;
  } catch (_parseErr) {
    return await finalizeWorkflowFallback(
      deps,
      request,
      "corrupt_workflow_graph_json",
      0,
      [],
      chosen.wf_id
    );
  }
  if (graph === undefined) {
    return await finalizeWorkflowFallback(
      deps,
      request,
      "corrupt_workflow_graph_json",
      0,
      [],
      chosen.wf_id
    );
  }
  const validation = validateWorkflowGraph(graph, deps.availableBindings);
  const canDispatch = shouldDispatchCompiledWorkflow(
    true,
    graph.taskFamily === request.taskFamily,
    validation.missingBindings.length === 0,
    validation.ok
  );
  if (!canDispatch) {
    return await finalizeWorkflowFallback(
      deps,
      request,
      `dispatch_guard_failed: ${validation.errors.join("; ")}`,
      0,
      [],
      graph.id
    );
  }
  if (!(graph.inputMatcherKeys === undefined)) {
    for (const reqKey of graph.inputMatcherKeys) {
      if (request.input[reqKey] === undefined) {
        return await finalizeWorkflowFallback(
          deps,
          request,
          `unmatched_input_key: ${reqKey}`,
          0,
          [],
          graph.id
        );
      }
    }
  }
  const nodeMap = new Map<string, WorkflowNode>();
  for (const nd of graph.nodes) {
    nodeMap.set(nd.id, nd);
  }
  const state = { ...request.input } as Record<string, unknown>;
  const trace = [] as WorkflowStepTrace[];
  let cursor = graph.entryNodeId as string | null;
  let llmCalls = 0;
  let lastOutput = undefined as unknown;
  let guardSteps = 0;
  const maxSteps = graph.nodes.length + 4;
  while (!(cursor === null) && guardSteps < maxSteps) {
    guardSteps += 1;
    const node = nodeMap.get(cursor);
    if (node === undefined) {
      return await finalizeWorkflowFallback(
        deps,
        request,
        `missing_runtime_node: ${cursor}`,
        llmCalls,
        trace,
        graph.id
      );
    }
    if (node.kind === "EXECUTE") {
      try {
        if (!(node.tool === undefined)) {
          const toolArgs = { ...(node.argsTemplate ?? {}), ...state };
          lastOutput = await deps.executeTool(node.tool, toolArgs);
        } else if (node.lionExpr === undefined) {
          lastOutput = state;
        } else {
          lastOutput = Effect.runSync(
            run(
              node.lionExpr,
              { ...safeStdlib, state, input: request.input },
              { permissions: { readOnly: true } }
            )
          );
        }
      } catch (execErr) {
        return await finalizeWorkflowFallback(
          deps,
          request,
          `execute_node_failed: ${execErr instanceof Error ? execErr.message : String(execErr)}`,
          llmCalls,
          trace,
          graph.id
        );
      }
      state[node.id] = lastOutput;
      state["lastOutput"] = lastOutput;
      trace.push({ kind: "EXECUTE", nodeId: node.id, output: lastOutput });
      cursor = node.next ?? null;
    } else if (node.kind === "DECIDE") {
      let branchDecision = false;
      try {
        if (
          !(
            node.shadowJevLabel === undefined || deps.shadowDecide === undefined
          )
        ) {
          branchDecision = await deps.shadowDecide(node.shadowJevLabel, state);
        } else if (node.predicateExpr === undefined) {
          branchDecision = false;
        } else {
          branchDecision =
            Effect.runSync(
              run(
                node.predicateExpr,
                { ...safeStdlib, state, input: request.input },
                { permissions: { readOnly: true } }
              )
            ) === true;
        }
      } catch (decErr) {
        return await finalizeWorkflowFallback(
          deps,
          request,
          `decide_node_failed: ${decErr instanceof Error ? decErr.message : String(decErr)}`,
          llmCalls,
          trace,
          graph.id
        );
      }
      lastOutput = branchDecision;
      trace.push({ kind: "DECIDE", nodeId: node.id, output: branchDecision });
      cursor = branchDecision ? (node.onTrue ?? null) : (node.onFalse ?? null);
    } else {
      if (deps.generateText === undefined) {
        return await finalizeWorkflowFallback(
          deps,
          request,
          "missing_generate_text_binding",
          llmCalls,
          trace,
          graph.id
        );
      }
      llmCalls += 1;
      const genPrompt = node.promptTemplate ?? "Format the workflow output.";
      try {
        lastOutput = await deps.generateText(genPrompt, state);
      } catch (genErr) {
        return await finalizeWorkflowFallback(
          deps,
          request,
          `generate_node_failed: ${genErr instanceof Error ? genErr.message : String(genErr)}`,
          llmCalls,
          trace,
          graph.id
        );
      }
      let fits = true;
      if (!(node.outputSchema === undefined)) {
        try {
          fits =
            Effect.runSync(
              run(
                ["schema/fits?", quoteData(lastOutput), node.outputSchema],
                safeStdlib,
                { permissions: { readOnly: true } }
              )
            ) === true;
        } catch (_schemaErr) {
          fits = false;
        }
      }
      if (!workflowOutputPassesFallbackGuard(true, fits)) {
        return await finalizeWorkflowFallback(
          deps,
          request,
          "generate_output_schema_mismatch",
          llmCalls,
          trace,
          graph.id
        );
      }
      state[node.id] = lastOutput;
      trace.push({ kind: "GENERATE", nodeId: node.id, output: lastOutput });
      cursor = node.next ?? null;
    }
  }
  return {
    dispatched: true,
    fallbackToAgent: false,
    llmCalls,
    output: lastOutput,
    stepsExecuted: trace.length,
    trace,
    workflowId: graph.id,
  };
};

/** Adapts @lionlang/typesafe-ai ShadowSystemOneProxy instances (createUnderstudyProxy) to dispatchCompiledWorkflow's shadowDecide hook, tracking Wilson-graduated local hits, teacher calls, drift audits, and demotions. */
export const createShadowDecideAdapter = (
  proxiesByLabel: Readonly<Record<string, ShadowProxyLike>>,
  options:
    | {
        readonly formatInput?: (
          label: string,
          state: Readonly<Record<string, unknown>>
        ) => string;
        readonly positiveLabels?: readonly string[];
      }
    | undefined = undefined
): {
  readonly getStats: () => ShadowDecideAdapterStats;
  readonly shadowDecide: (
    label: string,
    state: Readonly<Record<string, unknown>>
  ) => Promise<boolean>;
} => {
  const posSet = new Set<string>(
    options?.positiveLabels ?? ["true", "yes", "1", "allow", "pass"]
  );
  let totalCalls = 0;
  let graduatedLocalCalls = 0;
  let teacherCalls = 0;
  let auditCalls = 0;
  let demotions = 0;
  const shadowDecide = async (
    label: string,
    state: Readonly<Record<string, unknown>>
  ) => {
    const proxy = proxiesByLabel[label];
    if (proxy === undefined) {
      throw new Error(
        `No ShadowSystemOneProxy registered for DECIDE label: ${label}`
      );
    }
    const serialized =
      options?.formatInput === undefined
        ? JSON.stringify(state)
        : (
            options as {
              readonly formatInput: (
                l: string,
                s: Readonly<Record<string, unknown>>
              ) => string;
            }
          ).formatInput(label, state);
    const res = await Effect.runPromise(proxy.decide(serialized));
    totalCalls += 1;
    const isLocal = shadowDecisionRouteIsLocal(
      res.graduated === true,
      res.abstained === true,
      res.demoted === true
    );
    if (res.audited === true) {
      auditCalls += 1;
    }
    if (res.demoted === true) {
      demotions += 1;
    }
    if (isLocal && res.audited !== true) {
      graduatedLocalCalls += 1;
    } else {
      teacherCalls += 1;
    }
    const norm = res.label.trim().toLowerCase();
    return posSet.has(norm);
  };
  return {
    getStats: () => ({
      auditCalls,
      demotions,
      graduatedLocalCalls,
      teacherCalls,
      totalCalls,
    }),
    shadowDecide,
  };
};

/** Creates AgentHost-bound compileTraceWorkflow and dispatchCompiledWorkflow helpers wired to the host journal, guarded tool executor, and submitUserMessage fallback. */
export const createHostWorkflowBridge = (deps: {
  readonly executeTool: (
    tool: string,
    args: Readonly<Record<string, unknown>>
  ) => Promise<unknown>;
  readonly journal: JournaledDatabase;
  readonly submitFallback: (prompt: string) => Promise<unknown>;
}): {
  readonly compileTraceWorkflow: (
    req: CompileWorkflowRequest
  ) => Promise<CompileWorkflowResult>;
  readonly dispatchCompiledWorkflow: (
    req: HostDispatchWorkflowRequest
  ) => Promise<DispatchWorkflowResult>;
} => {
  return {
    compileTraceWorkflow: (req: CompileWorkflowRequest) =>
      compileTracesToWorkflow(deps.journal, {
        ...req,
        heldOutDeps: {
          executeTool: deps.executeTool,
          ...(req.heldOutDeps ?? {}),
        },
      }),
    dispatchCompiledWorkflow: (req: HostDispatchWorkflowRequest) =>
      dispatchCompiledWorkflow(
        {
          ...(req.generateText === undefined
            ? {}
            : { generateText: req.generateText }),
          ...(req.shadowDecide === undefined
            ? {}
            : { shadowDecide: req.shadowDecide }),
          availableBindings:
            req.availableBindings ?? DEFAULT_HOST_WORKFLOW_BINDINGS,
          executeTool: deps.executeTool,
          fallbackAgent: (input: Readonly<Record<string, unknown>>) =>
            deps.submitFallback(
              typeof input.prompt === "string"
                ? (input.prompt as string)
                : JSON.stringify(input)
            ),
          journal: deps.journal,
        },
        req
      ),
  };
};
