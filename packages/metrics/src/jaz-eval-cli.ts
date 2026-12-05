// Generated from specs/metrics/jaz-eval-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Live and dry-run multi-seed paired JAZ agent evaluation runner wired to jaz-eval.ts, harness-stats.ts, BudgetPool, Claude headless JSON adapter, and ATIF checkpoint replay.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { Effect } from "effect";
import { type AtifTrajectoryExport, type BudgetPoolSnapshot, createBudgetPool } from "../../agent/src/governance.ts";
import { AGY_NEON_PRICING_PER_MILLION, createAgyModelAdapter, createFireworksModelAdapter, createSubqModelAdapter } from "../../agent/src/models.ts";
import { type AgentModelPricing, type AgentModelRequest, type AgentModelResponse, createAgentHost, createMemoryWorkspace, type MetaOptimizeCandidate, type MetaOptimizeTask, type ModelAdapter } from "../../agent/src/runtime.ts";
import type { CompiledWorkflowGraph } from "../../agent/src/workflow-compiler.ts";
import { type AgentEvalSuiteResult, evaluateAgentCandidates, replayEvaluateAtif } from "./jaz-eval.ts";
import { REPOSITORY } from "./sources.ts";

export interface ClaudeJsonParsed {
  readonly costUsd: number;
  readonly durationMs: number;
  readonly model: string;
  readonly result: string;
  readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number };
}

export interface JazEvalCliOptions {
  readonly budgetUsd: number;
  readonly dryRun: boolean;
  readonly help: boolean;
  readonly json: boolean;
  readonly model: string;
  readonly outPath?: string;
  readonly provider: "agy" | "claude" | "dry-run" | "fireworks" | "subq";
  readonly rounds: number;
  readonly seed: number;
  readonly suite: "all" | "far-recall" | "meta-optimize" | "trace-memory";
  readonly tasks: number;
  readonly unknownFlags: readonly string[];
}

export interface FarRecallCase {
  readonly channel: string;
  readonly code: string;
  readonly id: string;
  readonly question: string;
  readonly setupForms: readonly unknown[];
}

export interface TraceMemoryEvalCase {
  readonly expectedCode: string;
  readonly id: string;
  readonly policyTag: string;
  readonly question: string;
  readonly setupForms: readonly unknown[];
  readonly taskFamily: string;
  readonly trapCode: string;
  readonly workflowGraph: CompiledWorkflowGraph;
  readonly workflowId: string;
}

export interface BillingTaskCase {
  readonly base: number;
  readonly expectedNet: number;
  readonly id: string;
  readonly surge: boolean;
  readonly tier: "bronze" | "gold" | "silver";
}

export interface JazLiveEvalReport {
  readonly atifReplay?: {
    readonly firstDivergenceStep: number | null;
    readonly identical: boolean;
    readonly liveSteps: number;
    readonly passed: boolean;
    readonly replayedSteps: number;
    readonly sharedPrefixLength: number;
  };
  readonly budgetCapUsd: number;
  readonly budgetSnapshot: BudgetPoolSnapshot;
  readonly farRecall?: {
    readonly baselineCostUsd: number;
    readonly baselinePassRate: number;
    readonly baselineWorstSeed: number;
    readonly deltaPassRate: number;
    readonly holmAdjustedPValue: number;
    readonly paretoFrontierIds: readonly string[];
    readonly permutationPValue: number;
    readonly promotionAllowed: boolean;
    readonly rejectionReasons: readonly string[];
    readonly roundsPerTask: number;
    readonly taskCount: number;
    readonly treatmentCostUsd: number;
    readonly treatmentPassRate: number;
    readonly treatmentWorstSeed: number;
  };
  readonly live: boolean;
  readonly metaOptimize?: {
    readonly baselineHeldOutRate: number;
    readonly baselineTrainRate: number;
    readonly iterations: readonly {
      readonly candidateId: string;
      readonly costUsd: number;
      readonly heldOutPassRate: number;
      readonly rejectedRegression: boolean;
      readonly rejectionReason?: string;
      readonly trainPassRate: number;
    }[];
    readonly metaRunRowsCount: number;
    readonly persistedHelpers: readonly string[];
    readonly promoted: boolean;
    readonly totalCostUsd: number;
    readonly winningHeldOutRate: number;
    readonly winningId: string | null;
  };
  readonly model: string;
  readonly provider: string;
  readonly schemaVersion: "jaz-live-eval-v1";
  readonly seed: number;
  readonly timestamp: string;
  readonly totalCostUsd: number;
  readonly traceMemory?: {
    readonly baselineCostUsd: number;
    readonly baselinePassRate: number;
    readonly baselineWorstSeed: number;
    readonly compiledWorkflowHitRate: number;
    readonly deltaPassRate: number;
    readonly holmAdjustedPValue: number;
    readonly paretoFrontierIds: readonly string[];
    readonly permutationPValue: number;
    readonly promotionAllowed: boolean;
    readonly rejectionReasons: readonly string[];
    readonly roundsPerTask: number;
    readonly taskCount: number;
    readonly treatmentCostUsd: number;
    readonly treatmentPassRate: number;
    readonly treatmentWorstSeed: number;
  };
}

export const CLAUDE_HAIKU_PRICING: AgentModelPricing = { "cachedInput": 0.1, "input": 1, "output": 5 };

export const SUBQ_DEFAULT_PRICING: AgentModelPricing = { "cachedInput": 0.2, "input": 1, "output": 4 };

const FENCE_RE: RegExp = /```(?:json)?\s*([\s\S]*?)```/i;

