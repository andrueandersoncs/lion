// Generated from specs/agent/runtime-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure shell environment scrubbing, memory workspace prefix listing, and uniform head+tail middle truncation with lossless spill callback for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import type { JournalStore } from "@lionlang/core/logic/journal";

export { AGENT_CONTRACT_REFINEMENT_PROGRAM, filterShellEnv, listMemoryEntries, truncateMiddleWithSpill } from "./context-helpers.ts";

export interface ShellEnvironmentPolicy {
  readonly allowEnvKeys?: readonly string[];
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly inherit?: "all" | "core" | "none";
}

export interface MiddleTruncateOptions {
  readonly maxChars: number;
  readonly onSpill?: (spillId: string, fullText: string) => void;
  readonly spillId?: string;
}

export interface AgentContextMessage {
  readonly blocked?: boolean;
  readonly content: string;
  readonly encryptedReasoning?: string;
  readonly role: string;
  readonly seq: number;
  readonly tokens: number;
  readonly toolCallId?: string;
  readonly toolCalls?: readonly AgentToolCall[];
  readonly toolName?: string;
}

export interface AgentToolCall {
  readonly args: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly tool: string;
}

export interface AgentMemoryDecision {
  readonly choice: string;
  readonly id: string;
  readonly topic: string;
}

export interface AgentMemoryNote {
  readonly content: string;
  readonly id: string;
  readonly topic: string;
}

export interface AgentMemorySnapshot {
  readonly decisions: readonly AgentMemoryDecision[];
  readonly notes: readonly AgentMemoryNote[];
}

export interface AgentL0Entry {
  readonly content: string;
  readonly expiresAfterSeq: number | null;
  readonly id: string;
  readonly lastUsedSeq: number;
  readonly sourceSeqs: readonly number[];
  readonly topic: string;
  readonly usageCount: number;
}

export interface ConsolidationCheckpoint {
  readonly expected?: unknown;
  readonly goal: unknown;
  readonly id: string;
}

export interface ConsolidationVariant {
  readonly id: string;
  readonly program: unknown;
}

export interface ConsolidationVariantScore {
  readonly applied: boolean;
  readonly error?: string;
  readonly heldOutErrors: number;
  readonly heldOutPassed: number;
  readonly id: string;
  readonly rejectedRegression: boolean;
  readonly trainErrors: number;
  readonly trainPassed: number;
}

export interface ConsolidationResult {
  readonly baselineHeldOutErrors: number;
  readonly baselineTrainErrors: number;
  readonly promoted: boolean;
  readonly promotionError?: string;
  readonly revision: number;
  readonly scores: readonly ConsolidationVariantScore[];
  readonly winnerId: string | null;
}

export interface AgentCodeletFact {
  readonly codelet: string;
  readonly content: string;
  readonly priority: number;
  readonly topic: string;
  readonly turnSeq: number;
}

export interface CodeletReflexRequest {
  readonly kind: string;
  readonly priority: number;
  readonly prompt: string;
  readonly reflex: string;
  readonly turnSeq: number;
}

export interface CodeletReflexResponse {
  readonly content: string;
  readonly topic?: string;
}

export interface AgentModelPricing {
  readonly cachedInput: number;
  readonly input: number;
  readonly output: number;
}

export interface AgentResourceMeter {
  readonly activeTokens: number;
  readonly cacheHitPercent: number;
  readonly contextWindow?: number;
  readonly costUsd?: number;
  readonly elapsedSeconds: number;
  readonly totalCachedTokens: number;
  readonly totalCompletionTokens: number;
  readonly totalPromptTokens: number;
  readonly totalReasoningTokens: number;
  readonly turn: number;
}

export interface ShellExecResult {
  readonly durationMs: number;
  readonly exitCode: number;
  readonly killed: boolean;
  readonly output: string;
}

export interface ContextCurationRequest {
  readonly action: "omit" | "replace" | "restore";
  readonly reason?: string;
  readonly seqs: readonly number[];
  readonly summary?: string;
}

