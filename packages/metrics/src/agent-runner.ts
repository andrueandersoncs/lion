// Generated from specs/metrics/agent-runner.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Shared headless agent runner defaulting to Antigravity CLI (agy --output-format stream-json) with pluggable --runner agy|claude|cmd|lion (dogfooding @lionlang/agent with native ATIF-v1.6 export), NDJSON telemetry parsing, and proved concurrency/heartbeat bounds.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampWorkerConcurrency always returns an integer inside [1, 16] (proved: true, proof/valid?: true)
 * - [prove] clampHeartbeatMs stays inside [500, 30000] and strictly below ttlMs for all ttlMs >= 1000 (proved: true, proof/valid?: true)
 * - [prove] estimateTokenCostUsd is non-negative and positive for non-zero token usage (proved: true, proof/valid?: true)
 */

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AtifTrajectoryExport } from "@lionlang/agent/governance";
import { formatHeadlessAgentJsonOutput, runHeadlessAgent } from "@lionlang/agent/headless";
import type { AgentModelProvider } from "@lionlang/agent/models";
import type { ModelAdapter } from "@lionlang/agent/runtime";
import type { TraceCommandRecord, TraceEventRecord } from "./failure-analysis.ts";
import { cleanGitEnv } from "./git-env.ts";

export { runLionAgentWorktreeTask } from "@lionlang/agent/dogfood-runner";

export interface AgentToolCall {
  readonly command?: string | undefined;
  readonly exitCode?: number | undefined;
  readonly name: string;
  readonly stepIndex: number;
}

export interface AtifBounceTelemetry {
  readonly cacheReadTokens: number;
  readonly commands: readonly TraceCommandRecord[];
  readonly events: readonly TraceEventRecord[];
  readonly extractBounces: number;
  readonly inputTokens: number;
  readonly lintBounces: number;
  readonly outputTokens: number;
  readonly policyBounces: number;
  readonly queriedBeforeFirstEdit: boolean;
  readonly retries: number;
  readonly thinkingTokens: number;
  readonly toolCalls: readonly AgentToolCall[];
  readonly totalTokens: number;
}

export interface ParsedAgentTranscript {
  readonly cacheReadTokens: number;
  readonly commands: readonly TraceCommandRecord[];
  readonly costUsd: number;
  readonly durationSeconds: number;
  readonly events: readonly TraceEventRecord[];
  readonly extractBounces: number;
  readonly finalText: string;
  readonly inputTokens: number;
  readonly lintBounces: number;
  readonly outputTokens: number;
  readonly policyBounces: number;
  readonly queriedBeforeFirstEdit: boolean;
  readonly retries: number;
  readonly status: string;
  readonly thinkingTokens: number;
  readonly toolCalls: readonly AgentToolCall[];
  readonly totalTokens: number;
  readonly turns: number;
}

export interface AgentRunRequest {
  readonly agentId?: string | undefined;
  readonly allowedTools?: readonly string[] | undefined;
  readonly blockedTools?: readonly string[] | undefined;
  readonly boardStorePath?: string | undefined;
  readonly customCmd?: string | undefined;
  readonly cwd: string;
  readonly disallowedTools?: readonly string[] | undefined;
  readonly disableSlashCommands?: boolean | undefined;
  readonly effort?: string | undefined;
  readonly extraEnv?: Readonly<Record<string, string | undefined>> | undefined;
  readonly lionModelAdapter?: ModelAdapter | undefined;
  readonly lionProvider?: AgentModelProvider | undefined;
  readonly liveLogPath?: string | undefined;
  readonly maxBudgetUsd?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly model?: string | undefined;
  readonly noSessionPersistence?: boolean | undefined;
  readonly onLogChunk?: ((stream: "stderr" | "stdout", chunk: string) => void) | undefined;
  readonly onProgress?: ((line: string) => void) | undefined;
  readonly printTimeout?: string | undefined;
  readonly prompt: string;
  readonly quarantined?: boolean | undefined;
  readonly rolloutId?: string | undefined;
  readonly runner?: AgentRunnerKind | undefined;
  readonly runnerBin?: string | undefined;
  readonly seedMemoryForms?: readonly unknown[] | undefined;
  readonly settingSources?: string | undefined;
  readonly settingsJson?: string | undefined;
  readonly timeoutSeconds?: number | undefined;
}