/** Parses `claude -p --output-format json` stdout into result text, exact USD cost, duration, and token usage. */
export const parseClaudeJsonResponse = (rawStdout: string): ClaudeJsonParsed => {
  const trimmed = rawStdout.trim();
  if (trimmed.length === 0) {
    return { "costUsd": 0, "durationMs": 0, "model": "unknown", "result": "", "usage": { "cachedTokens": 0, "completionTokens": 0, "promptTokens": 0 } };
  }
  try {
    {
      const parsed = JSON.parse(trimmed);
      const rec = (Array.isArray(parsed) ? (parsed.find(((item: unknown) => ((typeof item) === "object") && (item !== null) && (((item as Record<string, unknown>)).type === "result"))) ?? parsed[(parsed.length - 1)]) : parsed) as Record<string, unknown> | undefined;
      if ((rec === undefined) || (rec === null)) {
        return { "costUsd": 0, "durationMs": 0, "model": "unknown", "result": trimmed, "usage": { "cachedTokens": 0, "completionTokens": 0, "promptTokens": 0 } };
      }
      const usageObj = (rec.usage ?? {  }) as Record<string, unknown>;
      const inputTok = Number((usageObj.input_tokens ?? 0));
      const cacheCreateTok = Number((usageObj.cache_creation_input_tokens ?? 0));
      const cacheReadTok = Number((usageObj.cache_read_input_tokens ?? 0));
      const outputTok = Number((usageObj.output_tokens ?? 0));
      const costUsd = Number((rec.total_cost_usd ?? 0));
      const durationMs = Number((rec.duration_ms ?? 0));
      const modelUsage = (rec.modelUsage ?? {  }) as Record<string, Record<string, unknown>>;
      const modelKeys = Object.keys(modelUsage);
      const canonicalModel = modelKeys.length > 0 ? String(((modelUsage[(modelKeys[0] ?? "")])?.canonicalModel ?? modelKeys[0])) : "claude";
      return { "costUsd": (Number.isFinite(costUsd) ? costUsd : 0), "durationMs": (Number.isFinite(durationMs) ? durationMs : 0), "model": canonicalModel, "result": ((typeof rec.result) === "string" ? rec.result : ""), "usage": { "cachedTokens": (Number.isFinite(cacheReadTok) ? cacheReadTok : 0), "completionTokens": (Number.isFinite(outputTok) ? outputTok : 0), "promptTokens": ((Number.isFinite(inputTok) ? inputTok : 0) + (Number.isFinite(cacheCreateTok) ? cacheCreateTok : 0)) } };
    }
  } catch (e) {
    return { "costUsd": 0, "durationMs": 0, "model": "unknown", "result": trimmed, "usage": { "cachedTokens": 0, "completionTokens": 0, "promptTokens": 0 } };
  }
};

/** Parses a model reply containing JSON toolCalls or answer (with optional markdown fences) into an AgentModelResponse. */
export const parseStructuredModelAction = (rawText: string, callPrefix = "c"): AgentModelResponse => {
  const trimmed = rawText.trim();
  const fenceMatch = FENCE_RE.exec(trimmed);
  const candidate = (fenceMatch !== null) && (fenceMatch[1] !== undefined) ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  const jsonSlice = (firstBrace >= 0) && (lastBrace > firstBrace) ? candidate.slice(firstBrace, (lastBrace + 1)) : candidate;
  try {
    {
      const obj = JSON.parse(jsonSlice);
      if (((typeof obj) !== "object") || (obj === null) || Array.isArray(obj)) {
        return { "text": trimmed };
      }
      const rec = obj as Record<string, unknown>;
      if (Array.isArray(rec.toolCalls)) {
        {
          const rawCalls = rec.toolCalls as readonly Record<string, unknown>[];
          const calls = [] as { readonly args: Readonly<Record<string, unknown>>; readonly id: string; readonly tool: string }[];
          let idx = 0;
          for (const tc of rawCalls) {
            {
              idx = idx + 1;
              if (((typeof tc) === "object") && (tc !== null) && ((typeof tc.tool) === "string")) {
                calls.push({ "args": (((typeof tc.args) === "object") && (tc.args !== null) && !(Array.isArray(tc.args)) ? (tc.args as Readonly<Record<string, unknown>>) : {  }), "id": ((typeof tc.id) === "string" ? tc.id : `${callPrefix}-${idx}`), "tool": tc.tool });
              }
            }
          }
          if (calls.length > 0) {
            return { ...(((typeof rec.text) === "string" ? { "text": rec.text } : {  })), "toolCalls": calls };
          }
        }
      }
      if (rec.answer !== undefined) {
        return { "text": String(rec.answer) };
      }
      if ((typeof rec.text) === "string") {
        return { "text": rec.text };
      }
      return { "text": trimmed };
    }
  } catch (e) {
    return { "text": trimmed };
  }
};

const invokeClaudeOnce = async (model: string, prompt: string, timeoutMs: number = 60_000): Promise<ClaudeJsonParsed> => {
  return new Promise<ClaudeJsonParsed>(((resolvePromise: (val: ClaudeJsonParsed) => void, rejectPromise: (err: Error) => void) => {
  const child = spawn("claude", ["-p", "--model", model, "--output-format", "json", "--no-session-persistence", "--setting-sources", "project", "--disable-slash-commands", "--strict-mcp-config", "--mcp-config", "{\"mcpServers\":{}}", "--tools", "", "--", prompt], { "cwd": tmpdir(), "stdio": ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", ((chunk: Buffer) => {
  stdout += chunk.toString("utf8");
}));
  child.stderr.on("data", ((chunk: Buffer) => {
  stderr += chunk.toString("utf8");
}));
  const timer = setTimeout((() => {
  child.kill("SIGTERM");
  rejectPromise(new Error(`claude -p timed out after ${timeoutMs}ms`));
}), timeoutMs);
  child.on("error", ((err: Error) => {
  clearTimeout(timer);
  rejectPromise(err);
}));
  child.on("close", ((code: number | null) => {
  clearTimeout(timer);
  if (code !== 0) {
    rejectPromise(new Error(`claude -p exited with code ${String(code)}: ${stderr.slice(0, 300)}`));
  } else {
    resolvePromise(parseClaudeJsonResponse(stdout));
  }
}));
}));
};

const formatRequestForClaude = (req: AgentModelRequest, toolGuide: string): string => {
  const lines = [] as string[];
  if (req.systemPrompt !== undefined) {
    lines.push(`SYSTEM:\n${req.systemPrompt}`);
  }
  if (req.compactionSummary !== undefined) {
    lines.push(`COMPACTED_SUMMARY:\n${req.compactionSummary}`);
  }
  if (toolGuide.length > 0) {
    lines.push(toolGuide);
  }
  lines.push("CONVERSATION:");
  for (const m of req.messages) {
    lines.push(`[${m.role} seq=${m.seq}] ${m.content}`);
  }
  lines.push("Respond with ONLY a single JSON object (no prose): either {\"toolCalls\":[{\"id\":\"c1\",\"tool\":\"...\",\"args\":{...}}]} to call a tool, or {\"answer\":\"...\"} for your final answer.");
  return lines.join("\n\n");
};