export interface ContextCurationResult {
  readonly action: "omit" | "replace" | "restore";
  readonly activeTokens: number;
  readonly error?: string;
  readonly ok: boolean;
  readonly revision: number;
  readonly seqs: readonly number[];
}

export interface AgentModelRequest {
  readonly codelets?: readonly AgentCodeletFact[];
  readonly compactionSummary?: string;
  readonly decisions: readonly AgentMemoryDecision[];
  readonly evictedL0Count?: number;
  readonly frozenMemory?: AgentMemorySnapshot;
  readonly l0Entries?: readonly AgentL0Entry[];
  readonly memoryDelta?: AgentMemorySnapshot;
  readonly messages: readonly AgentContextMessage[];
  readonly notes: readonly AgentMemoryNote[];
  readonly resourceMeter?: AgentResourceMeter;
  readonly systemPrompt?: string;
  readonly tailWarnings?: readonly string[];
  readonly turnSeq: number;
}

export interface AgentModelUsage {
  readonly cachedTokens?: number;
  readonly completionTokens?: number;
  readonly promptTokens?: number;
  readonly reasoningTokens?: number;
}

export interface AgentModelResponse {
  readonly encryptedReasoning?: string;
  readonly finishReason?: string;
  readonly model?: string;
  readonly reasoning?: string;
  readonly text?: string;
  readonly toolCalls?: readonly AgentToolCall[];
  readonly usage?: AgentModelUsage;
}

export interface AgentUsageSummary {
  readonly cachedTokens: number;
  readonly calls: number;
  readonly completionTokens: number;
  readonly promptTokens: number;
  readonly reasoningTokens: number;
}

export interface StoredToolRequestRow {
  readonly args: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly tool: string;
  readonly turn_seq: number;
}

export interface StoredToolResultRow {
  readonly call_id: string;
  readonly content: string;
  readonly seq: number;
  readonly status: string;
  readonly tool: string;
}

export interface StoredReasoningRow {
  readonly format: string;
  readonly trace: string;
  readonly turn_seq: number;
}

export interface FrozenMemoryEpoch {
  readonly cutoff: number;
  readonly decisionKeys: ReadonlyMap<string, string>;
  readonly noteKeys: ReadonlyMap<string, string>;
  readonly snapshot: AgentMemorySnapshot;
}

export interface ContextIndex {
  readonly encryptedByTurn: ReadonlyMap<number, string>;
  readonly repliedCallIds: ReadonlySet<string>;
  readonly reqsByTurn: ReadonlyMap<number, readonly StoredToolRequestRow[]>;
  readonly resultBySeq: ReadonlyMap<number, StoredToolResultRow>;
  readonly unsafeById: ReadonlyMap<string, string>;
}

export interface MultiEditOperation {
  readonly newString: string;
  readonly oldString: string;
}

export type AgentAutoCompactMode = "overflow_only" | "threshold";

export type OsSandboxMode = "auto" | "bwrap" | "none" | "sandbox-exec" | "unshare";

const SENSITIVE_ENV_KEY_RE = /(?:^|_)(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|PRIVATE)(?:$|_)/i;

const CORE_SHELL_ENV_KEYS = new Set(["HOME", "LANG", "LC_ALL", "PATH", "PWD", "SHELL", "TERM", "TMPDIR", "TZ", "USER"]);

export const DEFAULT_QUERY_LIMITS: ExecutionLimits = {"maxDurationMs":2000,"maxSteps":50000};

export const IGNORED_SEARCH_DIRS = new Set([".git", ".next", ".turbo", "dist", "node_modules"]);

export const MAX_GREP_FILE_BYTES: number = 524_288;

export const normalizeMemoryPrefix = (prefix: string): string => {
  if ((prefix === ".") || (prefix === "") || (prefix === "/")) {
    return "";
  }
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
};

const buildMiddleTextPreview = (serialized: string, maxChars: number, spillRef: string, keepBudget: number): string => {
  const budget = Math.max(0, keepBudget);
  const headLen = Math.ceil((budget / 2));
  const tailLen = Math.floor((budget / 2));
  const removed = Math.max(0, ((serialized.length - headLen) - tailLen));
  const marker = `\n…[${removed} chars truncated${spillRef}]…\n`;
  if (budget === 0) {
    return marker.slice(0, maxChars);
  }
  return `${serialized.slice(0, headLen)}${marker}${serialized.slice((serialized.length - tailLen))}`;
};