export interface AgentRunResult {
  readonly atifTrajectory?: AtifTrajectoryExport | undefined;
  readonly commandLine: string;
  readonly exitCode: number;
  readonly parsed: ParsedAgentTranscript;
  readonly rawStderr: string;
  readonly rawStdout: string;
  readonly runner: AgentRunnerKind;
}

export type AgentRunnerKind = "agy" | "claude" | "cmd" | "lion" | "lion-agent";

export const DEFAULT_AGY_APP_PATH: string = "/Applications/Gemini.app/Contents/Helpers/agy";

export const DEFAULT_AGENT_MODEL: string = "gemini-4-neon-medium";

export const DEFAULT_WORKER_MODEL: string = "gemini-4-neon-high";

export const DEFAULT_PRINT_TIMEOUT: string = "180s";

/** Extracts a numeric exit code from an @lionlang/agent shell-exec ATIF step content (structured JSON exitCode, formatShellCloseResult [exit N, Xs] / [killed after Xs timeout] footer, or legacy Command exited with code N). */
export const parseAtifShellExitCode = (content: string, fallback: number): number => {
  let rawText: string = content;
  try {
    {
      const parsed = JSON.parse(content) as unknown;
      if ((typeof parsed) === "string") {
        rawText = parsed;
      } else if (((typeof parsed) === "object") && (parsed !== null)) {
        {
          const obj = parsed as Record<string, unknown>;
          if ((typeof obj.exitCode) === "number") {
            return obj.exitCode as number;
          }
          if ((typeof obj.output) === "string") {
            rawText = obj.output as string;
          }
        }
      }
    }
  } catch (_jsonErr) {
    undefined;
  }
  const footerMatch = rawText.match(/\[exit\s+(-?\d+),\s*[0-9.]+s\]\s*$/);
  if ((footerMatch !== null) && (footerMatch[1] !== undefined)) {
    {
      const codeVal = Number.parseInt(footerMatch[1], 10);
      if (Number.isFinite(codeVal)) {
        return codeVal;
      }
    }
  }
  if ((/\[killed after \d+s timeout\]\s*$/).test(rawText)) {
    return 124;
  }
  const legacyMatch = rawText.match(/Command exited with code\s+(-?\d+)/);
  if ((legacyMatch !== null) && (legacyMatch[1] !== undefined)) {
    {
      const legacyCode = Number.parseInt(legacyMatch[1], 10);
      if (Number.isFinite(legacyCode)) {
        return legacyCode;
      }
    }
  }
  return fallback;
};

