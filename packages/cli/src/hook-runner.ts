/**
 * Composable multi-host agent hook runner for @lionlang/cli (SessionStart, PreInvocation, PreToolUse, PostToolUse, Stop, SubagentStop) with per-contributor AbortController/deadline isolation, dual commit queues, once-per-session deduplication, Antigravity PreInvocation spooling, host context budget caps, and fail-closed SubagentStop refusal.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import {
  COORD_PRETOOL_TIMEOUT_MS,
  type CoordPreToolDecision,
  decideCoordPreToolUse,
  isCoordReadToolName,
  isCoordWriteToolName,
  parseCoordEnforceMode,
  shouldEmitCoordBriefing,
} from "./agent-coord-kernel.ts";
import {
  appendCoordAgentEvent,
  checkAndAcquireCoordLock,
  formatCoordPeerBriefing,
  listUnreadCoordFeedMessages,
  normalizeRepoRelativePath,
  readCoordSnapshot,
  releaseCoordSessionLocks,
  resolveFastCoordRepoContext,
  updateCoordSessionBriefHash,
  upsertCoordSession,
} from "./agent-coord-sqlite.ts";
import {
  classifyHookExitCode,
  classifyHookOutcome,
  defaultEventDeadlineMs,
  deriveStopHookActive,
  effectiveContextCharLimit,
  HOOK_START_CONTEXT_TOKEN_CAP,
  type HookEvent,
  type HookHost,
  type HookOutcome,
  shouldDedupeKey,
  shouldSpoolAntigravityContext,
  truncateContextToLimit,
} from "./hook-kernel.ts";

export interface HookPayload {
  readonly continuationActive?: boolean;
  readonly conversationId?: string;
  readonly cwd?: string;
  readonly executionNum?: number;
  readonly file_path?: string;
  readonly gateFailed?: boolean;
  readonly lastUserInput?: string;
  readonly policyViolations?: readonly string[];
  readonly prompt?: string;
  readonly session_id?: string;
  readonly sessionId?: string;
  readonly stop_hook_active?: boolean;
  readonly tool_input?: Record<string, unknown>;
  readonly tool_name?: string;
  readonly toolCall?: {
    readonly id?: string;
    readonly name?: string;
    readonly args?: Record<string, unknown>;
  };
  readonly [key: string]: unknown;
}

export interface HookContribution {
  readonly alwaysCommit?: () => Promise<void> | void;
  readonly commit?: () => Promise<void> | void;
  readonly context?: string;
  readonly dedupeKey?: string;
  readonly preToolDecision?: CoordPreToolDecision;
  readonly preToolReason?: string;
  readonly reason?: string;
  readonly refuse?: boolean;
}

export interface HookRunContext {
  readonly cwd: string;
  readonly deadlineAt: number;
  readonly event: HookEvent;
  readonly host: HookHost;
  readonly payload: HookPayload;
  readonly sessionId: string;
  readonly signal: AbortSignal;
}

export interface HookContributor {
  readonly enforces?: boolean;
  readonly events: readonly HookEvent[];
  readonly id: string;
  readonly priority: number;
  readonly run: (
    ctx: HookRunContext
  ) => Promise<HookContribution | undefined> | HookContribution | undefined;
  readonly timeoutMs?: number;
}

export interface ContributorDiagnostic {
  readonly durationMs: number;
  readonly enforces: boolean;
  readonly id: string;
  readonly message?: string | undefined;
  readonly status: "ok" | "deduped" | "refused" | "error" | "timeout";
}

export interface HookRunOptions {
  readonly contributors?: readonly HookContributor[] | undefined;
  readonly cwd: string;
  readonly deadlineMs?: number | undefined;
  readonly event: HookEvent;
  readonly host: HookHost;
  readonly maxStartTokens?: number | undefined;
  readonly payload?: HookPayload | undefined;
  readonly persistSession?: boolean | undefined;
  readonly sessionId?: string | undefined;
}

export interface HookRunResult {
  readonly dedupedKeys: readonly string[];
  readonly diagnostics: readonly ContributorDiagnostic[];
  readonly durationMs: number;
  readonly emittedContext: string;
  readonly emittedKeys: readonly string[];
  readonly event: HookEvent;
  readonly exitCode: number;
  readonly host: HookHost;
  readonly hostOutput: Record<string, unknown>;
  readonly outcome: HookOutcome;
  readonly preToolDecision?: CoordPreToolDecision | undefined;
  readonly preToolReason?: string | undefined;
  readonly refusalReasons: readonly string[];
  readonly sessionId: string;
  readonly spooledContext: string;
  readonly stopHookActive: boolean;
}

/** Normalizes a session identifier into a safe filename stem capped at 64 characters. */
export const sanitizeSessionKey = (raw: string): string => {
  const trimmed = raw.trim();
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._-]/g, "_");
  const nonEmpty = cleaned.length === 0 ? "default" : cleaned;
  return nonEmpty.slice(0, 64);
};

/** Returns the gitignored session deduplication state path under .lion/cache/hooks/. */
export const sessionStateFilePath = (
  cwd: string,
  sessionId: string
): string => {
  return join(
    resolve(cwd),
    ".lion",
    "cache",
    "hooks",
    `${sanitizeSessionKey(sessionId)}.json`
  );
};