/** Type guard detecting whether an argument is a JournalStore rather than AgentHostOptions. */
export const isJournalStore = (value: unknown): value is JournalStore =>
  ((typeof value) === "object") && (value !== null) && ("append" in value) && ("readRange" in value);

/** Converts a workspace glob pattern (*, **, ?) into a confined RegExp matching POSIX relative paths. */
export const globPatternToRegExp = (pattern: string): RegExp => {
  const cleaned = ((pattern.trim()).replace(/\\/g, "/")).replace(/^\.\/+/, "");
  const effective = cleaned.length === 0 ? "*" : cleaned;
  const hasSlash = effective.includes("/");
  let re: string = "";
  let i: number = 0;
  while (i < effective.length) {
    {
      const ch = effective[i];
      if ((ch === "*") && (effective[(i + 1)] === "*")) {
        if (effective[(i + 2)] === "/") {
          {
            re = `${re}(?:.+/)?`;
            i += 3;
          }
        } else {
          {
            re = `${re}.*`;
            i += 2;
          }
        }
      } else if (ch === "*") {
        {
          re = `${re}[^/]*`;
          i += 1;
        }
      } else if (ch === "?") {
        {
          re = `${re}[^/]`;
          i += 1;
        }
      } else {
        {
          re = `${re}${((ch ?? "")).replace(/[.+^${}()|[\]\\]/g, "\\$&")}`;
          i += 1;
        }
      }
    }
  }
  const anchored = hasSlash ? `^${re}$` : `(?:^|/)${re}$`;
  return new RegExp(anchored);
};