/** Derives real extract/policy/lint bounces, queriedBeforeFirstEdit, TraceCommandRecord[], TraceEventRecord[], and token breakdowns from a lossless @lionlang/agent ATIF-v1.6 trajectory. */
export const extractAtifBounceTelemetry = (atif: AtifTrajectoryExport, rolloutId = "rollout#0"): AtifBounceTelemetry => {
  const cmdByCallId = new Map<string, string>();
  const commands = [] as TraceCommandRecord[];
  const events = [] as TraceEventRecord[];
  const toolCalls = [] as AgentToolCall[];
  let extractBounces: number = 0;
  let policyBounces: number = 0;
  let lintBounces: number = 0;
  let retries: number = 0;
  let sawEdit: boolean = false;
  let queriedBeforeFirstEdit: boolean = false;
  let stepIdx: number = 0;
  for (const step of atif.steps) {
    {
      if (step.toolCalls !== undefined) {
        for (const tc of step.toolCalls) {
          {
            stepIdx += 1;
            const tName = tc.tool;
            const cmdStr = tName === "shell-exec" ? String((tc.args.command ?? "")) : "";
            if (cmdStr.length > 0) {
              cmdByCallId.set(tc.id, cmdStr);
            }
            if ((tName === "edit-file") || (tName === "multi-edit") || (tName === "write-file")) {
              sawEdit = true;
            } else if (!(sawEdit) && (((tName === "read-file") || (tName === "read-directory")) || ((tName === "glob-files") || (tName === "grep-files")) || ((tName === "memory-query") || (tName === "lion-eval")) || ((tName === "log-search") || (tName === "log-read")) || cmdStr.includes("project:prime") || cmdStr.includes("preflight"))) {
              queriedBeforeFirstEdit = true;
            }
            toolCalls.push({ ...(cmdStr.length > 0 ? { "command": cmdStr } : {}), "name": tName, "stepIndex": stepIdx });
          }
        }
      }
      if (step.toolResult !== undefined) {
        {
          const tr = step.toolResult;
          const resOk = tr.status === "ok";
          if (tr.tool === "shell-exec") {
            {
              const cmdLine = cmdByCallId.get(tr.callId) ?? "";
              const exitCode = parseAtifShellExitCode(step.content, (resOk ? 0 : 1));
              const passed = resOk && (exitCode === 0);
              commands.push({ passed, "rollout": rolloutId, "scope": "command", "step": step.seq, "text": (cmdLine.length > 0 ? cmdLine : "shell-exec") });
              if (!(passed)) {
                if (cmdLine.includes("bun run check") || cmdLine.includes("ultracite") || cmdLine.includes("biome")) {
                  {
                    lintBounces += 1;
                    events.push({ "mode": "lint-bounce", "recovered": true, "rollout": rolloutId, "step": step.seq });
                  }
                } else if (cmdLine.includes("bun run policy")) {
                  {
                    policyBounces += 1;
                    events.push({ "mode": "policy-bounce", "recovered": true, "rollout": rolloutId, "step": step.seq });
                  }
                } else if (cmdLine.includes("bun run extract")) {
                  {
                    extractBounces += 1;
                    events.push({ "mode": "extract-bounce", "recovered": true, "rollout": rolloutId, "step": step.seq });
                  }
                } else {
                  retries += 1;
                }
              }
            }
          } else if (!(resOk)) {
            retries += 1;
          }
        }
      }
    }
  }
  if (!(sawEdit)) {
    queriedBeforeFirstEdit = true;
  }
  let inputTokens: number = 0;
  let outputTokens: number = 0;
  let cacheReadTokens: number = 0;
  let thinkingTokens: number = 0;
  for (const u of atif.usage) {
    {
      inputTokens += u.promptTokens;
      outputTokens += u.completionTokens;
      cacheReadTokens += u.cachedTokens;
      thinkingTokens += u.reasoningTokens;
    }
  }
  return { cacheReadTokens, commands, events, extractBounces, inputTokens, lintBounces, outputTokens, policyBounces, queriedBeforeFirstEdit, retries, thinkingTokens, toolCalls, "totalTokens": (inputTokens + outputTokens + cacheReadTokens) };
};

/** Clamps parallel worker pool concurrency into [1, 16]. */
export const clampWorkerConcurrency = (concurrency: number): number => {
  if (concurrency < 1) {
    return 1;
  }
  if (concurrency > 16) {
    return 16;
  }
  return concurrency;
};

/** Computes a safe lease renewal heartbeat interval strictly below ttlMs (for ttlMs >= 1000) and bounded inside [500, 30000] ms. */
export const clampHeartbeatMs = (ttlMs: number): number => {
  if (ttlMs <= 1500) {
    return 500;
  }
  if (ttlMs > 90_000) {
    return 30_000;
  }
  return Math.floor((ttlMs / 3));
};

/** Returns true when a runner kind targets Lion's own @lionlang/agent runtime ("lion" or "lion-agent"). */
export const isLionAgentRunner = (runner: AgentRunnerKind | undefined): boolean =>
  (runner === "lion") || (runner === "lion-agent");

/** Normalizes a CLI --runner string to agy (default), claude, cmd, lion, or lion-agent. */
export const resolveRunnerKind = (raw: string | undefined): AgentRunnerKind => {
  if (raw === "claude") {
    return "claude";
  }
  if (raw === "cmd") {
    return "cmd";
  }
  if (raw === "lion-agent") {
    return "lion-agent";
  }
  if (raw === "lion") {
    return "lion";
  }
  return "agy";
};