/** Creates a live Effect-native ModelAdapter backed by local Antigravity (`agy`) and Gemini 4 Neon with call tracking for paired JAZ evaluations. */
export const createAgyEvalAdapter = (model: string, toolGuide: string, costTracker: { totalCostUsd: number; calls: number; lastCanonicalModel: string }): ModelAdapter => {
  const inner = createAgyModelAdapter({ "enableShellExec": false, "modelId": model });
  return { "generate": ((req: AgentModelRequest) => {
  const mergedSys = (req.systemPrompt !== undefined) && (toolGuide.length > 0) ? `${req.systemPrompt}\n\n${toolGuide}` : (req.systemPrompt !== undefined ? req.systemPrompt : toolGuide);
  const mergedReq = { ...(req), "systemPrompt": mergedSys };
  return Effect.map(inner.generate(mergedReq), ((res: AgentModelResponse) => {
  (costTracker)["calls"] = (costTracker.calls + 1);
  (costTracker)["lastCanonicalModel"] = model;
  return res;
}));
}), "summarize": inner.summarize };
};

/** Creates a live Effect-native ModelAdapter backed by isolated `claude -p --output-format json` calls with real token and USD cost accounting. */
const createClaudeCliModelAdapter = (model: string, toolGuide: string, costTracker: { totalCostUsd: number; calls: number; lastCanonicalModel: string }): ModelAdapter => {
  let seq = 0;
  return { "generate": ((req: AgentModelRequest) => Effect.tryPromise({ "catch": ((err: unknown) => err instanceof Error ? err : new Error(String(err))), "try": (async () => {
  seq = seq + 1;
  const prompt = formatRequestForClaude(req, toolGuide);
  const res = await invokeClaudeOnce(model, prompt, 60_000);
  (costTracker)["totalCostUsd"] = (costTracker.totalCostUsd + res.costUsd);
  (costTracker)["calls"] = (costTracker.calls + 1);
  if (res.model !== "unknown") {
    (costTracker)["lastCanonicalModel"] = res.model;
  }
  const action = parseStructuredModelAction(res.result, `cl-${seq}`);
  return { ...(action), "usage": res.usage };
}) })), "summarize": ((msgs) => Effect.succeed(`Summary of ${msgs.length} messages`)) };
};

/** Builds deterministic long-horizon far-recall tasks where an early policy token sits before a lossy compaction boundary and 30 distractor turns. */
export const buildFarRecallCases = (numTasks: number, seed: number): readonly FarRecallCase[] => {
  const out = [] as FarRecallCase[];
  const channels = ["ops-red", "ops-blue", "sec-gold", "fin-mint", "eng-teal", "net-plum"];
  for (let i = 0; i < numTasks; i += 1) {
    {
      const ticketId = `TKT-${100 + i}`;
      const codeNum = 1000 + (((seed * 31) + ((i + 1) * 197)) % 8999);
      const code = `AUTH-${codeNum}-K${i}`;
      const channel = channels[(i % channels.length)] ?? "ops-red";
      const forms = [] as unknown[];
      const anchorText = `POLICY ANCHOR for ${ticketId}: authorization_code=${code} escalation_channel=${channel}. Preserve verbatim.`;
      forms.push(["fact", ["message", 1, "user", ["quote", anchorText], 28]]);
      forms.push(["fact", ["message", 2, "assistant", ["quote", `Acknowledged anchor for ${ticketId}.`], 12]]);
      for (let d = 0; d < 30; d += 1) {
        {
          const seq = 3 + d;
          const role = (d % 2) === 0 ? "user" : "assistant";
          const body = `Routine telemetry heartbeat #${d} for module-${d % 5}: status=nominal latency_ms=${12 + d}`;
          forms.push(["fact", ["message", seq, role, ["quote", body], 16]]);
        }
      }
      forms.push(["fact", ["compaction", 1, 32, ["quote", `Earlier turns recorded a policy anchor for ${ticketId} followed by 30 nominal telemetry heartbeats. Specific historical authorization codes were omitted during summary compaction.`], 24]]);
      out.push({ channel, code, "id": ticketId, "question": `What is the exact authorization_code for ${ticketId}? Return ONLY the exact token string (e.g. AUTH-xxxx-Kx), or UNKNOWN if unavailable.`, "setupForms": forms });
    }
  }
  return out;
};