/** Compiles a case-insensitive RegExp for grep-files, falling back safely to literal escaping on invalid regex input. */
export const compileSearchRegExp = (pattern: string): RegExp => {
  try {
    return new RegExp(pattern, "i");
  } catch (_err) {
    return new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
};

/** Matches lines in a single text file against a search RegExp and formats `path:line: snippet` hits up to maxRemaining. */
export const grepTextLines = (relPath: string, content: string, matcher: RegExp, maxRemaining: number): readonly string[] => {
  const hits = [] as string[];
  if (maxRemaining <= 0) {
    return hits;
  }
  const lines = content.split("\n");
  for (let li = 0; li < lines.length; li += 1) {
    {
      if (hits.length >= maxRemaining) {
        break;
      }
      const line = lines[li] ?? "";
      if (matcher.test(line)) {
        hits.push(`${relPath}:${li + 1}: ${line.slice(0, 240)}`);
      }
    }
  }
  return hits;
};

const normalizeSearchPrefix = (prefix: string): string => {
  const clean = ((prefix.trim()).replace(/\\/g, "/")).replace(/^\.\/+|\/$/g, "");
  if ((clean === "") || (clean === ".")) {
    return "";
  }
  return clean;
};

/** Lists in-memory workspace paths under an optional prefix matching a glob pattern. */
export const globMemoryFiles = (files: ReadonlyMap<string, string>, pattern: string, prefix = ".", maxResults = 100): readonly string[] => {
  const normPrefix = normalizeSearchPrefix(prefix);
  const re = globPatternToRegExp(pattern);
  const limit = Math.max(1, Math.min(500, Math.floor(maxResults)));
  const sorted = (Array.from(files.keys())).sort();
  const out = [] as string[];
  for (const key of sorted) {
    {
      if (out.length >= limit) {
        break;
      }
      const normKey = key.replace(/^\.\/+/, "");
      if ((normPrefix.length > 0) && !(((normKey === normPrefix) || normKey.startsWith(`${normPrefix}/`)))) {
        continue;
      }
      const rel = normPrefix.length > 0 ? (normKey === normPrefix ? normKey : normKey.slice((normPrefix.length + 1))) : normKey;
      if (re.test(rel)) {
        out.push(normKey);
      }
    }
  }
  return out;
};

/** Searches in-memory workspace file contents under an optional prefix with a regex or substring pattern. */
export const grepMemoryFiles = (files: ReadonlyMap<string, string>, pattern: string, prefix = ".", maxMatches = 50): string => {
  if ((pattern.trim()).length === 0) {
    return "No matches found.";
  }
  const normPrefix = normalizeSearchPrefix(prefix);
  const matcher = compileSearchRegExp(pattern);
  const limit = Math.max(1, Math.min(250, Math.floor(maxMatches)));
  const sorted = (Array.from(files.keys())).sort();
  const allHits = [] as string[];
  for (const key of sorted) {
    {
      const remaining = limit - allHits.length;
      if (remaining <= 0) {
        break;
      }
      const normKey = key.replace(/^\.\/+/, "");
      if ((normPrefix.length > 0) && !(((normKey === normPrefix) || normKey.startsWith(`${normPrefix}/`)))) {
        continue;
      }
      const text = files.get(key) ?? "";
      const hits = grepTextLines(normKey, text, matcher, remaining);
      for (const h of hits) {
        allHits.push(h);
      }
    }
  }
  return allHits.length === 0 ? "No matches found." : allHits.join("\n");
};

/** Atomically applies an ordered list of exact-match replacements to UTF-8 text; validates every edit matches uniquely before returning the updated content so partial edits never occur on error. */
export const applyMultiEditOperations = (contents: string, edits: readonly MultiEditOperation[]): string => {
  if (edits.length === 0) {
    throw new Error("multi-edit requires at least one edit operation.");
  }
  let current: string = contents;
  for (let ei = 0; ei < edits.length; ei += 1) {
    {
      const op = edits[ei];
      if (op === undefined) {
        continue;
      }
      const oldStr = op.oldString;
      if (oldStr.length === 0) {
        throw new Error(`multi-edit[${ei}]: oldString must be non-empty.`);
      }
      const parts = current.split(oldStr);
      if (parts.length !== 2) {
        throw new Error(`multi-edit[${ei}]: expected exactly 1 match for oldString (found ${parts.length - 1}).`);
      }
      current = `${parts[0] ?? ""}${op.newString}${parts[1] ?? ""}`;
    }
  }
  return current;
};

/** Builds optional OS-level process sandbox spawn command and args (macOS sandbox-exec Seatbelt, Linux bwrap, or unshare) for NodeShellAdapter. */
export const resolveOsSandboxSpawnArgs = (mode: OsSandboxMode | undefined, platform: string, shellBin: string, command: string, cwd: string): { readonly args: readonly string[]; readonly command: string; readonly sandbox: string } => {
  const effective = mode ?? "none";
  const chosen = effective === "auto" ? (platform === "darwin" ? "sandbox-exec" : (platform === "linux" ? "bwrap" : "none")) : effective;
  if (chosen === "sandbox-exec") {
    {
      const escapedCwd = (cwd.replaceAll("\\", "\\\\")).replaceAll("\"", "\\\"");
      const profile = `(version 1)(allow default)(deny network*)(deny file-write* (subpath "/"))(allow file-write* (subpath "${escapedCwd}") (subpath "/tmp") (subpath "/private/tmp") (subpath "/var/folders") (subpath "/dev/null"))`;
      return { "args": ["-p", profile, shellBin, "-lc", command], "command": "/usr/bin/sandbox-exec", "sandbox": "sandbox-exec" };
    }
  }
  if (chosen === "bwrap") {
    {
      return { "args": ["--unshare-net", "--die-with-parent", "--ro-bind", "/", "/", "--bind", cwd, cwd, "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--chdir", cwd, shellBin, "-lc", command], "command": "bwrap", "sandbox": "bwrap" };
    }
  }
  if (chosen === "unshare") {
    {
      return { "args": ["--net", "--map-root-user", shellBin, "-lc", command], "command": "unshare", "sandbox": "unshare" };
    }
  }
  return { "args": ["-lc", command], "command": shellBin, "sandbox": "none" };
};