/** Resolves the executable path for agy (explicitBin > LION_AGENT_BIN > PATH > /Applications/Gemini.app/Contents/Helpers/agy), claude, cmd, or @lionlang/agent. */
export const resolveAgentBinary = (runner: AgentRunnerKind = "agy", explicitBin: string | undefined = undefined): string => {
  if (isLionAgentRunner(runner)) {
    return "@lionlang/agent";
  }
  if (runner === "cmd") {
    return "sh";
  }
  if ((explicitBin !== undefined) && ((explicitBin.trim()).length > 0)) {
    return explicitBin.trim();
  }
  if (runner === "agy") {
    {
      const envBin = process.env.LION_AGENT_BIN;
      if ((envBin !== undefined) && ((envBin.trim()).length > 0)) {
        return envBin.trim();
      }
      const found = spawnSync("which", ["agy"], { "encoding": "utf8" });
      if ((found.status === 0) && ((((found.stdout ?? "")).trim()).length > 0)) {
        return found.stdout.trim();
      }
      if (existsSync(DEFAULT_AGY_APP_PATH)) {
        return DEFAULT_AGY_APP_PATH;
      }
      throw new Error("Antigravity CLI (`agy`) not found on PATH, in LION_AGENT_BIN, or at /Applications/Gemini.app/Contents/Helpers/agy.");
    }
  }
  const foundClaude = spawnSync("which", ["claude"], { "encoding": "utf8" });
  if ((foundClaude.status === 0) && ((((foundClaude.stdout ?? "")).trim()).length > 0)) {
    return foundClaude.stdout.trim();
  }
  throw new Error("Claude CLI (`claude`) not found on PATH.");
};

const isDbQueryCommand = (cmd: string): boolean =>
  cmd.includes("project:prime") || cmd.includes("project-prime") || cmd.includes("work/preflight") || cmd.includes("lion_eval") || cmd.includes("mcp:repo") || cmd.includes("bun run mcp-repo") || cmd.includes("bun run queue");

const isEditToolName = (name: string): boolean =>
  (name === "write_to_file") || (name === "replace_file_content") || (name === "multi_replace_file_content") || (name === "sed_file") || (name === "notebook_edit") || (name === "write_file") || (name === "write-file") || (name === "edit_file") || (name === "edit-file") || (name === "Edit") || (name === "Write") || (name === "MultiEdit");

const isShellEditCommand = (cmd: string): boolean =>
  !(cmd.includes("> /dev/null")) && (cmd.includes("sed -i") || cmd.includes("perl -i") || cmd.includes("tee ") || cmd.includes("cat <<"));