/** Returns the gitignored Antigravity pending context spool path under .lion/cache/antigravity/. */
export const antigravitySpoolFilePath = (
  cwd: string,
  sessionId: string
): string => {
  return join(
    resolve(cwd),
    ".lion",
    "cache",
    "antigravity",
    `${sanitizeSessionKey(sessionId)}.pending`
  );
};

/** Returns the gitignored per-session read-trace JSONL path under .lion/cache/traces/. */
export const readTraceFilePath = (cwd: string, sessionId: string): string => {
  return join(
    resolve(cwd),
    ".lion",
    "cache",
    "traces",
    `${sanitizeSessionKey(sessionId)}.jsonl`
  );
};

const readSessionSeenKeys = (cwd: string, sessionId: string): string[] => {
  const statePath = sessionStateFilePath(cwd, sessionId);
  if (!existsSync(statePath)) {
    return [] as string[];
  }
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as {
      readonly seenKeys?: unknown;
    };
    const rawKeys = parsed.seenKeys;
    if (!Array.isArray(rawKeys)) {
      return [] as string[];
    }
    return rawKeys.filter((k) => typeof k === "string") as string[];
  } catch (err) {
    return [] as string[];
  }
};

const writeSessionSeenKeys = (
  cwd: string,
  sessionId: string,
  seenKeys: readonly string[]
): void => {
  const statePath = sessionStateFilePath(cwd, sessionId);
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      `${JSON.stringify({ seenKeys }, null, 2)}\n`,
      "utf8"
    );
  } catch (err) {}
};

const appendAntigravitySpool = (
  cwd: string,
  sessionId: string,
  text: string,
  charLimit: number
): string => {
  const spoolPath = antigravitySpoolFilePath(cwd, sessionId);
  let prev = "";
  if (existsSync(spoolPath)) {
    try {
      prev = readFileSync(spoolPath, "utf8");
    } catch (err) {
      prev = "";
    }
  }
  const combined =
    prev.trim().length > 0 ? `${(prev).trim()}\n\n${text}` : text;
  const bounded = truncateContextToLimit(combined, charLimit);
  try {
    mkdirSync(dirname(spoolPath), { recursive: true });
    writeFileSync(spoolPath, bounded, "utf8");
  } catch (err) {}
  return bounded;
};

const flushAntigravitySpool = (cwd: string, sessionId: string): string => {
  const spoolPath = antigravitySpoolFilePath(cwd, sessionId);
  if (!existsSync(spoolPath)) {
    return "";
  }
  try {
    const text = readFileSync(spoolPath, "utf8");
    rmSync(spoolPath, { force: true });
    return text.trim();
  } catch (err) {
    return "";
  }
};

const extractToolName = (payload: HookPayload): string => {
  const tc = payload.toolCall;
  if (tc !== undefined && tc !== null && typeof tc.name === "string") {
    return tc.name;
  }
  if (typeof payload.tool_name === "string") {
    return payload.tool_name;
  }
  return "";
};

const extractToolArgsObject = (
  payload: HookPayload
): Record<string, unknown> | undefined => {
  const tc = payload.toolCall;
  if (
    tc !== undefined &&
    tc !== null &&
    typeof tc.args === "object" &&
    tc.args !== null
  ) {
    return tc.args;
  }
  const ti = payload.tool_input;
  if (ti !== undefined && typeof ti === "object" && ti !== null) {
    return ti;
  }
  return undefined;
};

const extractTargetFilePath = (payload: HookPayload): string => {
  const args = extractToolArgsObject(payload);
  if (args !== undefined) {
    const pathKeys = [
      "file_path",
      "Path",
      "path",
      "TargetFile",
      "AbsolutePath",
    ];
    for (const k of pathKeys) {
      const v = args[k];
      if (typeof v === "string" && v.length > 0) {
        return v;
      }
    }
  }
  if (typeof payload.file_path === "string") {
    return payload.file_path as string;
  }
  return "";
};

/** Formats the JSON stdout payload for Claude Code, Codex, or Antigravity hooks (emitting required decision on Antigravity PreToolUse, injectSteps on SessionStart/PreInvocation, and structured conflict deny/ask decisions). */
export const formatHostHookOutput = (
  host: HookHost,
  event: HookEvent,
  outcome: HookOutcome,
  emittedContext: string,
  refusalReasons: readonly string[],
  preToolDecision: CoordPreToolDecision | undefined = undefined,
  preToolReason: string | undefined = undefined
): Record<string, unknown> => {
  if (outcome === "refuse") {
    return {
      decision: "block",
      reason:
        refusalReasons.length > 0
          ? refusalReasons.join("; ")
          : "SubagentStop enforcing gate refused",
    };
  }
  if (
    event === "PreToolUse" &&
    (preToolDecision === "deny" || preToolDecision === "ask")
  ) {
    const reasonText =
      preToolReason ?? "Blocked by Lion peer coordination write lock";
    if (host === "antigravity") {
      return { decision: preToolDecision, reason: reasonText };
    }
    if (host === "claude") {
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: preToolDecision,
          permissionDecisionReason: reasonText,
        },
      };
    }
    return { decision: "block", reason: reasonText };
  }
  if (host === "antigravity" && event === "PreToolUse") {
    return { decision: "allow" };
  }
  if (emittedContext.length === 0) {
    return {};
  }
  if (host === "antigravity") {
    return {
      injectSteps: [{ systemMessage: { systemMessage: emittedContext } }],
    };
  }
  if (host === "claude") {
    return {
      hookSpecificOutput: {
        additionalContext: emittedContext,
        hookEventName: event,
      },
    };
  }
  return { additionalContext: emittedContext };
};

