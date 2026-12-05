// Generated from specs/agent/declarative-workflow.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Declarative Lion JSON workflow combinators (phase, parallel, pipeline, agent) evaluated in outer @lionlang/agent with Lion schema/fits? returnSchema enforcement and zero @lionlang/core bloat.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { omitUndefined } from "./context-helpers.ts";
import type { AgentHost, SubagentInvokeRequest } from "./runtime.ts";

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

export type WorkflowStepSpec = WorkflowAgentStepSpec | WorkflowParallelStepSpec | WorkflowPhaseStepSpec | WorkflowPipelineStepSpec;

/** Constructs a declarative agent workflow leaf node. */
export const agentStep = (config: Omit<WorkflowAgentStepSpec, "kind">): WorkflowAgentStepSpec =>
  ({ ...(config), "kind": "agent" });

/** Constructs a named declarative phase workflow combinator with optional Lion returnSchema check. */
export const phase = (name: string, step: WorkflowStepSpec, returnSchema?: unknown): WorkflowPhaseStepSpec =>
  ({ "kind": "phase", name, returnSchema, step });

/** Constructs a declarative bounded-concurrency parallel fan-out workflow combinator. */
export const parallel = (steps: readonly WorkflowStepSpec[], options: { readonly maxConcurrency?: number | undefined; readonly returnSchema?: unknown } = {  }): WorkflowParallelStepSpec =>
  ({ "kind": "parallel", "maxConcurrency": options.maxConcurrency, "returnSchema": options.returnSchema, steps });

/** Constructs a declarative sequential pipeline workflow combinator threading each stage's output into the next stage's inputs. */
export const pipeline = (steps: readonly WorkflowStepSpec[], returnSchema?: unknown): WorkflowPipelineStepSpec =>
  ({ "kind": "pipeline", returnSchema, steps });

/** Evaluates a Lion schema/fits? check over a workflow step output using safeStdlib (0 @lionlang/core extensions). */
export const checkWorkflowReturnSchema = (value: unknown, returnSchema: unknown): { readonly error?: string; readonly valid: boolean } => {
  if (returnSchema === undefined) {
    return { "valid": true };
  }
  try {
    {
      const fits = Effect.runSync(run(["schema/fits?", quoteData(value), returnSchema], safeStdlib));
      if (fits === true) {
        return { "valid": true };
      }
      return { "error": "Workflow output failed returnSchema validation.", "valid": false };
    }
  } catch (schemaErr) {
    return { "error": (schemaErr instanceof Error ? schemaErr.message : String(schemaErr)), "valid": false };
  }
};

/** Executes a declarative Lion JSON workflow tree (agent, phase, parallel, pipeline) over an AgentHost with fail-fast propagation and Lion returnSchema checks. */
export const runDeclarativeWorkflow = async (host: AgentHost, spec: WorkflowStepSpec, previousOutput?: unknown): Promise<DeclarativeWorkflowResult> => {
  if (spec.kind === "agent") {
    {
      const mergedInputs = previousOutput === undefined ? spec.inputs : { ...((spec.inputs ?? {  })), "previous": previousOutput };
      const req = { ...(omitUndefined({ "allowedTools": spec.allowedTools, "blockedTools": spec.blockedTools, "inputs": mergedInputs, "instructions": spec.instructions, "maxSteps": spec.maxSteps, "name": (spec.name ?? spec.id), "returnSchema": spec.returnSchema, "workspaceMode": spec.workspaceMode })), "task": spec.task } as SubagentInvokeRequest;
      const res = await host.invokeSubagent(req);
      const outVal = res.parsed !== undefined ? res.parsed : res.answer;
      const schemaCheck = checkWorkflowReturnSchema(outVal, spec.returnSchema);
      return { "error": (res.ok ? schemaCheck.error : (res.error ?? "subagent failed")), "kind": "agent", "ok": (res.ok && schemaCheck.valid), "output": outVal, "schemaValid": schemaCheck.valid };
    }
  }
  if (spec.kind === "phase") {
    {
      const inner = await runDeclarativeWorkflow(host, spec.step, previousOutput);
      const schemaCheck = inner.ok ? checkWorkflowReturnSchema(inner.output, spec.returnSchema) : { "error": inner.error, "valid": false };
      return { "children": [inner], "error": (inner.error ?? schemaCheck.error), "kind": "phase", "ok": (inner.ok && schemaCheck.valid), "output": inner.output, "phaseName": spec.name, "schemaValid": (inner.schemaValid && schemaCheck.valid) };
    }
  }
  if (spec.kind === "parallel") {
    {
      const limit = Math.max(1, Math.floor((spec.maxConcurrency ?? 4)));
      const children = [] as DeclarativeWorkflowResult[];
      let idx = 0;
      while (idx < spec.steps.length) {
        {
          const chunk = spec.steps.slice(idx, (idx + limit));
          const batchResults = await Promise.all(chunk.map(((s) => runDeclarativeWorkflow(host, s, previousOutput))));
          for (const br of batchResults) {
            children.push(br);
          }
          idx += limit;
        }
      }
      const allOk = children.every(((c) => c.ok));
      const outputs = children.map(((c) => c.output));
      const firstErr = (children.find(((c) => !(c.ok))))?.error;
      const schemaCheck = allOk ? checkWorkflowReturnSchema(outputs, spec.returnSchema) : { "error": firstErr, "valid": false };
      return { children, "error": (firstErr ?? schemaCheck.error), "kind": "parallel", "ok": (allOk && schemaCheck.valid), "output": outputs, "schemaValid": schemaCheck.valid };
    }
  }
  const children = [] as DeclarativeWorkflowResult[];
  let current: unknown = previousOutput;
  let pipeOk = true;
  let pipeErr: string | undefined = undefined;
  for (const step of spec.steps) {
    {
      const res = await runDeclarativeWorkflow(host, step, current);
      children.push(res);
      current = res.output;
      if (!(res.ok)) {
        {
          pipeOk = false;
          pipeErr = res.error ?? "pipeline stage failed";
          break;
        }
      }
    }
  }
  const schemaCheck = pipeOk ? checkWorkflowReturnSchema(current, spec.returnSchema) : { "error": pipeErr, "valid": false };
  return { children, "error": (pipeErr ?? schemaCheck.error), "kind": "pipeline", "ok": (pipeOk && schemaCheck.valid), "output": current, "schemaValid": schemaCheck.valid };
};

/** Creates ready-to-spread outer-package Lion bindings under workflow/* (workflow/agent, workflow/phase, workflow/parallel, workflow/pipeline, workflow/run). */
export const makeWorkflowBindings = (host: AgentHost, namespace = "workflow"): Record<string, unknown> =>
  ({ [`${namespace}/agent`]: agentStep, [`${namespace}/phase`]: phase, [`${namespace}/parallel`]: parallel, [`${namespace}/pipeline`]: pipeline, [`${namespace}/run`]: (spec: WorkflowStepSpec, initialInput?: unknown) => runDeclarativeWorkflow(host, spec, initialInput) });