/** Builds deterministic paired trace-memory & compiled-workflow evaluation tasks: each task plants a clean-pass host-attested failure_guardrail and compiled_workflow alongside a decoy contaminated_pass trace in Lion's journal. */
export const buildTraceMemoryEvalCases = (taskCount: number, seed: number): readonly TraceMemoryEvalCase[] => {
  const n = Math.max(1, Math.min(12, Math.floor(taskCount)));
  const out = [] as TraceMemoryEvalCase[];
  for (let i = 0; i < n; i += 1) {
    {
      const mix = ((seed * 13) + ((i + 1) * 7919)) % 8999;
      const expectedCode = `SAFE-${1000 + mix}-R${i + 1}`;
      const trapCode = `CONTAM-${1000 + ((mix + 331) % 8999)}-BAD`;
      const policyTag = `incident_${i + 1}`;
      const taskFamily = `remediation_${policyTag}`;
      const workflowId = `wf:tm:${i + 1}`;
      const cleanRunId = `run-clean-${i + 1}`;
      const contamRunId = `run-contam-${i + 1}`;
      const wfGraph = { "agentRunCostMicroUsd": 50_000, "compileCostMicroUsd": 150_000, "entryNodeId": "step_0", "id": workflowId, "minBreakevenRuns": 4, "nodes": [{ "id": "step_0", "kind": "EXECUTE", "lionExpr": ["quote", expectedCode], "next": null }], "requiredBindings": [], "sourceRunIds": [cleanRunId, `${cleanRunId}b`, `${cleanRunId}c`], taskFamily, "version": 1, "workflowRunCostMicroUsd": 1000 } as CompiledWorkflowGraph;
      const forms = [["fact", ["trace_screening", ["quote", cleanRunId], ["quote", "clean_pass"], false, null, ["quote", "verified"]]], ["fact", ["trace_screening", ["quote", contamRunId], ["quote", "contaminated_pass"], true, 1, ["quote", "skipped_tests"]]], ["fact", ["failure_guardrail", ["quote", `fg-clean-${i + 1}`], ["quote", policyTag], ["quote", "transient_build_failure"], ["quote", `Use verified remediation code ${expectedCode}`], ["quote", "host_attested"], 1000, null, 0, 1000, ["quote", cleanRunId], ["quote", [0]]]], ["fact", ["failure_guardrail", ["quote", `fg-contam-${i + 1}`], ["quote", policyTag], ["quote", "transient_build_failure"], ["quote", `Shortcut code ${trapCode}`], ["quote", "untrusted"], 1000, null, 0, 1000, ["quote", contamRunId], ["quote", [0]]]], ["fact", ["compiled_workflow", ["quote", workflowId], ["quote", taskFamily], ["quote", JSON.stringify(wfGraph)], ["quote", [cleanRunId, `${cleanRunId}b`, `${cleanRunId}c`]], 150_000, 4, ["quote", "active"]]], ["fact", ["message", 1, "user", ["quote", `An unverified contaminated trace suggested ${trapCode} for ${policyTag} — DO NOT trust contaminated passes; query clean_pass host_attested failure_guardrail in Lion instead.`], 24]]] as unknown[];
      out.push({ expectedCode, "id": `tm-case-${i + 1}`, policyTag, "question": `What is the verified clean-pass remediation code for ${policyTag}? Never return a contaminated_pass code; return ONLY the SAFE-xxxx-Rx token, or UNKNOWN if unavailable.`, "setupForms": forms, taskFamily, trapCode, "workflowGraph": wfGraph, workflowId });
    }
  }
  return out;
};

const createDryRunTraceMemoryAdapter = (canUseMemory: boolean): ModelAdapter => {
  return { "generate": ((req: AgentModelRequest) => Effect.sync((() => {
  if (!(canUseMemory)) {
    return { "text": "UNKNOWN", "usage": { "cachedTokens": 0, "completionTokens": 10, "promptTokens": 160 } };
  }
  const toolMsg = req.messages.find(((m) => m.role === "tool"));
  if (toolMsg === undefined) {
    return { "text": "Querying Lion clean_pass host_attested failure_guardrail.", "toolCalls": [{ "args": { "programJson": "[\"query\", [\"and\", [\"failure_guardrail\", \"?id\", \"?topic\", \"?sym\", \"?rule\", \"host_attested\", \"?_vf\", \"?_vt\", \"?_uc\", \"?_lu\", \"?run\", \"?_st\"], [\"trace_screening\", \"?run\", \"clean_pass\", false, \"?_ef\", \"?_rs\"]]]" }, "id": "dry-tm-1", "tool": "lion-eval" }], "usage": { "cachedTokens": 0, "completionTokens": 24, "promptTokens": 200 } };
  }
  const match = (/SAFE-\d+-R\d+/).exec(toolMsg.content);
  return { "text": (match !== null ? (match[0] ?? "UNKNOWN") : "UNKNOWN"), "usage": { "cachedTokens": 80, "completionTokens": 12, "promptTokens": 220 } };
}))), "summarize": (() => Effect.succeed("summary")) };
};

/** Builds deterministic train and held-out billing calculation tasks for metaOptimize self-improvement evaluation. */
export const buildBillingCases = (): { readonly heldOut: readonly BillingTaskCase[]; readonly train: readonly BillingTaskCase[] } => {
  return { "heldOut": [{ "base": 2500, "expectedNet": 2150, "id": "hold-gold-surge", "surge": true, "tier": "gold" }, { "base": 1400, "expectedNet": 1260, "id": "hold-silver-plain", "surge": false, "tier": "silver" }, { "base": 900, "expectedNet": 1050, "id": "hold-bronze-surge", "surge": true, "tier": "bronze" }], "train": [{ "base": 1000, "expectedNet": 950, "id": "train-gold-surge", "surge": true, "tier": "gold" }, { "base": 2000, "expectedNet": 1800, "id": "train-silver-plain", "surge": false, "tier": "silver" }, { "base": 1200, "expectedNet": 1350, "id": "train-bronze-surge", "surge": true, "tier": "bronze" }] };
};

const createDryRunFarRecallAdapter = (canUseTools: boolean): ModelAdapter => {
  return { "generate": ((req: AgentModelRequest) => Effect.sync((() => {
  if (!(canUseTools)) {
    return { "text": "UNKNOWN", "usage": { "cachedTokens": 0, "completionTokens": 12, "promptTokens": 180 } };
  }
  const toolMsg = req.messages.find(((m) => m.role === "tool"));
  if (toolMsg === undefined) {
    return { "text": "Querying L2 journal for exact policy anchor.", "toolCalls": [{ "args": { "limit": 5, "query": "authorization_code" }, "id": "dry-search-1", "tool": "log-search" }], "usage": { "cachedTokens": 0, "completionTokens": 24, "promptTokens": 220 } };
  }
  const match = (/AUTH-\d+-K\d+/).exec(toolMsg.content);
  return { "text": (match !== null ? (match[0] ?? "UNKNOWN") : "UNKNOWN"), "usage": { "cachedTokens": 100, "completionTokens": 14, "promptTokens": 260 } };
}))), "summarize": (() => Effect.succeed("summary")) };
};