const runSingleContributor = async (
  contributor: HookContributor,
  baseCtx: Omit<HookRunContext, "signal">,
  budgetMs: number
): Promise<{
  readonly contribution?: HookContribution | undefined;
  readonly diagnostic: ContributorDiagnostic;
}> => {
  const enforces = !!contributor.enforces;
  const startedAt = Date.now();
  if (budgetMs <= 0) {
    return {
      diagnostic: {
        durationMs: 0,
        enforces,
        id: contributor.id,
        message: "deadline exceeded before contributor start",
        status: "timeout",
      },
    };
  }
  const ac = new AbortController();
  let timer = undefined as ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const rawResult = contributor.run({ ...baseCtx, signal: ac.signal });
    const isAsync =
      rawResult !== null &&
      rawResult !== undefined &&
      typeof (rawResult as { readonly then?: unknown }).then === "function";
    if (!isAsync) {
      return {
        contribution: rawResult as HookContribution | undefined,
        diagnostic: {
          durationMs: Date.now() - startedAt,
          enforces,
          id: contributor.id,
          status: "ok",
        },
      };
    }
    const timeoutPromise = new Promise((resolveTimeout) => {
      timer = setTimeout(() => {
        timedOut = true;
        ac.abort();
        return resolveTimeout(undefined);
      }, budgetMs);
    });
    const contribution = (await Promise.race([rawResult, timeoutPromise])) as
      | HookContribution
      | undefined;
    if (!(timer === undefined)) {
      clearTimeout(timer);
    }
    const now = Date.now();
    const elapsed = now - startedAt;
    if (timedOut || now > baseCtx.deadlineAt) {
      return {
        diagnostic: {
          durationMs: elapsed,
          enforces,
          id: contributor.id,
          message: `contributor exceeded deadline (${elapsed}ms)`,
          status: "timeout",
        },
      };
    }
    return {
      contribution,
      diagnostic: {
        durationMs: elapsed,
        enforces,
        id: contributor.id,
        status: "ok",
      },
    };
  } catch (err) {
    if (!(timer === undefined)) {
      clearTimeout(timer);
    }
    const elapsed = Date.now() - startedAt;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      diagnostic: {
        durationMs: elapsed,
        enforces,
        id: contributor.id,
        message: msg,
        status: "error",
      },
    };
  }
};

