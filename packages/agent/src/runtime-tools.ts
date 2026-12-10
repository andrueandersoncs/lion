/**
 * Confined Node/memory workspace adapters, sandboxed shell adapter, line-range read-file slicing, bounded context grep, and runtime contract types extracted from runtime.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import type { JsonPatchOp } from "@lionlang/core/analysis/autofix";
import type { ActOutcome, ProposedAct } from "@lionlang/core/logic/reconcile";
import { Effect } from "effect";
import type { AgentBoardAdapter } from "./board.ts";
import { formatShellCloseResult } from "./context-helpers.ts";
import type {
  AgentHook,
  BudgetPool,
  BudgetPoolSnapshot,
} from "./governance.ts";
import {
  type AgentContextMessage,
  type AgentModelPricing,
  type AgentModelRequest,
  type AgentModelResponse,
  type AgentUsageSummary,
  applyMultiEditOperations,
  type CodeletReflexRequest,
  type CodeletReflexResponse,
  compileSearchRegExp,
  filterShellEnv,
  globPatternToRegExp,
  grepTextLines,
  IGNORED_SEARCH_DIRS,
  MAX_GREP_FILE_BYTES,
  type MultiEditOperation,
  type OsSandboxMode,
  resolveOsSandboxSpawnArgs,
  type ShellEnvironmentPolicy,
  type ShellExecResult,
} from "./runtime-helpers.ts";
import { buildMemoryWorkspace } from "./tool-and-status-helpers.ts";

export interface CodeletAdapter {
  readonly runReflex: (
    request: CodeletReflexRequest
  ) => Effect.Effect<CodeletReflexResponse, Error>;
}

export interface ExportDiagnosticBundleOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly extraSecrets?: readonly string[];
  readonly homeDir?: string;
  readonly outputPath?: string;
}

export interface AgentContractVerification {
  readonly refines: boolean;
  readonly valid: boolean;
}

export interface ToolCatalogEntry {
  readonly description: string;
  readonly directionSchema?: Readonly<Record<string, unknown>>;
  readonly name: string;
  readonly parametersJson: string;
}

export interface WorkspaceAdapter {
  readonly editFile: (
    path: string,
    oldString: string,
    newString: string
  ) => Effect.Effect<string, Error>;
  readonly globFiles?: (
    pattern: string,
    path?: string,
    maxResults?: number
  ) => Effect.Effect<readonly string[], Error>;
  readonly grepFiles?: (
    pattern: string,
    path?: string,
    maxMatches?: number,
    contextLines?: number,
    maxBytes?: number
  ) => Effect.Effect<string, Error>;
  readonly multiEdit?: (
    path: string,
    edits: readonly MultiEditOperation[]
  ) => Effect.Effect<string, Error>;
  readonly readDirectory: (
    path: string
  ) => Effect.Effect<readonly string[], Error>;
  readonly readFile: (path: string) => Effect.Effect<string, Error>;
  readonly writeFile?: (
    path: string,
    content: string
  ) => Effect.Effect<string, Error>;
}

export interface ShellAdapter {
  readonly defaultTimeoutS: number;
  readonly exec: (
    command: string,
    timeoutS: number
  ) => Effect.Effect<ShellExecResult, Error>;
  readonly maxTimeoutS: number;
  readonly preExec?: (command: string) => string | undefined;
}

export interface NodeShellAdapterOptions {
  readonly cwd?: string;
  readonly defaultTimeoutS?: number;
  readonly envPolicy?: ShellEnvironmentPolicy;
  readonly maxCaptureBytes?: number;
  readonly maxTimeoutS?: number;
  readonly osSandbox?: "auto" | "bwrap" | "none" | "sandbox-exec" | "unshare";
  readonly preExec?: (command: string) => string | undefined;
  readonly shell?: string;
}

export interface ModelAdapter {
  readonly close?: () => void;
  readonly generate: (
    request: AgentModelRequest
  ) => Effect.Effect<AgentModelResponse, Error>;
  readonly summarize: (
    messages: readonly AgentContextMessage[]
  ) => Effect.Effect<string, Error>;
}

export interface AgentCheckResult {
  readonly diagnostics: readonly {
    readonly at: string;
    readonly message: string;
    readonly source: "analyze" | "lint";
  }[];
  readonly ok: boolean;
  readonly patched?: unknown;
  readonly patches: readonly JsonPatchOp[];
}

export interface AgentTurnResult {
  readonly assistantMessages: readonly AgentContextMessage[];
  readonly executedActs: readonly ActOutcome[];
  readonly latency?: AgentPhaseLatency;
  readonly phase: string;
  readonly revision: number;
  readonly status: "bounded" | "idle";
  readonly steps: number;
  readonly unsafeTools: readonly {
    readonly id: string;
    readonly reason: string;
  }[];
}

export interface AgentHeldAction {
  readonly callId: string;
  readonly reason: string;
}

export interface AgentPendingApproval {
  readonly args: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly tool: string;
  readonly turnSeq: number;
}

export interface ChildPendingApproval {
  readonly args: Readonly<Record<string, unknown>>;
  readonly callId: string;
  readonly childRunId: string;
  readonly status: string;
  readonly tool: string;
}

export interface ChildPendingApprovalEvent {
  readonly args: Readonly<Record<string, unknown>>;
  readonly callId: string;
  readonly childRunId: string;
  readonly depth: number;
  readonly tool: string;
  readonly turnSeq: number;
}

export interface AgentStatus {
  readonly activeTokens: number;
  readonly compactionCutoff: number;
  readonly heldActions: readonly AgentHeldAction[];
  readonly paused: boolean;
  readonly pauseReasons: readonly string[];
  readonly pendingActs: readonly ProposedAct[];
  readonly pendingApprovals: readonly AgentPendingApproval[];
  readonly pendingChildApprovals: readonly ChildPendingApproval[];
  readonly phase: string;
  readonly revision: number;
  readonly unsafeTools: readonly {
    readonly id: string;
    readonly reason: string;
  }[];
}

export interface SubagentTrajectorySlice {
  readonly messages: readonly AgentContextMessage[];
  readonly toolResults: readonly {
    readonly callId: string;
    readonly content: string;
    readonly seq: number;
    readonly status: string;
    readonly tool: string;
  }[];
}

export interface ForkSubagentOptions {
  readonly shell?: ShellAdapter;
  readonly workspace?: WorkspaceAdapter;
  readonly workspaceRoot?: string;
}

export interface SubagentForkOptions extends ForkSubagentOptions {
  readonly allowedTools?: readonly string[];
  readonly blockedTools?: readonly string[];
  readonly board?: AgentBoardAdapter;
  readonly budgetPool?: BudgetPool;
  readonly hooks?: readonly AgentHook[];
  readonly inheritBudgetPool?: boolean;
  readonly maxDepth?: number;
  readonly maxReturnValidationRetries?: number;
  readonly maxToolSteps?: number;
  readonly model?: ModelAdapter;
  readonly name?: string;
  readonly onPendingApproval?: (event: ChildPendingApprovalEvent) => void;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly rejectFinishOnUnobservedOutput?: boolean;
  readonly returnSchema?: unknown;
  readonly scopedDefinitions?: readonly unknown[];
  readonly systemPrompt?: string;
  readonly validateReturn?: (
    parsed: unknown,
    rawText: string
  ) => string | undefined;
}

export interface SubagentInvokeRequest {
  readonly allowedTools?: readonly string[];
  readonly blockedTools?: readonly string[];
  readonly helperDefinitions?: readonly unknown[];
  readonly includeTrajectory?: boolean;
  readonly inheritConversation?: boolean;
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly instructions?: string;
  readonly maxSteps?: number;
  readonly model?: ModelAdapter;
  readonly name?: string;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly returnSchema?: unknown;
  readonly task: string;
  readonly validateReturn?: (
    parsed: unknown,
    rawText: string
  ) => string | undefined;
  readonly workspaceMode?: "inherit" | "worktree";
  readonly workspaceRoot?: string;
}

export interface SubagentInvokeResult {
  readonly answer: string;
  readonly depth: number;
  readonly error?: string;
  readonly ok: boolean;
  readonly parsed?: unknown;
  readonly runId: string;
  readonly status: "bounded" | "error" | "idle";
  readonly trajectory?: SubagentTrajectorySlice;
  readonly usage: AgentUsageSummary;
  readonly wipSaved?: boolean;
  readonly worktreeBranch?: string;
}

export interface MetaOptimizeTask {
  readonly evaluate: (result: SubagentInvokeResult) => {
    readonly feedback?: string;
    readonly passed: boolean;
    readonly score?: number;
  };
  readonly id: string;
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly task: string;
}

export interface MetaOptimizeCandidate {
  readonly helperDefinitions?: readonly unknown[];
  readonly id: string;
  readonly prompt: string;
}

export interface MetaOptimizeYardstickConfig {
  readonly budgetTrueEvalEquivalents?: number;
  readonly fidelityStatus: "invalidated" | "untested" | "validated";
  readonly minPassRate: number;
  readonly targetCategory?: string;
  readonly tasks: readonly MetaOptimizeTask[];
}

export interface MetaOptimizeRequest {
  readonly budgetPool: BudgetPool;
  readonly heldOutTasks: readonly MetaOptimizeTask[];
  readonly maxCostRatio?: number;
  readonly maxIterations?: number;
  readonly maxStepsPerTask?: number;
  readonly metaModel?: ModelAdapter;
  readonly minHeldOutPassRate?: number;
  readonly promote?: boolean;
  readonly proposeCandidate?: (context: {
    readonly bestPrompt: string;
    readonly failedTrainTrajectories: readonly {
      readonly answer: string;
      readonly feedback?: string;
      readonly taskId: string;
      readonly trajectory?: SubagentTrajectorySlice;
    }[];
    readonly iteration: number;
  }) => Promise<MetaOptimizeCandidate | null> | MetaOptimizeCandidate | null;
  readonly requireNonRegressionPerSeed?: boolean;
  readonly roundsPerTask?: number;
  readonly seedHelperDefinitions?: readonly unknown[];
  readonly seedPrompt?: string;
  readonly solverModel?: ModelAdapter;
  readonly trainTasks: readonly MetaOptimizeTask[];
  readonly validateHelpers?: boolean;
  readonly yardstick?: MetaOptimizeYardstickConfig;
}

export interface MetaOptimizeIterationScore {
  readonly candidateId: string;
  readonly costUsd?: number;
  readonly error?: string;
  readonly heldOutPassed: number;
  readonly heldOutTotal: number;
  readonly prompt: string;
  readonly rejectedRegression: boolean;
  readonly rejectionReason?: string;
  readonly roundHeldOutPassed?: readonly number[];
  readonly trainPassed: number;
  readonly trainTotal: number;
  readonly yardstickPruned?: boolean;
}

export interface MetaOptimizeResult {
  readonly baselineHeldOutPassed: number;
  readonly baselineTrainPassed: number;
  readonly budgetSnapshot: BudgetPoolSnapshot;
  readonly iterations: readonly MetaOptimizeIterationScore[];
  readonly promoted: boolean;
  readonly promotionError?: string;
  readonly revision: number;
  readonly winningHelperDefinitions: readonly unknown[];
  readonly winningId: string | null;
  readonly winningPrompt: string;
}

export interface AgentPhaseLatency {
  readonly modelMs: number;
  readonly parallelReadCalls: number;
  readonly parallelReadWaves: number;
  readonly reconcileMs: number;
  readonly toolMs: number;
  readonly totalTurns: number;
}

export type AgentApprovalMode = "all" | "mutating" | "none";

export type AgentApprovalAction = "approve" | "edit" | "skip";

export type PermissionRuleKind = "allow" | "ask" | "deny";

export type PermissionMatchMode = "any" | "contains" | "exact" | "prefix";

/** Canonicalizes a path for workspace confinement: resolves the longest existing ancestor through fs.realpathSync (so /var and /private/var, or any symlinked directory, compare equal) and re-appends the not-yet-existing tail, so paths a tool is about to create canonicalize the same way as existing ones. */
const canonicalizeWorkspacePath = (p: string): string => {
  let cur: string = resolve(p);
  const tail: string[] = [];
  while (!fs.existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) {
      return resolve(p);
    }
    tail.unshift(basename(cur));
    cur = parent;
  }
  return join(fs.realpathSync(cur), ...tail);
};