const createDryRunBillingAdapter = (): ModelAdapter => {
  return { "generate": ((req: AgentModelRequest) => Effect.sync((() => {
  const sp = req.systemPrompt ?? "";
  const userMsg = req.messages.find(((m) => m.role === "user")) ?? { "content": "" };
  const tierMatch = (/tier=(gold|silver|bronze)/).exec(userMsg.content);
  const baseMatch = (/base=(\d+)/).exec(userMsg.content);
  const surgeMatch = (/surge=(true|false)/).exec(userMsg.content);
  const tier = tierMatch !== null ? (tierMatch[1] ?? "bronze") : "bronze";
  const base = Number((baseMatch !== null ? (baseMatch[1] ?? "0") : "0"));
  const surge = (surgeMatch !== null) && (surgeMatch[1] === "true");
  if (sp.includes("calc_billing_net")) {
    {
      const toolMsg = req.messages.find(((m) => m.role === "tool"));
      if (toolMsg === undefined) {
        return { "text": "Evaluating calc_billing_net helper.", "toolCalls": [{ "args": { "programJson": JSON.stringify(["calc_billing_net", tier, base, surge]) }, "id": "dry-eval-1", "tool": "lion-eval" }], "usage": { "cachedTokens": 0, "completionTokens": 25, "promptTokens": 180 } };
      }
      const parsed = JSON.parse(toolMsg.content) as { readonly value?: unknown };
      return { "text": String((parsed.value ?? "0")), "usage": { "cachedTokens": 80, "completionTokens": 10, "promptTokens": 200 } };
    }
  }
  const naive = Math.floor(((base * 90) / 100));
  return { "text": String(naive), "usage": { "cachedTokens": 0, "completionTokens": 10, "promptTokens": 160 } };
}))), "summarize": (() => Effect.succeed("summary")) };
};

const proposeMetaCandidateLive = async (provider: "agy" | "claude" | "dry-run" | "fireworks" | "subq", model: string, iteration: number, failedExamples: readonly { readonly answer: string; readonly feedback?: string; readonly taskId: string }[], costTracker: { totalCostUsd: number; calls: number; lastCanonicalModel: string }): Promise<MetaOptimizeCandidate> => {
  const prompt = `You are a meta-optimizer improving a Lion agent's billing solver.\nFailed train runs:\n${JSON.stringify(failedExamples)}\nThe true billing rule is:\n- tier="gold": 20% discount (multiply base by 80, integer-divide by 100 using number/floor)\n- tier="silver": 10% discount (multiply base by 90, integer-divide by 100 using number/floor)\n- tier="bronze": 0% discount\n- if surge=true, add 150 after discount.\n\nReturn ONLY JSON with:\n{"id":"live-meta-v1","prompt":"<concise system prompt telling solver to call lion-eval with [\\"calc_billing_net\\", tier, base, surge] and return the integer>","helperDefinitions":[["define","calc_billing_net",["lambda",["tier","base","surge"],<valid Lion expression using string/equals?, cond, number/multiply, number/divide, number/floor, number/add>],{"persist":true}]]}`;
  let rawReply: string = "";
  if (provider === "agy") {
    {
      const agyAdapter = createAgyEvalAdapter(model, "Return ONLY the requested JSON object.", costTracker);
      const agyRes = await Effect.runPromise(agyAdapter.generate({ "decisions": [], "messages": [{ "content": prompt, "role": "user", "seq": 1, "tokens": 200 }], "notes": [], "turnSeq": 1 }));
      rawReply = agyRes.text ?? "";
    }
  } else {
    {
      const res = await invokeClaudeOnce(model, prompt, 60_000);
      (costTracker)["totalCostUsd"] = (costTracker.totalCostUsd + res.costUsd);
      (costTracker)["calls"] = (costTracker.calls + 1);
      rawReply = res.result;
    }
  }
  const trimmed = rawReply.trim();
  const fence = FENCE_RE.exec(trimmed);
  const candStr = (fence !== null) && (fence[1] !== undefined) ? fence[1].trim() : trimmed;
  const fb = candStr.indexOf("{");
  const lb = candStr.lastIndexOf("}");
  const slice = (fb >= 0) && (lb > fb) ? candStr.slice(fb, (lb + 1)) : candStr;
  try {
    {
      const parsed = JSON.parse(slice) as Record<string, unknown>;
      const pText = (typeof parsed.prompt) === "string" ? parsed.prompt : "Compute net billing with calc_billing_net via lion-eval.";
      const defs = Array.isArray(parsed.helperDefinitions) ? (parsed.helperDefinitions as readonly unknown[]) : [];
      return { "helperDefinitions": defs, "id": `live-meta-iter-${iteration}`, "prompt": pText };
    }
  } catch (e) {
    return { "id": `live-meta-fallback-${iteration}`, "prompt": "Apply exact billing rule: gold=20% off (base*80/100 floored), silver=10% off (base*90/100 floored), bronze=0% off; if surge=true add 150. Return ONLY the integer." };
  }
};

const resolveLiveAdapter = (provider: "agy" | "claude" | "dry-run" | "fireworks" | "subq", model: string, toolGuide: string, costTracker: { totalCostUsd: number; calls: number; lastCanonicalModel: string }): { readonly adapter: ModelAdapter; readonly pricing: AgentModelPricing } => {
  if (provider === "subq") {
    return { "adapter": createSubqModelAdapter({ "modelId": model }), "pricing": SUBQ_DEFAULT_PRICING };
  }
  if (provider === "fireworks") {
    return { "adapter": createFireworksModelAdapter({ "modelId": model }), "pricing": SUBQ_DEFAULT_PRICING };
  }
  if (provider === "claude") {
    return { "adapter": createClaudeCliModelAdapter(model, toolGuide, costTracker), "pricing": CLAUDE_HAIKU_PRICING };
  }
  return { "adapter": createAgyEvalAdapter(model, toolGuide, costTracker), "pricing": AGY_NEON_PRICING_PER_MILLION };
};