/** Executes matching HookContributors in deterministic priority order with per-contributor AbortController/deadline isolation, dual commit queues (commits vs alwaysCommits), once-per-session deduplication, Antigravity PreInvocation spooling, host context budget caps, and fail-closed SubagentStop exit-2 refusal. */
export const runContributors = async (
  options: HookRunOptions
): Promise<HookRunResult> => {
  const host = options.host;
  const event = options.event;
  const cwd = resolve(options.cwd);
  const payload = options.payload ?? {};
  const rawSession =
    options.sessionId ??
    payload.conversationId ??
    payload.session_id ??
    payload.sessionId ??
    "default";
  const sessionId = sanitizeSessionKey(rawSession);
  const deadlineMs = options.deadlineMs ?? defaultEventDeadlineMs(event);
  const maxTokens = options.maxStartTokens ?? HOOK_START_CONTEXT_TOKEN_CAP;
  const charLimit = effectiveContextCharLimit(host, maxTokens);
  const persistSession = options.persistSession !== false;
  const stopFlag = !!payload.stop_hook_active;
  const execNum =
    typeof payload.executionNum === "number"
      ? (payload.executionNum as number)
      : 0;
  const stopHookActive = deriveStopHookActive(host, stopFlag, execNum);
  const allContribs = options.contributors ?? DEFAULT_CONTRIBUTORS;
  const matching = [...allContribs]
    .filter((c) => c.events.includes(event))
    .sort((a, b) =>
      a.priority === b.priority
        ? a.id.localeCompare(b.id)
        : a.priority - b.priority
    );
  const seenKeys = persistSession
    ? readSessionSeenKeys(cwd, sessionId)
    : ([] as string[]);
  const dedupedKeys = [] as string[];
  const emittedKeys = [] as string[];
  const contextParts = [] as string[];
  const refusalReasons = [] as string[];
  const diagnostics = [] as ContributorDiagnostic[];
  const commits = [] as Array<() => Promise<void> | void>;
  const alwaysCommits = [] as Array<() => Promise<void> | void>;
  let enforcesFailure = false;
  let hadErrorOrTimeout = false;
  let preToolDecision = undefined as CoordPreToolDecision | undefined;
  let preToolReason = undefined as string | undefined;
  if (host === "antigravity" && event === "PreInvocation" && persistSession) {
    const flushed = flushAntigravitySpool(cwd, sessionId);
    if (flushed.length > 0) {
      contextParts.push(flushed);
    }
  }
  const startedAt = Date.now();
  const deadlineAt = startedAt + deadlineMs;
  for (const contrib of matching) {
    const remaining = deadlineAt - Date.now();
    const budget =
      contrib.timeoutMs === undefined
        ? remaining
        : Math.min(contrib.timeoutMs, remaining);
    const res = await runSingleContributor(
      contrib,
      { cwd, deadlineAt, event, host, payload, sessionId },
      budget
    );
    const diag = res.diagnostic;
    const out = res.contribution;
    if (diag.status === "error" || diag.status === "timeout") {
      hadErrorOrTimeout = true;
      diagnostics.push(diag);
      if (event === "SubagentStop" && diag.enforces) {
        enforcesFailure = true;
        refusalReasons.push(`${contrib.id}: ${diag.message ?? diag.status}`);
      }
      continue;
    }
    if (out === undefined) {
      diagnostics.push(diag);
      continue;
    }
    if (!(out.alwaysCommit === undefined)) {
      alwaysCommits.push(out.alwaysCommit);
    }
    if (!(out.commit === undefined)) {
      commits.push(out.commit);
    }
    if (event === "SubagentStop" && diag.enforces && out.refuse === true) {
      enforcesFailure = true;
      refusalReasons.push(out.reason ?? `${contrib.id} refused SubagentStop`);
      diagnostics.push({ ...diag, message: out.reason, status: "refused" });
      continue;
    }
    if (
      event === "PreToolUse" &&
      (out.preToolDecision === "deny" || out.preToolDecision === "ask") &&
      (preToolDecision === undefined || out.preToolDecision === "deny")
    ) {
      preToolDecision = out.preToolDecision;
      preToolReason = out.preToolReason;
    }
    const ctxText = typeof out.context === "string" ? out.context.trim() : "";
    const dKey = typeof out.dedupeKey === "string" ? out.dedupeKey.trim() : "";
    if (ctxText.length > 0 && shouldDedupeKey(dKey, seenKeys)) {
      dedupedKeys.push(dKey);
      diagnostics.push({ ...diag, status: "deduped" });
      continue;
    }
    if (ctxText.length > 0) {
      contextParts.push(ctxText);
      if (dKey.length > 0) {
        seenKeys.push(dKey);
        emittedKeys.push(dKey);
      }
    }
    diagnostics.push(diag);
  }
  if (!hadErrorOrTimeout) {
    for (const fn of commits) {
      try {
        await fn();
      } catch (err) {}
    }
  }
  for (const fn of alwaysCommits) {
    try {
      await fn();
    } catch (err) {}
  }
  if (persistSession && emittedKeys.length > 0) {
    writeSessionSeenKeys(cwd, sessionId, seenKeys);
  }
  const joinedContext = truncateContextToLimit(
    contextParts.join("\n\n"),
    charLimit
  );
  const hasContext = joinedContext.length > 0;
  const outcome = classifyHookOutcome(
    host,
    event,
    enforcesFailure,
    stopHookActive,
    hasContext
  );
  const exitCode = classifyHookExitCode(event, enforcesFailure, stopHookActive);
  let emittedContext = "";
  let spooledContext = "";
  if (outcome === "spooled" && shouldSpoolAntigravityContext(host, event)) {
    spooledContext = persistSession
      ? appendAntigravitySpool(cwd, sessionId, joinedContext, charLimit)
      : joinedContext;
  } else if (outcome !== "refuse") {
    emittedContext = joinedContext;
  }
  const hostOutput = formatHostHookOutput(
    host,
    event,
    outcome,
    emittedContext,
    refusalReasons,
    preToolDecision,
    preToolReason
  );
  return {
    dedupedKeys,
    diagnostics,
    durationMs: Date.now() - startedAt,
    emittedContext,
    emittedKeys,
    event,
    exitCode,
    host,
    hostOutput,
    outcome,
    preToolDecision,
    preToolReason,
    refusalReasons,
    sessionId,
    spooledContext,
    stopHookActive,
  };
};

const runSessionGroundingContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const convPath = join(ctx.cwd, ".lion", "conventions.md");
  const modelPath = join(ctx.cwd, ".lion", "model.json");
  const lexPath = join(ctx.cwd, ".lion", "lexicon.json");
  const lines = [] as string[];
  if (existsSync(modelPath)) {
    lines.push(
      "Lion living architecture active (.lion/model.json). Edit specs/*.lion.json, never generated TS."
    );
  }
  if (existsSync(convPath)) {
    try {
      const raw = readFileSync(convPath, "utf8");
      lines.push(truncateContextToLimit(raw.trim(), 1600));
    } catch (err) {}
  }
  if (existsSync(lexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(lexPath, "utf8")) as {
        readonly terms?: readonly {
          readonly name?: string;
          readonly definition?: string;
          readonly rejected?: readonly string[];
          readonly protected?: boolean;
          readonly lastNamedAt?: number;
        }[];
        readonly toolDefaults?: readonly {
          readonly name?: string;
          readonly definition?: string;
          readonly rejected?: readonly string[];
          readonly protected?: boolean;
          readonly lastNamedAt?: number;
        }[];
        readonly includeToolDefaults?: boolean;
      };
      const projTerms = Array.isArray(parsed.terms) ? parsed.terms : [];
      const useTerms =
        projTerms.length > 0
          ? projTerms
          : parsed.includeToolDefaults === true &&
              Array.isArray(parsed.toolDefaults)
            ? parsed.toolDefaults
            : [];
      const sorted = [...useTerms].sort((a, b) => {
        if (a.protected === true && b.protected !== true) {
          return -1;
        }
        if (a.protected !== true && b.protected === true) {
          return 1;
        }
        if ((a.lastNamedAt ?? 0) !== (b.lastNamedAt ?? 0)) {
          return (b.lastNamedAt ?? 0) - (a.lastNamedAt ?? 0);
        }
        return (a.name ?? "").localeCompare(b.name ?? "");
      });
      const lexLines = [] as string[];
      let usedChars = 0;
      for (const t of sorted) {
        const nm = (t.name ?? "").trim();
        if (nm.length === 0) {
          continue;
        }
        const def = (t.definition ?? "").trim();
        const rej = Array.isArray(t.rejected) ? t.rejected : [];
        const avoid = rej.length > 0 ? ` (avoid: ${rej.join(", ")})` : "";
        const fullLine = `- ${nm}: ${def}${avoid}`;
        const shortLine = `- ${nm}`;
        if (usedChars + fullLine.length + 1 <= 1800) {
          lexLines.push(fullLine);
          usedChars += fullLine.length + 1;
        } else if (usedChars + shortLine.length + 1 <= 1800) {
          lexLines.push(shortLine);
          usedChars += shortLine.length + 1;
        }
      }
      if (lexLines.length > 0) {
        lines.push(`Project Lexicon:\n${lexLines.join("\n")}`);
      }
    } catch (err) {}
  }
  if (lines.length === 0) {
    return undefined;
  }
  return { context: lines.join("\n"), dedupeKey: "session:grounding" };
};

const extractIncomingWriteText = (payload: HookPayload): string => {
  const ti = extractToolArgsObject(payload);
  if (ti === undefined) {
    return "";
  }
  const keys = [
    "content",
    "new_string",
    "Replacement",
    "Content",
    "CodeContent",
    "text",
  ];
  for (const k of keys) {
    const v = ti[k];
    if (typeof v === "string" && v.length > 0) {
      return v;
    }
  }
  return "";
};

const isVerifiedPreToolAdviceClass = (cls: string | undefined): boolean => {
  return (
    cls === "hand-list" ||
    cls === "exact-rule" ||
    cls === "structured-scalar" ||
    cls === "json-parser" ||
    cls === "migration-arrow"
  );
};

const isPathInsideScope = (targetFile: string, scope: string): boolean => {
  const norm = targetFile.replaceAll("\\", "/");
  if (scope.length === 0) {
    return true;
  }
  if (norm.startsWith(`${scope}/`) || norm.includes(`/${scope}/`)) {
    return true;
  }
  return false;
};

const isExcludedWriteAdvicePath = (targetFile: string): boolean => {
  const norm = targetFile.replaceAll("\\", "/");
  return /(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures?)\/|\.(?:test|spec|stories|e2e|gen)\.[^/.]+$/i.test(
    norm
  );
};

const runPreToolAdviceSnapshotContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const advicePath = join(ctx.cwd, ".lion", "advice.json");
  if (!existsSync(advicePath)) {
    return undefined;
  }
  const targetFile = extractTargetFilePath(ctx.payload);
  if (targetFile.length > 0 && isExcludedWriteAdvicePath(targetFile)) {
    return undefined;
  }
  const incomingText = extractIncomingWriteText(ctx.payload);
  try {
    const parsed = JSON.parse(readFileSync(advicePath, "utf8")) as {
      readonly version?: number;
      readonly head?: string;
      readonly importsOf?: Readonly<Record<string, readonly string[]>>;
      readonly arrows?: readonly {
        readonly from: string;
        readonly to: string;
        readonly scope: string;
        readonly directionality?: number;
        readonly files?: number;
      }[];
      readonly restatements?: readonly {
        readonly adviceClass: string;
        readonly bits?: number;
        readonly canonicalHome: string;
        readonly family: string;
        readonly files: readonly string[];
        readonly members: readonly string[];
        readonly message: string;
      }[];
      readonly items?: readonly {
        readonly adviceClass?: string;
        readonly family?: string;
        readonly files?: readonly string[];
        readonly message?: string;
      }[];
    };
    if (parsed.version !== undefined && parsed.version !== 2) {
      return undefined;
    }
    const arrows = parsed.arrows;
    if (Array.isArray(arrows) && incomingText.length > 0) {
      for (const arrow of arrows) {
        if (
          targetFile.length > 0 &&
          !isPathInsideScope(targetFile, arrow.scope)
        ) {
          continue;
        }
        const fromSpec = arrow.from;
        const parts = fromSpec.split("/");
        const stem = parts[parts.length - 1] ?? fromSpec;
        if (
          incomingText.includes("from ") &&
          (incomingText.includes(fromSpec) ||
            (stem.length >= 3 && incomingText.includes(`/${stem}`)))
        ) {
          return {
            context: `Mirrors [migration-arrow]: prefer importing ${arrow.to} instead of retired ${fromSpec} (scope: ${arrow.scope.length > 0 ? arrow.scope : "repo"}).`,
            dedupeKey: `advice:migration:${fromSpec}->${arrow.to}`,
          };
        }
      }
    }
    const restatements = parsed.restatements;
    if (Array.isArray(restatements) && incomingText.length > 0) {
      for (const r of restatements) {
        if (!isVerifiedPreToolAdviceClass(r.adviceClass)) {
          continue;
        }
        if (targetFile.length > 0 && targetFile.endsWith(r.canonicalHome)) {
          continue;
        }
        let hits = 0;
        for (const m of r.members) {
          if (m.length >= 2 && incomingText.includes(m)) {
            hits += 1;
          }
        }
        const needed = r.adviceClass === "hand-list" ? 3 : 1;
        if (hits >= needed) {
          return { context: r.message, dedupeKey: `advice:${r.family}` };
        }
      }
    }
    const importsOf = parsed.importsOf;
    if (
      importsOf !== undefined &&
      importsOf !== null &&
      targetFile.length > 0 &&
      incomingText.length > 0
    ) {
      const normTarget = targetFile.replaceAll("\\", "/");
      for (const entry of Object.entries(importsOf)) {
        const srcPath = entry[0];
        const deps = entry[1];
        if (!Array.isArray(deps)) {
          continue;
        }
        if (!deps.some((d) => normTarget.endsWith(d))) {
          continue;
        }
        const srcParts = srcPath.split("/");
        const srcBase = srcParts[srcParts.length - 1] ?? srcPath;
        const srcStem = srcBase.replace(/\.(?:ts|tsx)$/, "");
        if (
          srcStem.length >= 3 &&
          incomingText.includes("from ") &&
          incomingText.includes(srcStem)
        ) {
          return {
            context: `Mirrors [importsOf]: importing ${srcPath} from ${normTarget} would create a direct mutual import cycle (${srcPath} already imports ${normTarget}).`,
            dedupeKey: `advice:cycle:${normTarget}<->${srcPath}`,
          };
        }
      }
    }
    const items = parsed.items;
    if (!Array.isArray(items)) {
      return undefined;
    }
    for (const item of items) {
      if (
        item.adviceClass !== undefined &&
        !isVerifiedPreToolAdviceClass(item.adviceClass)
      ) {
        continue;
      }
      const files = item.files;
      const msg = item.message;
      if (typeof msg !== "string" || msg.length === 0) {
        continue;
      }
      const matches =
        targetFile.length === 0 ||
        !Array.isArray(files) ||
        files.some((f) => targetFile.endsWith(f));
      if (matches) {
        return {
          context: msg,
          dedupeKey: `advice:${item.family ?? "general"}`,
        };
      }
    }
    return undefined;
  } catch (err) {
    return undefined;
  }
};

const runPostToolSpecReminderContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const targetFile = extractTargetFilePath(ctx.payload);
  if (targetFile.includes("specs/") && targetFile.endsWith(".lion.json")) {
    return {
      context:
        "Lion spec edited: run `bun run extract --changed && bun run extract --check` to regenerate TypeScript targets and verify theorems.",
      dedupeKey: "posttool:spec-extract",
    };
  }
  return undefined;
};

const runPostToolReadTraceContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const toolName = extractToolName(ctx.payload);
  if (!isCoordReadToolName(toolName)) {
    return undefined;
  }
  const targetFile = extractTargetFilePath(ctx.payload);
  if (targetFile.length === 0) {
    return undefined;
  }
  const rootAbs = resolve(ctx.cwd);
  const targetAbs = resolve(rootAbs, targetFile);
  const relRaw = relative(rootAbs, targetAbs);
  if (relRaw.length === 0 || relRaw.startsWith("..")) {
    return undefined;
  }
  const normRel = relRaw.replaceAll("\\", "/");
  const tracePath = readTraceFilePath(rootAbs, ctx.sessionId);
  const sid = ctx.sessionId;
  return {
    alwaysCommit: () => {
      try {
        mkdirSync(dirname(tracePath), { recursive: true });
        const line = `${JSON.stringify({ at: Date.now(), kind: "read", path: normRel, sessionId: sid })}\n`;
        appendFileSync(tracePath, line, "utf8");
      } catch (err) {}
    },
  };
};

const runSubagentStopGateContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const payload = ctx.payload;
  if (payload.gateFailed === true) {
    return {
      reason: "SubagentStop gate failed by caller payload",
      refuse: true,
    };
  }
  if (
    Array.isArray(payload.policyViolations) &&
    payload.policyViolations.length > 0
  ) {
    return {
      reason: `SubagentStop policy violations: ${payload.policyViolations.join(", ")}`,
      refuse: true,
    };
  }
  const jsonChecks = [
    join(ctx.cwd, ".lion", "model.json"),
    join(ctx.cwd, ".lion", "evidence.json"),
  ];
  for (const p of jsonChecks) {
    if (existsSync(p)) {
      try {
        JSON.parse(readFileSync(p, "utf8"));
      } catch (err) {
        return {
          reason: `Invalid JSON in living architecture artifact: ${p}`,
          refuse: true,
        };
      }
    }
  }
  const gateFile = join(
    ctx.cwd,
    ".lion",
    "cache",
    "hooks",
    "subagent-gate.json"
  );
  if (existsSync(gateFile)) {
    try {
      const gateData = JSON.parse(readFileSync(gateFile, "utf8")) as {
        readonly passed?: boolean;
        readonly reason?: string;
        readonly violations?: readonly string[];
      };
      if (gateData.passed === false) {
        return {
          reason:
            gateData.reason ??
            (Array.isArray(gateData.violations)
              ? gateData.violations.join("; ")
              : "SubagentStop cached gate reported failure"),
          refuse: true,
        };
      }
    } catch (err) {
      return {
        reason: "Unreadable .lion/cache/hooks/subagent-gate.json (fail-closed)",
        refuse: true,
      };
    }
  }
  return undefined;
};