const resolveConfinedPath = (
  rootDir: string | undefined,
  targetPath: string
): string => {
  if (rootDir === undefined) {
    return targetPath;
  }
  const absRoot = canonicalizeWorkspacePath(rootDir);
  const absTarget = canonicalizeWorkspacePath(
    resolve(resolve(rootDir), targetPath)
  );
  const rel = relative(absRoot, absTarget);
  if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) {
    throw new Error(
      `Workspace path "${targetPath}" escapes isolated root "${absRoot}".`
    );
  }
  return absTarget;
};

const walkConfinedFiles = (
  baseAbs: string,
  rootAbs: string,
  maxFiles: number
): readonly {
  readonly absPath: string;
  readonly relBase: string;
  readonly relRoot: string;
}[] => {
  const out = [] as {
    readonly absPath: string;
    readonly relBase: string;
    readonly relRoot: string;
  }[];
  if (!fs.existsSync(baseAbs)) {
    return out;
  }
  const baseStat = fs.lstatSync(baseAbs);
  if (baseStat.isFile()) {
    return [
      {
        absPath: baseAbs,
        relBase: relative(dirname(baseAbs), baseAbs).replace(/\\/g, "/"),
        relRoot: relative(rootAbs, baseAbs).replace(/\\/g, "/"),
      },
    ];
  }
  const stack = [baseAbs];
  while (stack.length > 0 && out.length < maxFiles) {
    const dir = stack.pop();
    if (dir === undefined) {
      break;
    }
    let entries = [] as fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_readErr) {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const subdirs = [] as string[];
    for (const entry of entries) {
      if (out.length >= maxFiles) {
        break;
      }
      if (entry.isSymbolicLink()) {
        continue;
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_SEARCH_DIRS.has(entry.name)) {
          subdirs.push(full);
        }
      } else if (entry.isFile()) {
        out.push({
          absPath: full,
          relBase: relative(baseAbs, full).replace(/\\/g, "/"),
          relRoot: relative(rootAbs, full).replace(/\\/g, "/"),
        });
      }
    }
    for (let si = 0; si < subdirs.length; si += 1) {
      stack.push(subdirs[subdirs.length - 1 - si] ?? "");
    }
  }
  return out;
};