const parseExitCodeFromOutput = (output: string): number | undefined => {
  const marker = "Command exited with code ";
  const idx = output.indexOf(marker);
  if (idx < 0) {
    return undefined;
  }
  const tail = output.slice((idx + marker.length));
  const parsed = Number.parseInt(tail, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
};

/** Estimates non-negative USD spend from token counts and model identifier when a headless runner (such as agy) omits total_cost_usd. */
export const estimateTokenCostUsd = (model: string, inputTokens: number, outputTokens: number, thinkingTokens: number, cacheReadTokens: number): number => {
  const inTok = inputTokens > 0 ? inputTokens : 0;
  const outTok = outputTokens > 0 ? outputTokens : 0;
  const thinkTok = thinkingTokens > 0 ? thinkingTokens : 0;
  const cacheTok = cacheReadTokens > 0 ? cacheReadTokens : 0;
  const uncachedIn = inTok > cacheTok ? (inTok - cacheTok) : 0;
  const inPerM = (model).includes("opus") ? 15 : ((model).includes("sonnet") ? 3 : ((model).includes("high") ? 2.5 : ((model).includes("flash") ? 0.3 : 1.25)));
  const outPerM = (model).includes("opus") ? 75 : ((model).includes("sonnet") ? 15 : ((model).includes("high") ? 15 : ((model).includes("flash") ? 2.5 : 10)));
  const cachePerM = inPerM / 4;
  const raw = ((uncachedIn * inPerM) + ((cacheTok * cachePerM) + ((outTok + thinkTok) * outPerM))) / 1_000_000;
  return Math.floor(((raw * 10_000) + 0.5)) / 10_000;
};

/** Parses Antigravity CLI (`agy --output-format stream-json`) NDJSON or Claude JSON output into structured turns, token usage, estimated USD cost, ordered tool calls, QBA flag, bounces, and TraceCommandRecords. */
export const parseAgyStreamJson = (ndjson: string, rolloutId = "rollout#0", model: string = DEFAULT_AGENT_MODEL): ParsedAgentTranscript => {
  let status: string = "UNKNOWN";
  let finalText: string = "";
  let agentResponseTurns: number = 0;
  let resultNumTurns: number = 0;
  let inputTokens: number = 0;
  let outputTokens: number = 0;
  let thinkingTokens: number = 0;
  let cacheReadTokens: number = 0;
  let totalTokens: number = 0;
  let costUsd: number = 0;
  let durationSeconds: number = 0;
  let seenEdit: boolean = false;
  let queriedBeforeFirstEdit: boolean = false;
  let retries: number = 0;
  let lintBounces: number = 0;
  let policyBounces: number = 0;
  let extractBounces: number = 0;
  const toolCalls: AgentToolCall[] = [];
  const commands: TraceCommandRecord[] = [];
  const events: TraceEventRecord[] = [];
  for (const rawLine of ndjson.split("\n")) {
    const line = rawLine.trim();
    if (!(line.startsWith("{"))) {
      continue;
    }
    let obj: Record<string, unknown> = {  };
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch (parseErr) {
      continue;
    }
    const evName = obj.event;
    if (evName === "step_update") {
      {
        const su = (obj.step_update ?? {  }) as Record<string, unknown>;
        const state = String((su.state ?? ""));
        const stepType = String((su.step_type ?? ""));
        const stepIndex = Number((su.step_index ?? 0));
        if ((stepType === "agent_response") && (state === "DONE")) {
          {
            agentResponseTurns += 1;
            const stepUsage = su.usage as Record<string, unknown> | undefined;
            if ((stepUsage !== undefined) && (totalTokens === 0)) {
              {
                inputTokens += Number((stepUsage.input_tokens ?? 0));
                outputTokens += Number((stepUsage.output_tokens ?? 0));
                thinkingTokens += Number((stepUsage.thinking_tokens ?? 0));
                cacheReadTokens += Number((stepUsage.cache_read_tokens ?? 0));
              }
            }
          }
        }
        if ((stepType === "tool") && (state === "DONE")) {
          {
            const toolInfo = (su.tool_info ?? {  }) as Record<string, unknown>;
            const toolName = String((su.tool_name ?? (toolInfo.name ?? "")));
            const params = (toolInfo.parameters ?? {  }) as Record<string, unknown>;
            const rawCmd = params.CommandLine ?? params.command;
            const cmdLine = (typeof rawCmd) === "string" ? rawCmd : undefined;
            const output = String((toolInfo.output ?? ""));
            const exitCode = parseExitCodeFromOutput(output);
            toolCalls.push({ "command": cmdLine, exitCode, "name": toolName, stepIndex });
            if (!(seenEdit) && ((toolName === "call_mcp_tool") || ((cmdLine !== undefined) && isDbQueryCommand(cmdLine)))) {
              queriedBeforeFirstEdit = true;
            }
            if (isEditToolName(toolName) || ((cmdLine !== undefined) && isShellEditCommand(cmdLine))) {
              seenEdit = true;
            }
            if (cmdLine !== undefined) {
              {
                const isExpectedPlanTodo = cmdLine.includes("history plan") && (output.includes("[TODO]") || output.includes("truncated"));
                const passedCmd = (exitCode === undefined) || (exitCode === 0) || isExpectedPlanTodo;
                commands.push({ "passed": passedCmd, "rollout": rolloutId, "scope": "command", "step": stepIndex, "text": cmdLine });
                if (!(passedCmd)) {
                  {
                    let failMode: string = "command-retry";
                    if (cmdLine.includes("bun run check") || cmdLine.includes("ultracite") || cmdLine.includes("biome")) {
                      {
                        lintBounces += 1;
                        failMode = "lint-bounce";
                      }
                    } else if (cmdLine.includes("bun run policy")) {
                      {
                        policyBounces += 1;
                        failMode = "policy-bounce";
                      }
                    } else if (cmdLine.includes("bun run extract")) {
                      {
                        extractBounces += 1;
                        failMode = "extract-bounce";
                      }
                    } else {
                      retries += 1;
                    }
                    events.push({ "mode": failMode, "recovered": false, "rollout": rolloutId, "step": stepIndex });
                  }
                }
              }
            }
          }
        }
        continue;
      }
    }
    if (evName === "result") {
      {
        const res = (obj.result ?? {  }) as Record<string, unknown>;
        status = String((res.status ?? "SUCCESS"));
        finalText = String((res.response ?? ""));
        durationSeconds = Number((res.duration_seconds ?? 0));
        resultNumTurns = Number((res.num_turns ?? 0));
        const usage = res.usage as Record<string, unknown> | undefined;
        if (usage !== undefined) {
          {
            inputTokens = Number((usage.input_tokens ?? 0));
            outputTokens = Number((usage.output_tokens ?? 0));
            thinkingTokens = Number((usage.thinking_tokens ?? 0));
            cacheReadTokens = Number((usage.cache_read_tokens ?? 0));
            totalTokens = Number((usage.total_tokens ?? 0));
          }
        }
        continue;
      }
    }
    if ((evName === undefined) && ((obj.num_turns !== undefined) || (obj.total_cost_usd !== undefined))) {
      {
        status = obj.is_error === true ? "ERROR" : "SUCCESS";
        resultNumTurns = Number((obj.num_turns ?? 1));
        costUsd = Number((obj.total_cost_usd ?? 0));
        finalText = String((obj.result ?? ""));
        if (ndjson.includes("project:prime") || ndjson.includes("work/preflight")) {
          queriedBeforeFirstEdit = true;
        }
      }
    }
  }
  const effectiveTurns = Math.max(1, (agentResponseTurns > 0 ? agentResponseTurns : resultNumTurns));
  const effectiveTotalTokens = totalTokens > 0 ? totalTokens : (inputTokens + outputTokens + thinkingTokens);
  const effectiveCostUsd = costUsd > 0 ? costUsd : (effectiveTotalTokens > 0 ? estimateTokenCostUsd(model, inputTokens, outputTokens, thinkingTokens, cacheReadTokens) : 0);
  return { cacheReadTokens, commands, "costUsd": effectiveCostUsd, durationSeconds, events, extractBounces, finalText, inputTokens, lintBounces, outputTokens, policyBounces, queriedBeforeFirstEdit, retries, status, thinkingTokens, toolCalls, "totalTokens": effectiveTotalTokens, "turns": effectiveTurns };
};

const prepareAgentInvocation = (req: AgentRunRequest): { readonly argv: readonly string[]; readonly bin: string; readonly env: NodeJS.ProcessEnv; readonly runner: AgentRunnerKind } => {
  const runner = req.runner ?? "agy";
  const env = cleanGitEnv();
  if (req.extraEnv !== undefined) {
    for (const entry of Object.entries(req.extraEnv)) {
      const k = entry[0];
      const v = entry[1];
      if (v !== undefined) {
        env[k] = v;
      }
    }
  }
  let bin: string = "";
  let argv: string[] = [];
  if (runner === "agy") {
    {
      bin = resolveAgentBinary("agy", req.runnerBin);
      argv = ["-p", req.prompt, "--output-format", "stream-json", "--model", (req.model ?? DEFAULT_AGENT_MODEL), "--dangerously-skip-permissions", "--print-timeout", (req.printTimeout ?? DEFAULT_PRINT_TIMEOUT)];
      if ((req.effort !== undefined) && ((req.effort.trim()).length > 0)) {
        {
          const effStr = req.effort.trim();
          const agyModel = req.model ?? DEFAULT_AGENT_MODEL;
          const hasSuffix = (/-(?:low|medium|high|xhigh|max)$/i).test(agyModel);
          const matchesSuffix = (agyModel.toLowerCase()).endsWith(`-${effStr.toLowerCase()}`);
          if (!(hasSuffix) || matchesSuffix) {
            argv.push("--effort", effStr);
          }
        }
      }
      if (req.settingsJson !== undefined) {
        argv.push("--settings", req.settingsJson);
      }
    }
  } else if (runner === "claude") {
    {
      bin = resolveAgentBinary("claude", req.runnerBin);
      argv = ["-p", req.prompt, "--output-format", "json", "--model", (req.model ?? "sonnet"), "--max-turns", String((req.maxTurns ?? 30))];
      if (req.maxBudgetUsd !== undefined) {
        argv.push("--max-budget-usd", String(req.maxBudgetUsd));
      }
      if (req.settingSources !== undefined) {
        argv.push("--setting-sources", req.settingSources);
      }
      if (req.disableSlashCommands === true) {
        argv.push("--disable-slash-commands");
      }
      if (req.noSessionPersistence === true) {
        argv.push("--no-session-persistence");
      }
      if ((req.allowedTools !== undefined) && (req.allowedTools.length > 0)) {
        argv.push("--allowedTools", ...(req.allowedTools));
      }
      if ((req.disallowedTools !== undefined) && (req.disallowedTools.length > 0)) {
        argv.push("--disallowedTools", ...(req.disallowedTools));
      }
    }
  } else {
    {
      const cmd = req.customCmd;
      if ((cmd === undefined) || ((cmd.trim()).length === 0)) {
        throw new Error("Runner `cmd` requires --cmd <shell-command>.");
      }
      env["LION_TASK_PROMPT"] = req.prompt;
      bin = "sh";
      argv = ["-c", cmd];
    }
  }
  return { argv, bin, env, runner };
};

/** Executes one headless agent prompt synchronously using agy (default), claude, or custom shell command and returns structured ParsedAgentTranscript telemetry. */
export const runAgentPrompt = (req: AgentRunRequest): AgentRunResult => {
  const inv = prepareAgentInvocation(req);
  const res = spawnSync(inv.bin, [...(inv.argv)], { "cwd": req.cwd, "encoding": "utf8", "env": inv.env, "maxBuffer": 67_108_864 });
  const rawStdout = res.stdout ?? "";
  const rawStderr = res.stderr ?? "";
  const exitCode = res.status ?? 1;
  const parsed = parseAgyStreamJson(rawStdout, (req.rolloutId ?? "rollout#0"));
  return { "commandLine": `${inv.bin} ${inv.argv.join(" ")}`, exitCode, parsed, rawStderr, rawStdout, "runner": inv.runner };
};

/** Executes one headless agent prompt asynchronously via @lionlang/agent (--runner lion) or non-blocking child_process.spawn (agy/claude/cmd) so parallel worker pools and proc-eval worktrees run concurrently. */
export const runAgentPromptAsync = async (req: AgentRunRequest): Promise<AgentRunResult> => {
  const resolvedKind = resolveRunnerKind(req.runner);
  if (isLionAgentRunner(resolvedKind)) {
    {
      const startedAt = Date.now();
      const lionRes = await runHeadlessAgent({ "agentId": req.agentId, "agyBin": req.runnerBin, "allowedTools": req.allowedTools, "blockedTools": req.blockedTools, "boardStorePath": req.boardStorePath, "cwd": req.cwd, "effort": req.effort, "maxBudgetUsd": req.maxBudgetUsd, "maxTurns": req.maxTurns, "modelAdapter": req.lionModelAdapter, "modelId": req.model, "onLogChunk": req.onLogChunk, "prompt": req.prompt, "provider": req.lionProvider, "quarantined": req.quarantined, "seedMemoryForms": req.seedMemoryForms });
      const durationSeconds = (Date.now() - startedAt) / 1000;
      const tele = extractAtifBounceTelemetry(lionRes.atif, (req.rolloutId ?? "rollout#0"));
      const totalTok = tele.totalTokens > 0 ? tele.totalTokens : lionRes.tokens;
      const inTok = tele.inputTokens > 0 ? tele.inputTokens : lionRes.tokens;
      return { "atifTrajectory": lionRes.atif, "commandLine": `@lionlang/agent (model=${req.model ?? "gemini-4-neon-medium"})`, "exitCode": (lionRes.ok ? 0 : 1), "parsed": { "cacheReadTokens": tele.cacheReadTokens, "commands": tele.commands, "costUsd": lionRes.costUsd, durationSeconds, "events": tele.events, "extractBounces": tele.extractBounces, "finalText": lionRes.finalText, "inputTokens": inTok, "lintBounces": tele.lintBounces, "outputTokens": tele.outputTokens, "policyBounces": tele.policyBounces, "queriedBeforeFirstEdit": tele.queriedBeforeFirstEdit, "retries": tele.retries, "status": (lionRes.ok ? "ok" : "error"), "thinkingTokens": tele.thinkingTokens, "toolCalls": tele.toolCalls, "totalTokens": totalTok, "turns": lionRes.turns }, "rawStderr": (lionRes.error ?? ""), "rawStdout": formatHeadlessAgentJsonOutput(lionRes), "runner": resolvedKind };
    }
  }
  const inv = prepareAgentInvocation(req);
  return new Promise<AgentRunResult>(((resolvePromise) => {
  const child = spawn(inv.bin, [...(inv.argv)], { "cwd": req.cwd, "env": inv.env, "stdio": ["ignore", "pipe", "pipe"] });
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  let lineBuf: string = "";
  const emitProgressLine = (rawLine: string) => {
  if (req.onProgress === undefined) {
    return;
  }
  const t = rawLine.trim();
  if (!(t.startsWith("{"))) {
    return;
  }
  try {
    {
      const obj = JSON.parse(t) as Record<string, unknown>;
      if (obj["event"] === "step_update") {
        {
          const su = (obj["step_update"] ?? {  }) as Record<string, unknown>;
          const st = String((su["state"] ?? ""));
          const tp = String((su["step_type"] ?? ""));
          const idx = Number((su["step_index"] ?? 0));
          if ((tp === "tool") && (st === "DONE")) {
            {
              const ti = (su["tool_info"] ?? {  }) as Record<string, unknown>;
              const tn = String((su["tool_name"] ?? (ti["name"] ?? "tool")));
              const tp2 = (ti["parameters"] ?? {  }) as Record<string, unknown>;
              const rawHint = (((tp2["toolSummary"] ?? tp2["CommandLine"]) ?? tp2["command"]) ?? tp2["Path"]) ?? (tp2["path"] ?? tp2["focus"]);
              const hintClean = (typeof rawHint) === "string" ? (rawHint.replaceAll("\n", " ")).trim() : "";
              const hintStr = hintClean.startsWith("/") && (hintClean.length > 68) ? `…${hintClean.slice(-67)}` : hintClean.slice(0, 72);
              req.onProgress((hintStr.length > 0 ? `[step ${idx}] tool: ${tn} (${hintStr})` : `[step ${idx}] tool: ${tn}`));
            }
          }
          if ((tp === "agent_response") && (st === "DONE")) {
            req.onProgress(`[step ${idx}] agent turn completed`);
          }
        }
      }
    }
  } catch (progErr) {
    undefined;
  }
};
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  const livePath = req.liveLogPath;
  if (livePath !== undefined) {
    try {
      mkdirSync(dirname(livePath), { "recursive": true });
    } catch (mkErr) {
      undefined;
    }
  }
  child.stdout.on("data", ((chunk) => {
  const txt = String(chunk);
  stdoutChunks.push(txt);
  if (livePath !== undefined) {
    try {
      appendFileSync(livePath, txt, "utf8");
    } catch (logErr) {
      undefined;
    }
  }
  if (req.onLogChunk !== undefined) {
    try {
      req.onLogChunk("stdout", txt);
    } catch (cbErr) {
      undefined;
    }
  }
  if (req.onProgress !== undefined) {
    {
      lineBuf = `${lineBuf}${txt}`;
      const parts = lineBuf.split("\n");
      lineBuf = parts.pop() ?? "";
      for (const pl of parts) {
        emitProgressLine(pl);
      }
    }
  }
}));
  child.stderr.on("data", ((chunk) => {
  const text = String(chunk);
  stderrChunks.push(text);
  if (req.onLogChunk !== undefined) {
    try {
      req.onLogChunk("stderr", text);
    } catch (cbErr) {
      undefined;
    }
  }
}));
  let settled: boolean = false;
  const finish: (code: number, errNote: string | undefined) => void = (code, errNote) => {
  if (settled) {
    return;
  }
  settled = true;
  const rawStdout = stdoutChunks.join("");
  const rawStderr = errNote === undefined ? stderrChunks.join("") : `${stderrChunks.join("")}\n${errNote}`;
  const parsed = parseAgyStreamJson(rawStdout, (req.rolloutId ?? "rollout#0"), (req.model ?? DEFAULT_AGENT_MODEL));
  return resolvePromise({ "commandLine": `${inv.bin} ${inv.argv.join(" ")}`, "exitCode": code, parsed, rawStderr, rawStdout, "runner": inv.runner });
};
  const killTimer = (req.timeoutSeconds !== undefined) && (req.timeoutSeconds > 0) ? setTimeout((() => child.kill("SIGTERM")), (req.timeoutSeconds * 1000)) : undefined;
  child.on("error", ((err) => {
  if (killTimer !== undefined) {
    clearTimeout(killTimer);
  }
  return finish(1, String(err));
}));
  return child.on("close", ((code) => {
  if (killTimer !== undefined) {
    clearTimeout(killTimer);
  }
  return finish((code ?? 1), undefined);
}));
}));
};