const coordAgentIdForHook = (host: HookHost, sessionId: string): string => {
  return `${host}:${sessionId.slice(0, 24)}`;
};

const extractUserIntent = (payload: HookPayload): string => {
  if (typeof payload.lastUserInput === "string") {
    return payload.lastUserInput;
  }
  if (typeof payload.prompt === "string") {
    return payload.prompt;
  }
  return "";
};

const runCoordSessionSyncContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const repoCtx = resolveFastCoordRepoContext(ctx.cwd, true);
  if (repoCtx === undefined) {
    return undefined;
  }
  const agentId = coordAgentIdForHook(ctx.host, ctx.sessionId);
  const intent = extractUserIntent(ctx.payload);
  try {
    const upserted = upsertCoordSession(repoCtx.storePath, {
      agentId,
      branch: repoCtx.branch,
      host: ctx.host,
      intent,
      status: "active",
      worktree: repoCtx.worktree,
    });
    const snap = readCoordSnapshot(repoCtx.storePath);
    const unread = listUnreadCoordFeedMessages(repoCtx.storePath, agentId, 6);
    const brief = formatCoordPeerBriefing(
      agentId,
      snap.sessions,
      snap.locks,
      unread
    );
    const forceEmit = ctx.event === "SessionStart";
    const hasContent = brief.text.length > 0;
    if (
      !shouldEmitCoordBriefing(
        hasContent,
        brief.briefHash,
        upserted.previousBriefHash,
        forceEmit
      )
    ) {
      if (!hasContent && upserted.previousBriefHash.length > 0) {
        updateCoordSessionBriefHash(repoCtx.storePath, agentId, "");
      }
      return undefined;
    }
    const storePath = repoCtx.storePath;
    const nextHash = brief.briefHash;
    return {
      alwaysCommit: () =>
        updateCoordSessionBriefHash(storePath, agentId, nextHash),
      context: brief.text,
    };
  } catch (err) {
    return undefined;
  }
};

const runCoordPreToolLockContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const toolName = extractToolName(ctx.payload);
  if (!isCoordWriteToolName(toolName)) {
    return undefined;
  }
  const repoCtx = resolveFastCoordRepoContext(ctx.cwd, false);
  if (repoCtx === undefined) {
    return undefined;
  }
  const rawTarget = extractTargetFilePath(ctx.payload);
  const relPath = normalizeRepoRelativePath(repoCtx.repoRoot, rawTarget);
  if (relPath.length === 0) {
    return undefined;
  }
  const agentId = coordAgentIdForHook(ctx.host, ctx.sessionId);
  const enforceMode = parseCoordEnforceMode(
    process.env.LION_COORD_LOCK_MODE ?? "deny"
  );
  try {
    const attempt = checkAndAcquireCoordLock(repoCtx.storePath, {
      acquireOnFree: true,
      agentId,
      branch: repoCtx.branch,
      mode: "write",
      path: relPath,
    });
    if (attempt.ok) {
      return undefined;
    }
    const first = attempt.conflicts[0];
    const peerId = first === undefined ? "peer" : first.lock.agentId;
    const peerPath = first === undefined ? relPath : first.lock.path;
    const peerSess = first === undefined ? undefined : first.session;
    const peerBranch =
      !(peerSess === undefined) && peerSess.branch.length > 0
        ? peerSess.branch
        : !(first === undefined) && first.lock.branch.length > 0
          ? first.lock.branch
          : "unknown";
    const peerIntent =
      !(peerSess === undefined) && peerSess.intent.length > 0
        ? ` — ${peerSess.intent}`
        : "";
    const reason = `[Lion Peer Lock] Active write lock on ${peerPath} held by ${peerId} (branch=${peerBranch})${peerIntent}. Coordinate via: bun run board post --author ${agentId} --mention ${peerId} --path ${relPath} --body "..." (or set LION_COORD_LOCK_MODE=advisory to bypass).`;
    const decision = decideCoordPreToolUse(true, true, enforceMode);
    if (decision === "deny" || decision === "ask") {
      return { preToolDecision: decision, preToolReason: reason };
    }
    return { context: reason, dedupeKey: `coord:lock:${peerId}:${relPath}` };
  } catch (err) {
    return undefined;
  }
};

const runCoordPostToolActivityContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const toolName = extractToolName(ctx.payload);
  if (!isCoordWriteToolName(toolName)) {
    return undefined;
  }
  const repoCtx = resolveFastCoordRepoContext(ctx.cwd, false);
  if (repoCtx === undefined) {
    return undefined;
  }
  const rawTarget = extractTargetFilePath(ctx.payload);
  const relPath = normalizeRepoRelativePath(repoCtx.repoRoot, rawTarget);
  if (relPath.length === 0) {
    return undefined;
  }
  const agentId = coordAgentIdForHook(ctx.host, ctx.sessionId);
  const storePath = repoCtx.storePath;
  const branch = repoCtx.branch;
  const worktree = repoCtx.worktree;
  const host = ctx.host;
  return {
    alwaysCommit: () => {
      try {
        upsertCoordSession(storePath, {
          agentId,
          branch,
          host,
          status: "active",
          worktree,
        });
        checkAndAcquireCoordLock(storePath, {
          acquireOnFree: true,
          agentId,
          branch,
          mode: "write",
          path: relPath,
        });
      } catch (err) {}
    },
  };
};

const runCoordStopReleaseContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const repoCtx = resolveFastCoordRepoContext(ctx.cwd, false);
  if (repoCtx === undefined) {
    return undefined;
  }
  const agentId = coordAgentIdForHook(ctx.host, ctx.sessionId);
  const storePath = repoCtx.storePath;
  return {
    alwaysCommit: () => {
      try {
        releaseCoordSessionLocks(storePath, agentId, "idle");
      } catch (err) {}
    },
  };
};

const runCoordEventLogContributor = (
  ctx: HookRunContext
): HookContribution | undefined => {
  const repoCtx = resolveFastCoordRepoContext(ctx.cwd, false);
  if (repoCtx === undefined) {
    return undefined;
  }
  const agentId = coordAgentIdForHook(ctx.host, ctx.sessionId);
  const toolName = extractToolName(ctx.payload);
  const rawTarget = extractTargetFilePath(ctx.payload);
  const relPath = normalizeRepoRelativePath(repoCtx.repoRoot, rawTarget);
  const pathOrTool = relPath.length > 0 ? `${toolName}:${relPath}` : toolName;
  const intent = extractUserIntent(ctx.payload);
  const detail =
    intent.length > 0 ? intent.slice(0, 220) : `${ctx.event} ${pathOrTool}`;
  const storePath = repoCtx.storePath;
  const branch = repoCtx.branch;
  const host = ctx.host;
  const eventKind = ctx.event;
  return {
    alwaysCommit: () => {
      try {
        appendCoordAgentEvent(storePath, {
          agentId,
          branch,
          detail,
          eventKind,
          host,
          pathOrTool,
        });
      } catch (err) {}
    },
  };
};

/** Reads optional piped UTF-8 stdin text (returns empty string immediately on a TTY). */
export const readOptionalStdinText = async (): Promise<string> => {
  if (process.stdin.isTTY) {
    return "";
  }
  const chunks = [] as Buffer[];
  for await (const chunk of process.stdin) {
    chunks.push(
      typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer)
    );
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** Safely parses a JSON hook payload string into a plain HookPayload record (returning {} on empty or invalid input). */
export const parseHookPayloadSafe = (raw: string): HookPayload => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {};
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as HookPayload;
    }
    return {};
  } catch (_err) {
    return {};
  }
};

export const DEFAULT_CONTRIBUTORS: readonly HookContributor[] = [
  {
    enforces: false,
    events: ["SessionStart", "PreInvocation"],
    id: "lion-coord-session-sync",
    priority: 5,
    run: runCoordSessionSyncContributor,
  },
  {
    enforces: false,
    events: ["SessionStart"],
    id: "lion-session-grounding",
    priority: 10,
    run: runSessionGroundingContributor,
  },
  {
    enforces: false,
    events: ["PreToolUse"],
    id: "lion-pretool-advice-snapshot",
    priority: 20,
    run: runPreToolAdviceSnapshotContributor,
    timeoutMs: 8,
  },
  {
    enforces: false,
    events: ["PreToolUse"],
    id: "lion-coord-pretool-lock",
    priority: 25,
    run: runCoordPreToolLockContributor,
    timeoutMs: COORD_PRETOOL_TIMEOUT_MS,
  },
  {
    enforces: false,
    events: ["PostToolUse"],
    id: "lion-posttool-spec-reminder",
    priority: 30,
    run: runPostToolSpecReminderContributor,
  },
  {
    enforces: false,
    events: ["PostToolUse"],
    id: "lion-coord-posttool-activity",
    priority: 35,
    run: runCoordPostToolActivityContributor,
  },
  {
    enforces: false,
    events: ["PostToolUse"],
    id: "lion-posttool-read-trace",
    priority: 40,
    run: runPostToolReadTraceContributor,
  },
  {
    enforces: false,
    events: [
      "SessionStart",
      "PreInvocation",
      "PreToolUse",
      "PostToolUse",
      "Stop",
      "SubagentStop",
    ],
    id: "lion-coord-event-log",
    priority: 45,
    run: runCoordEventLogContributor,
  },
  {
    enforces: false,
    events: ["Stop"],
    id: "lion-coord-stop-release",
    priority: 50,
    run: runCoordStopReleaseContributor,
  },
  {
    enforces: true,
    events: ["SubagentStop"],
    id: "lion-subagent-stop-gate",
    priority: 100,
    run: runSubagentStopGateContributor,
  },
];