export const createNodeWorkspace = (rootDir?: string): WorkspaceAdapter => ({
  editFile: (path, oldString, newString) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => {
        const resolved = resolveConfinedPath(rootDir, path);
        const contents = fs.readFileSync(resolved, "utf8");
        const parts = contents.split(oldString);
        if (parts.length - 1 !== 1) {
          throw new Error(
            `Expected exactly one match for old-string in ${path}, found ${parts.length - 1}.`
          );
        }
        const updated = `${parts[0] ?? ""}${newString}${parts[1] ?? ""}`;
        fs.writeFileSync(resolved, updated);
        return updated;
      },
    }),
  readDirectory: (path) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => fs.readdirSync(resolveConfinedPath(rootDir, path)),
    }),
  readFile: (path) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => fs.readFileSync(resolveConfinedPath(rootDir, path), "utf8"),
    }),
  writeFile: (path, content) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => {
        const resolved = resolveConfinedPath(rootDir, path);
        fs.mkdirSync(dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, content, "utf8");
        return `Wrote ${content.length} bytes to ${path}`;
      },
    }),
  globFiles: (pattern: string, path = ".", maxResults = 100) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => {
        const rootAbs = canonicalizeWorkspacePath(rootDir ?? ".");
        const baseAbs = resolveConfinedPath(rootDir, path);
        const re = globPatternToRegExp(pattern);
        const limit = Math.max(1, Math.min(500, Math.floor(maxResults)));
        const walked = walkConfinedFiles(baseAbs, rootAbs, 5000);
        const matched = [] as string[];
        for (const item of walked) {
          if (matched.length >= limit) {
            break;
          }
          if (re.test(item.relBase)) {
            matched.push(item.relRoot);
          }
        }
        return matched;
      },
    }),
  grepFiles: (
    pattern: string,
    path = ".",
    maxMatches = 50,
    contextLines: number | undefined = undefined,
    maxBytes: number | undefined = undefined
  ) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => {
        const rootAbs = canonicalizeWorkspacePath(rootDir ?? ".");
        const baseAbs = resolveConfinedPath(rootDir, path);
        if (pattern.trim().length === 0) {
          return "No matches found.";
        }
        const matcher = compileSearchRegExp(pattern);
        const limit = Math.max(1, Math.min(250, Math.floor(maxMatches)));
        const walked = walkConfinedFiles(baseAbs, rootAbs, 5000);
        const allHits = [] as string[];
        for (const item of walked) {
          const remaining = limit - allHits.length;
          if (remaining <= 0) {
            break;
          }
          try {
            const st = fs.statSync(item.absPath);
            if (st.size > MAX_GREP_FILE_BYTES) {
              continue;
            }
            const text = fs.readFileSync(item.absPath, "utf8");
            if (text.includes("\u0000")) {
              continue;
            }
            const hits = grepTextLinesWithContext(
              text,
              matcher,
              item.relRoot,
              remaining,
              contextLines ?? 0
            );
            for (const h of hits) {
              allHits.push(h);
            }
          } catch (_skipErr) {}
        }
        return allHits.length === 0
          ? "No matches found."
          : formatGrepFilesOutput(allHits.join("\n"), maxBytes);
      },
    }),
  multiEdit: (path: string, edits: readonly MultiEditOperation[]) =>
    Effect.try({
      catch: (err: unknown) =>
        err instanceof Error ? err : new Error(String(err)),
      try: () => {
        const resolved = resolveConfinedPath(rootDir, path);
        const contents = fs.readFileSync(resolved, "utf8");
        const updated = applyMultiEditOperations(contents, edits);
        fs.writeFileSync(resolved, updated, "utf8");
        return `Applied ${edits.length} edit(s) to ${path}`;
      },
    }),
});