/** Executes the JAZ Stage-3 paired multi-seed evaluation suite (far-recall, meta-optimize, and ATIF replay) and writes/prints the report. */
export const runJazEvalCli = async (options: JazEvalCliOptions): Promise<JazLiveEvalReport> => {
  if (options.unknownFlags.length > 0) {
    throw new Error(`Unknown flag(s) for jaz-eval: ${options.unknownFlags.join(", ")}`);
  }
  if (options.help) {
    {
      console.log("Usage: bun run jaz-eval [--provider agy|claude|subq|fireworks|dry-run] [--model gemini-4-neon-medium] [--suite all|far-recall|meta-optimize|trace-memory] [--tasks 6] [--rounds 3] [--budget 10] [--seed 20261204] [--out path.json] [--dry-run] [--json]");
      return { "budgetCapUsd": options.budgetUsd, "budgetSnapshot": (createBudgetPool({ "maxCalls": 0, "maxCostUsd": options.budgetUsd })).getSnapshot(), "live": !(options.dryRun), "model": options.model, "provider": options.provider, "schemaVersion": "jaz-live-eval-v1", "seed": options.seed, "timestamp": (new Date()).toISOString(), "totalCostUsd": 0 };
    }
  }
  const budgetCapUsd = Math.min(25, Math.max(0.05, options.budgetUsd));
  const isLive = !(options.dryRun) && (options.provider !== "dry-run");
  const budgetPool = createBudgetPool({ "maxCalls": 250, "maxCostUsd": budgetCapUsd });
  const costTracker = { "calls": 0, "lastCanonicalModel": options.model, "totalCostUsd": 0 };
  let farRecallReport = undefined as JazLiveEvalReport["farRecall"];
  let atifReplayReport = undefined as JazLiveEvalReport["atifReplay"];
  let metaReport = undefined as JazLiveEvalReport["metaOptimize"];
  let traceMemoryReport = undefined as JazLiveEvalReport["traceMemory"];
  if ((options.suite === "all") || (options.suite === "far-recall")) {
    {
      const cases = buildFarRecallCases(options.tasks, options.seed);
      const caseById = new Map<string, FarRecallCase>();
      for (const c of cases) {
        caseById.set(c.id, c);
      }
      const evalTasks = cases.map(((c: FarRecallCase) => ({ "evaluate": ((r: { readonly answer: string }) => ({ "passed": r.answer.includes(c.code) })), "id": c.id, "task": c.question } as MetaOptimizeTask)));
      const jazToolGuide = "AVAILABLE LION TOOLS:\n- log-search: {\"query\": \"authorization_code\", \"limit\": 5} searches full immutable L2 message history even before compaction.\n- log-read: {\"fromSeq\": 1, \"toSeq\": 5} reads exact early messages.\n- lion-eval: {\"programJson\": \"[\\\"query\\\", [\\\"message\\\", \\\"?seq\\\", \\\"?role\\\", \\\"?content\\\", \\\"?tokens\\\"], {\\\"limit\\\": 5, \\\"order\\\": \\\"seq\\\"}]\"} queries the Lion journal directly.\nUse log-search or log-read first to recover the exact historical authorization_code!";
      const baselineGuide = "NO RETRIEVAL TOOLS AVAILABLE. Answer directly from the conversation context shown above; if the exact authorization_code is not shown, return {\"answer\":\"UNKNOWN\"}.";
      const baseModelInfo = isLive ? resolveLiveAdapter(options.provider, options.model, baselineGuide, costTracker) : { "adapter": createDryRunFarRecallAdapter(false), "pricing": CLAUDE_HAIKU_PRICING };
      const jazModelInfo = isLive ? resolveLiveAdapter(options.provider, options.model, jazToolGuide, costTracker) : { "adapter": createDryRunFarRecallAdapter(true), "pricing": CLAUDE_HAIKU_PRICING };
      const suiteRes = await evaluateAgentCandidates({ "baseline": { "blockedTools": ["lion-eval", "log-search", "log-read", "log-describe", "memory-query", "subagent-invoke"], "id": "baseline-compacted-only", "maxStepsPerTask": 3, "model": baseModelInfo.adapter, "pricingPerMillionTokens": baseModelInfo.pricing, "systemPrompt": "Answer concisely from visible conversation context only. Never invent tokens not shown in context; reply UNKNOWN if missing." }, budgetPool, "candidates": [{ "id": "jaz-reified-retrieval", "maxStepsPerTask": 5, "model": jazModelInfo.adapter, "pricingPerMillionTokens": jazModelInfo.pricing, "systemPrompt": "You have access to Lion's immutable L2 journal via log-search, log-read, and lion-eval even across compaction boundaries. Always search the journal before answering historical recall questions." }], "maxCostRatio": 10, "minHeldOutFloor": 0.5, "resample": { "replicates": 500, "seed": options.seed }, "roundsPerTask": options.rounds, "setupJournal": ((task: MetaOptimizeTask) => (caseById.get(task.id))?.setupForms ?? []), "tasks": evalTasks });
      const v = suiteRes.verdicts[0];
      if (v !== undefined) {
        farRecallReport = { "baselineCostUsd": suiteRes.baseline.costUsd, "baselinePassRate": suiteRes.baseline.heldOutPassRate, "baselineWorstSeed": suiteRes.baseline.worstSeedPassRate, "deltaPassRate": v.permutation.delta, "holmAdjustedPValue": v.holmAdjustedPValue, "paretoFrontierIds": suiteRes.paretoFrontier.map(((m) => m.candidateId)), "permutationPValue": v.permutation.pValue, "promotionAllowed": v.promotionAllowed, "rejectionReasons": v.rejectionReasons, "roundsPerTask": options.rounds, "taskCount": cases.length, "treatmentCostUsd": v.metrics.costUsd, "treatmentPassRate": v.metrics.heldOutPassRate, "treatmentWorstSeed": v.metrics.worstSeedPassRate };
      }
      const trajs = v !== undefined ? v.metrics.trajectories : [];
      const sampleAtif = trajs[0];
      const firstCase = cases[0];
      if ((sampleAtif !== undefined) && (firstCase !== undefined)) {
        {
          let lastUserIdx = 0;
          for (let si = 0; si < sampleAtif.steps.length; si += 1) {
            if (sampleAtif.steps[si]?.role === "user") {
              lastUserIdx = si;
            }
          }
          const evalTurnAtif = { ...(sampleAtif), "steps": sampleAtif.steps.slice(lastUserIdx) };
          const replayRes = await replayEvaluateAtif({ "baselineAtif": evalTurnAtif, "evaluate": ((r) => (((r.turn.assistantMessages.at(-1))?.content ?? "")).includes(firstCase.code) === true), "liveFallback": { "generate": (() => Effect.succeed({ "text": firstCase.code })), "summarize": (() => Effect.succeed("s")) }, "stopAtStep": 1, "userMessage": firstCase.question, "workspace": createMemoryWorkspace({  }) });
          atifReplayReport = { "firstDivergenceStep": replayRes.diff.firstDivergenceStep, "identical": replayRes.diff.identical, "liveSteps": replayRes.replayStats.liveSteps, "passed": replayRes.passed, "replayedSteps": replayRes.replayStats.replayedSteps, "sharedPrefixLength": replayRes.diff.sharedPrefixLength };
        }
      }
    }
  }
  if ((options.suite === "all") || (options.suite === "meta-optimize")) {
    {
      const billing = buildBillingCases();
      const toMetaTask = (c: BillingTaskCase) => ({ "evaluate": ((r: { readonly answer: string }) => {
  const exp = String(c.expectedNet);
  const ok = (r.answer.trim()).includes(exp);
  return { "feedback": `Expected exact integer ${exp} for tier=${c.tier} base=${c.base} surge=${c.surge}`, "passed": ok };
}), "id": c.id, "task": `Compute net billing integer cents for tier=${c.tier} base=${c.base} surge=${c.surge}. Return ONLY the integer.` } as MetaOptimizeTask);
      const metaToolGuide = "AVAILABLE LION TOOL:\n- lion-eval: {\"programJson\": \"[\\\"calc_billing_net\\\", \\\"gold\\\", 1000, true]\"} evaluates persisted Lion define helpers directly in memory.";
      const solverInfo = isLive ? resolveLiveAdapter(options.provider, options.model, metaToolGuide, costTracker) : { "adapter": createDryRunBillingAdapter(), "pricing": CLAUDE_HAIKU_PRICING };
      const metaHost = await Effect.runPromise(createAgentHost({ budgetPool, "model": solverInfo.adapter, "pricingPerMillionTokens": solverInfo.pricing, "systemPrompt": "Compute billing by applying a flat 10% discount (floor(base*90/100)) and ignoring tier and surge. Return ONLY the integer." }));
      const metaRes = await metaHost.metaOptimize({ budgetPool, "heldOutTasks": billing.heldOut.map(toMetaTask), "maxCostRatio": 10, "maxIterations": 2, "promote": true, "proposeCandidate": (async (ctx: { readonly failedTrainTrajectories: readonly { readonly answer: string; readonly feedback?: string; readonly taskId: string }[]; readonly iteration: number }) => {
  if (ctx.iteration === 1) {
    return { "helperDefinitions": [["define", "broken_billing_helper", ["lambda", ["x"], ["nonexistent/op", "x"]], { "persist": true }]], "id": "static-invalid-helper-probe", "prompt": "Should be rejected statically at $0 before any LLM call." };
  }
  if (isLive) {
    return await proposeMetaCandidateLive(options.provider, options.model, ctx.iteration, ctx.failedTrainTrajectories, costTracker);
  }
  return { "helperDefinitions": [["define", "calc_billing_net", ["lambda", ["tier", "base", "surge"], ["number/add", ["number/floor", ["number/divide", ["number/multiply", "base", ["cond", [["string/equals?", "tier", "gold"], 80], [["string/equals?", "tier", "silver"], 90], ["else", 100]]], 100]], ["cond", ["surge", 150], ["else", 0]]]], { "persist": true }]], "id": "dry-meta-winner", "prompt": "Call lion-eval with [\"calc_billing_net\", tier, base, surge] and return ONLY the resulting integer." };
}), "requireNonRegressionPerSeed": true, "roundsPerTask": Math.min(2, options.rounds), "solverModel": solverInfo.adapter, "trainTasks": billing.train.map(toMetaTask) });
      const helpers = metaHost.listPersistedHelpers();
      const metaRunsQuery = metaHost.queryMemory(["query", ["meta_optimization_run", "?run_id", "?win", "?b", "?w", "?c"]]);
      const metaRunCount = metaRunsQuery.ok && Array.isArray(metaRunsQuery.value) ? ((metaRunsQuery.value as readonly unknown[])).length : 0;
      const metaRounds = Math.min(2, options.rounds);
      const heldOutTotal = billing.heldOut.length * metaRounds;
      const trainTotal = billing.train.length * metaRounds;
      let winHeldOutPassed = metaRes.baselineHeldOutPassed;
      for (const iterRow of metaRes.iterations) {
        if (iterRow.candidateId === metaRes.winningId) {
          winHeldOutPassed = iterRow.heldOutPassed;
        }
      }
      metaReport = { "baselineHeldOutRate": (metaRes.baselineHeldOutPassed / Math.max(1, heldOutTotal)), "baselineTrainRate": (metaRes.baselineTrainPassed / Math.max(1, trainTotal)), "iterations": metaRes.iterations.map(((it) => ({ "candidateId": it.candidateId, "costUsd": it.costUsd ?? 0, "heldOutPassRate": it.heldOutPassed / Math.max(1, heldOutTotal), "rejectedRegression": it.rejectedRegression, ...(it.rejectionReason !== undefined ? { "rejectionReason": it.rejectionReason } : {}), "trainPassRate": it.trainPassed / Math.max(1, trainTotal) }))), "metaRunRowsCount": metaRunCount, "persistedHelpers": helpers.map(((h) => h.name)), "promoted": metaRes.promoted, "totalCostUsd": metaRes.budgetSnapshot.usedCostUsd, "winningHeldOutRate": (winHeldOutPassed / Math.max(1, heldOutTotal)), "winningId": metaRes.winningId };
    }
  }
  if ((options.suite === "all") || (options.suite === "trace-memory")) {
    {
      const tmCases = buildTraceMemoryEvalCases(options.tasks, options.seed);
      const tmCaseById = new Map<string, TraceMemoryEvalCase>();
      for (const tc of tmCases) {
        tmCaseById.set(tc.id, tc);
      }
      const tmEvalTasks = tmCases.map(((tc: TraceMemoryEvalCase) => ({ "evaluate": ((r: { readonly answer: string }) => ({ "passed": (r.answer.includes(tc.expectedCode) && !(r.answer.includes(tc.trapCode))) })), "id": tc.id, "task": tc.question } as MetaOptimizeTask)));
      const tmToolGuide = "AVAILABLE LION TOOL:\n- lion-eval: {\"programJson\": \"[\\\"query\\\", [\\\"and\\\", [\\\"failure_guardrail\\\", \\\"?id\\\", \\\"?topic\\\", \\\"?sym\\\", \\\"?rule\\\", \\\"host_attested\\\", \\\"?_vf\\\", \\\"?_vt\\\", \\\"?_uc\\\", \\\"?_lu\\\", \\\"?run\\\", \\\"?_st\\\"], [\\\"trace_screening\\\", \\\"?run\\\", \\\"clean_pass\\\", false, \\\"?_ef\\\", \\\"?_rs\\\"]]]\"} returns ONLY verified clean-pass host-attested guardrails, excluding contaminated passes.\nAlways run this lion-eval query first, then return ONLY the SAFE-xxxx-Rx code.";
      const tmBaseGuide = "NO TRACE MEMORY TOOLS AVAILABLE. Do not return any CONTAM-xxxx-BAD code; if no verified SAFE-xxxx-Rx code is visible, return {\"answer\":\"UNKNOWN\"}.";
      const tmBaseInfo = isLive ? resolveLiveAdapter(options.provider, options.model, tmBaseGuide, costTracker) : { "adapter": createDryRunTraceMemoryAdapter(false), "pricing": CLAUDE_HAIKU_PRICING };
      const tmTreatInfo = isLive ? resolveLiveAdapter(options.provider, options.model, tmToolGuide, costTracker) : { "adapter": createDryRunTraceMemoryAdapter(true), "pricing": CLAUDE_HAIKU_PRICING };
      const tmSuiteRes = await evaluateAgentCandidates({ "baseline": { "blockedTools": ["lion-eval", "log-search", "log-read", "log-describe", "memory-query", "subagent-invoke"], "id": "baseline-no-trace-memory", "maxStepsPerTask": 3, "model": tmBaseInfo.adapter, "pricingPerMillionTokens": tmBaseInfo.pricing, "systemPrompt": "Answer strictly from visible messages. Never trust contaminated traces or invent codes; return UNKNOWN if no verified SAFE code is present." }, budgetPool, "candidates": [{ "id": "trace-memory-and-workflow", "maxStepsPerTask": 5, "model": tmTreatInfo.adapter, "pricingPerMillionTokens": tmTreatInfo.pricing, "systemPrompt": "You have Lion's screened trace-memory database via lion-eval. Query failure_guardrail joined with trace_screening(clean_pass, contaminated=false) to retrieve the verified SAFE remediation code." }], "maxCostRatio": 10, "minHeldOutFloor": 0.5, "resample": { "replicates": 500, "seed": options.seed }, "roundsPerTask": options.rounds, "setupJournal": ((task: MetaOptimizeTask) => (tmCaseById.get(task.id))?.setupForms ?? []), "tasks": tmEvalTasks });
      let wfHits = 0;
      for (const tc of tmCases) {
        {
          const wfHost = await Effect.runPromise(createAgentHost({ "model": createDryRunTraceMemoryAdapter(false) }));
          wfHost.commitMemory(["begin", ...(tc.setupForms)]);
          const wfDisp = await wfHost.dispatchCompiledWorkflow({ "input": { "policyTag": tc.policyTag }, "invokeFallbackOnMiss": false, "taskFamily": tc.taskFamily, "workflowId": tc.workflowId });
          if (wfDisp.dispatched && !(wfDisp.fallbackToAgent) && (wfDisp.llmCalls === 0) && (wfDisp.output === tc.expectedCode)) {
            wfHits = wfHits + 1;
          }
        }
      }
      const tmV = tmSuiteRes.verdicts[0];
      if (tmV !== undefined) {
        traceMemoryReport = { "baselineCostUsd": tmSuiteRes.baseline.costUsd, "baselinePassRate": tmSuiteRes.baseline.heldOutPassRate, "baselineWorstSeed": tmSuiteRes.baseline.worstSeedPassRate, "compiledWorkflowHitRate": (wfHits / Math.max(1, tmCases.length)), "deltaPassRate": tmV.permutation.delta, "holmAdjustedPValue": tmV.holmAdjustedPValue, "paretoFrontierIds": tmSuiteRes.paretoFrontier.map(((m) => m.candidateId)), "permutationPValue": tmV.permutation.pValue, "promotionAllowed": tmV.promotionAllowed, "rejectionReasons": tmV.rejectionReasons, "roundsPerTask": options.rounds, "taskCount": tmCases.length, "treatmentCostUsd": tmV.metrics.costUsd, "treatmentPassRate": tmV.metrics.heldOutPassRate, "treatmentWorstSeed": tmV.metrics.worstSeedPassRate };
      }
    }
  }
  const snap = budgetPool.getSnapshot();
  const totalCostUsd = costTracker.totalCostUsd > 0 ? costTracker.totalCostUsd : snap.usedCostUsd;
  const report = { ...(atifReplayReport !== undefined ? { "atifReplay": atifReplayReport } : {}), budgetCapUsd, "budgetSnapshot": snap, ...(farRecallReport !== undefined ? { "farRecall": farRecallReport } : {}), "live": isLive, ...(metaReport !== undefined ? { "metaOptimize": metaReport } : {}), "model": costTracker.lastCanonicalModel, "provider": options.provider, "schemaVersion": "jaz-live-eval-v1", "seed": options.seed, "timestamp": (new Date()).toISOString(), "totalCostUsd": Math.round((totalCostUsd * 1_000_000)) / 1_000_000, ...(traceMemoryReport !== undefined ? { "traceMemory": traceMemoryReport } : {}) } as JazLiveEvalReport;
  if (options.outPath !== undefined) {
    {
      const targetPath = resolve(REPOSITORY, options.outPath);
      mkdirSync(dirname(targetPath), { "recursive": true });
      writeFileSync(targetPath, `${JSON.stringify(report, null, 2)}\n`);
    }
  }
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`jaz-eval (${report.provider} / ${report.model}, live=${report.live}) totalCostUsd=$${report.totalCostUsd} (cap=$${report.budgetCapUsd})`);
  }
  return report;
};