export const createNodeShellAdapter = (
  options: NodeShellAdapterOptions = {}
): ShellAdapter => {
  const maxTimeoutS = Math.max(1, Math.floor(options.maxTimeoutS ?? 300));
  const defaultTimeoutS = Math.min(
    maxTimeoutS,
    Math.max(1, Math.floor(options.defaultTimeoutS ?? 120))
  );
  const maxCaptureBytes = Math.max(
    4096,
    Math.floor(options.maxCaptureBytes ?? 1_048_576)
  );
  const shellBin = options.shell ?? "/bin/bash";
  const cwd = options.cwd ?? process.cwd();
  return {
    defaultTimeoutS,
    exec: (command, timeoutS) =>
      Effect.tryPromise({
        catch: (err) => (err instanceof Error ? err : new Error(String(err))),
        try: () =>
          runSpawnedShellCommand({
            clampedTimeoutS: Math.min(
              maxTimeoutS,
              Math.max(1, Math.floor(timeoutS))
            ),
            command,
            cwd,
            env: filterShellEnv(process.env, options.envPolicy),
            maxCaptureBytes,
            osSandbox: options.osSandbox,
            shellBin,
          }),
      }),
    maxTimeoutS,
    ...(options.preExec === undefined ? {} : { preExec: options.preExec }),
  };
};

const killShellProcessGroup = (child: ReturnType<typeof spawn>): void => {
  try {
    if (child.pid !== undefined) {
      process.kill(0 - child.pid, "SIGKILL");
      return;
    }
  } catch (_err) {}
  try {
    child.kill("SIGKILL");
  } catch (_err) {}
};

const runSpawnedShellCommand = (params: {
  readonly clampedTimeoutS: number;
  readonly command: string;
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly maxCaptureBytes: number;
  readonly osSandbox?: OsSandboxMode | undefined;
  readonly shellBin: string;
}): Promise<ShellExecResult> =>
  new Promise<ShellExecResult>((resolvePromise, rejectPromise) => {
    const startedAt = Date.now();
    const spawnPlan = resolveOsSandboxSpawnArgs(
      params.osSandbox,
      process.platform,
      params.shellBin,
      params.command,
      params.cwd
    );
    const child = spawn(spawnPlan.command, spawnPlan.args, {
      cwd: params.cwd,
      detached: true,
      env: params.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [] as Buffer[];
    let totalBytes = 0;
    let overflowed = false;
    const collect = (chunk: Buffer) => {
      const remaining = params.maxCaptureBytes - totalBytes;
      if (remaining <= 0) {
        overflowed = true;
        return;
      }
      const slice =
        chunk.length <= remaining ? chunk : chunk.subarray(0, remaining);
      chunks.push(slice);
      totalBytes += slice.length;
      if (chunk.length > remaining) {
        overflowed = true;
      }
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      return killShellProcessGroup(child);
    }, params.clampedTimeoutS * 1000);
    child.on("error", (err) => {
      clearTimeout(timer);
      return rejectPromise(err);
    });
    return child.on("close", (code) => {
      clearTimeout(timer);
      return resolvePromise(
        formatShellCloseResult({
          chunks,
          clampedTimeoutS: params.clampedTimeoutS,
          code,
          durationMs: Math.max(0, Date.now() - startedAt),
          killed,
          maxCaptureBytes: params.maxCaptureBytes,
          overflowed,
        })
      );
    });
  });

export const createMemoryWorkspace = (
  initialFiles: Readonly<Record<string, string>> = {}
): WorkspaceAdapter & { readonly files: Map<string, string> } =>
  buildMemoryWorkspace(initialFiles);

/** Creates a zeroed per-phase latency & parallel read-wave counter record. */
export const createEmptyPhaseLatency = (): AgentPhaseLatency => {
  return {
    modelMs: 0,
    parallelReadCalls: 0,
    parallelReadWaves: 0,
    reconcileMs: 0,
    toolMs: 0,
    totalTurns: 0,
  };
};

/** Slices UTF-8 file text by optional 1-indexed inclusive startLine/endLine range with a line-count header; returns raw content unchanged when both bounds are omitted. */
export const sliceReadFileContent = (
  content: string,
  startLine: number | undefined = undefined,
  endLine: number | undefined = undefined
): string => {
  if (startLine === undefined && endLine === undefined) {
    return content;
  }
  const lines = content.split("\n");
  const total = lines.length;
  const start = Math.max(
    1,
    Math.min(Math.max(1, total), Math.floor(startLine ?? 1))
  );
  const defaultEnd = Math.min(total, start + 249);
  const end = Math.max(
    start,
    Math.min(total, Math.floor(endLine ?? defaultEnd))
  );
  const sliced = lines.slice(start - 1, end);
  return `[lines ${start}-${end} of ${total}]\n${sliced.join("\n")}`;
};

/** Bounds grep-files output by optional maxBytes byte budget (clamped to [256, 65536]) while preserving raw output when maxBytes is omitted. */
export const formatGrepFilesOutput = (
  rawText: string,
  maxBytes: number | undefined = undefined
): string => {
  if (maxBytes === undefined || !Number.isFinite(maxBytes)) {
    return rawText;
  }
  const cap = Math.max(256, Math.min(65_536, Math.floor(maxBytes)));
  if (Buffer.byteLength(rawText, "utf8") <= cap) {
    return rawText;
  }
  const lines = rawText.split("\n");
  const kept = [] as string[];
  let usedBytes = 0;
  for (const line of lines) {
    const lineBytes = Buffer.byteLength(line, "utf8") + 1;
    if (kept.length > 0 && usedBytes + lineBytes > cap) {
      break;
    }
    kept.push(line);
    usedBytes += lineBytes;
  }
  return `${kept.join("\n")}\n...[grep-files truncated at ${cap} bytes]`;
};

/** Searches file text with optional bounded surrounding contextLines (0..5), delegating to grepTextLines when contextLines <= 0. */
export const grepTextLinesWithContext = (
  text: string,
  matcher: RegExp,
  relPath: string,
  remaining: number,
  contextLines = 0
): readonly string[] => {
  const ctx = Math.max(0, Math.min(5, Math.floor(contextLines)));
  if (ctx <= 0) {
    return grepTextLines(relPath, text, matcher, remaining);
  }
  const lines = text.split("\n");
  const hits = [] as string[];
  let matchedCount = 0;
  for (let i = 0; i < lines.length && matchedCount < remaining; i += 1) {
    const line = lines[i] ?? "";
    if (!matcher.test(line)) {
      continue;
    }
    matchedCount += 1;
    const lo = Math.max(0, i - ctx);
    const hi = Math.min(lines.length - 1, i + ctx);
    for (let j: number = lo; j <= hi; j += 1) {
      const sep = j === i ? ":" : "-";
      hits.push(`${relPath}${sep}${j + 1}${sep}${lines[j] ?? ""}`);
    }
  }
  return hits;
};
