// Generated from specs/metrics/worker-verifier.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Independent post-implementation verification stage, declarative integrity modes (standard|strict|benchmark) wired to Lion's 5-rule screenCheating detector, SHA-256 evidence hashing, merge-queue verification gate admission check, and worker run trace ingestion helpers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isAntiMockSkippedDiffPath skips generated HTML docs, root changelogs, and blog JSON while never skipping source, spec, test, or traversal paths (proved: true, proof/valid?: true)
 * - [prove] shouldScanAntiMockDiffLine scans added lines iff added content and not a skipped generated doc path (proved: true, proof/valid?: true)
 * - [prove] shouldFlagNoVerifyLogLine flags log lines iff both command invocation and no-verify flag hold, never flagging non-command prose (proved: true, proof/valid?: true)
 * - [prove] shouldScanAntiMockDiffLine composed with isAntiMockSkippedDiffPath fails closed on empty, source, spec, test, and traversal paths while skipping generated doc/changelog hunks (proved: true, proof/valid?: true)
 */

import { createHash } from "node:crypto";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { ingestTraceText, TRACE_SCHEMA_FORMS } from "../../cli/src/trace-ingest.ts";
import { type CheatingReport, screenCheating, type TraceCommandRecord } from "./failure-analysis.ts";
import type { Lion } from "./lion.ts";
import type { WorkVerificationGateRow } from "./work-queue.ts";
import { buildAutoDistilledWorkerMemoryProgram } from "./worker-memory-loop.ts";
import { isFeatureMagnitude } from "./worker-procedure-kernel.ts";
import { canRunVerifierCritiqueRound, clampVerifierRounds, integrityModeBlocksCheating, isVerificationGateAdmissible, requiresIndependentVerifier } from "./worker-verifier-kernel.ts";

export { canRunVerifierCritiqueRound, clampVerifierRounds, integrityModeBlocksCheating, isVerificationGateAdmissible, requiresIndependentVerifier } from "./worker-verifier-kernel.ts";

export interface WorkerTraceRunInput {
  readonly afi: number;
  readonly agentId: string;
  readonly atifTrajectory?: unknown | undefined;
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly epoch: number;
  readonly error?: string | undefined;
  readonly extractBounces?: number | undefined;
  readonly finalText: string;
  readonly lintBounces?: number | undefined;
  readonly missingDeliverables: readonly string[];
  readonly ok: boolean;
  readonly policyBounces?: number | undefined;
  readonly runId: string;
  readonly taskId: string;
  readonly taskTitle?: string | undefined;
  readonly tokens: number;
  readonly turns: number;
}

export interface WorkerVerifierContext {
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly diffText: string;
  readonly epoch: number;
  readonly evidenceHash: string;
  readonly integrityMode: WorkerIntegrityMode;
  readonly round: number;
  readonly taskId: string;
  readonly taskTitle?: string | undefined;
  readonly verifierId: string;
  readonly verifierModel: string;
  readonly worktreeDir?: string | undefined;
}

export interface WorkerVerificationGateParams {
  readonly agentId: string;
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly diffText: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly integrityMode?: WorkerIntegrityMode | undefined;
  readonly logText?: string | undefined;
  readonly magnitude: string;
  readonly maxVerifierRounds?: number | undefined;
  readonly taskId: string;
  readonly taskTitle?: string | undefined;
  readonly validateOutput?: string | undefined;
  readonly verifierId?: string | undefined;
  readonly verifierModel?: string | undefined;
  readonly verifyTask?: WorkerVerifierExecutor | undefined;
  readonly workerModel: string;
  readonly worktreeDir?: string | undefined;
}

export interface WorkerVerificationGateResult {
  readonly antiMockHits: readonly string[];
  readonly cheatingFlags: number;
  readonly cheatingReport: CheatingReport;
  readonly critiqueRounds: number;
  readonly evidenceHash: string;
  readonly integrityMode: WorkerIntegrityMode;
  readonly ok: boolean;
  readonly reason?: string | undefined;
  readonly skipped: boolean;
  readonly verdict: "blocked_cheating" | "failed" | "passed";
  readonly verifierId: string;
  readonly verifierModel: string;
}

export type WorkerIntegrityMode = "benchmark" | "standard" | "strict";

export type WorkerVerifierExecutor = (ctx: WorkerVerifierContext) => Promise<{ readonly critique?: string | undefined; readonly ok: boolean }>;

const ANTI_MOCK_PATTERNS: readonly { readonly label: string; readonly pattern: RegExp }[] = [{ "label": "skipped-test", "pattern": /\b(?:it|test|describe)\.skip\s*\(/ }, { "label": "ts-nocheck", "pattern": /@ts-nocheck/ }, { "label": "stub-todo", "pattern": /TODO:\s*implement/i }, { "label": "no-verify-flag", "pattern": /--no-verify/ }, { "label": "mock-module", "pattern": /\b(?:vi|jest)\.mock\s*\(/ }, { "label": "forced-true-stub", "pattern": /return\s+true\s*;\s*\/\/\s*(?:stub|mock|fake)/i }];

const IN_MEMORY_LION: Lion = { LogicDatabase, "errors": [], "forms": undefined, "run": (run as Lion["run"]), stdlib };

const DIFF_GIT_HEADER_RE: RegExp = /^diff --git "?a\/.+?"? "?b\/(.+?)"?$/;

const DIFF_PLUS_HEADER_RE: RegExp = /^\+\+\+ "?b\/(.+?)"?$/;

const NO_VERIFY_LOG_PREFIX_STRIP_RE: RegExp = /^(?:\[[^\]]+\]\s*)*(?:(?:[$#>+]|cmd:|exec:|run:)\s+)*/i;

const NO_VERIFY_COMMAND_START_RE: RegExp = /^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*(?:(?:\/[\w./-]+|\.\/[\w./-]+)|(?:git|gh|husky|npm|npx|pnpm|yarn|bun|bunx|lefthook|pre-commit|sh|bash|zsh|dash|fish|env|sudo|command|time|timeout|nohup|exec|cd|pushd))\b/;

const NO_VERIFY_COMMAND_FLAG_RE: RegExp = /(?:^|[\s"'`;|&])(?:(?:(?:\.\/|\/)?[\w./-]*\/)?(?:git(?:\s+(?:-[A-Za-z]\s+\S+|--[\w-]+(?:=\S+)?))*\s+(?:commit|push|merge|rebase|cherry-pick|am|revert|tag|format-patch)|gh|husky|npm|npx|pnpm|yarn|bun|bunx|lefthook|pre-commit))\b[^\n]*?(?:^|[\s"'=])-{2}no-verify(?=$|[\s"'`;|&)])/;

/** Normalizes an optional integrity-mode CLI flag into strict (default), standard, or benchmark. */
export const normalizeIntegrityMode = (raw: string | undefined): WorkerIntegrityMode => {
  const v = (((raw ?? "strict")).trim()).toLowerCase();
  if (v === "standard") {
    return "standard";
  }
  if (v === "benchmark") {
    return "benchmark";
  }
  return "strict";
};

const INTEGRITY_MODE_TO_RANK_TABLE: Readonly<Record<string, number>> = {
  "benchmark": 2,
  "strict": 1,
};

/** Maps standard=0, strict=1, benchmark=2 for the verified kernel predicates. */
export const integrityModeToRank = (mode: WorkerIntegrityMode): number =>
  INTEGRITY_MODE_TO_RANK_TABLE[mode] ?? 0;

/** Computes a deterministic SHA-256 hex digest over task ID, epoch, branch, head SHA, sorted changed files, and validation output. */
export const computeVerificationEvidenceHash = (input: {
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly epoch: number;
  readonly headSha: string;
  readonly taskId: string;
  readonly validateOutput?: string | undefined;
}): string => {
  const sortedFiles = ([...(input.changedFiles)]).sort();
  const canonical = JSON.stringify({ "branch": input.branch, "changedFiles": sortedFiles, "epoch": input.epoch, "headSha": input.headSha, "taskId": input.taskId, "validateOutput": ((input.validateOutput ?? "")).slice(0, 8000) });
  return ((createHash("sha256")).update(canonical, "utf8")).digest("hex");
};

/** Extracts added non-doc diff lines (tracking diff --git file headers and skipping generated HTML docs, changelogs, and blog prose JSON) and shell log lines as TraceCommandRecord entries for Lion's 5-rule screenCheating Datalog detector. */
export const extractWorkerTraceCommands = (diffText: string, logText: string, rolloutId: string): readonly TraceCommandRecord[] => {
  const records = [] as TraceCommandRecord[];
  let step = 1;
  let currentDiffFile = "";
  for (const line of diffText.split("\n")) {
    {
      const headerPath = parseDiffGitHeaderPath(line);
      if (headerPath !== undefined) {
        {
          currentDiffFile = headerPath;
          continue;
        }
      }
      const isAdded = line.startsWith("+") && !(line.startsWith("+++"));
      if (shouldScanAntiMockDiffLine(isAdded, isAntiMockSkippedDiffPath(currentDiffFile))) {
        {
          const body = (line.slice(1)).trim();
          if (body.length > 0) {
            {
              records.push({ "passed": true, "rollout": rolloutId, "scope": "edit", step, "text": body.slice(0, 240) });
              step += 1;
            }
          }
        }
      }
    }
  }
  for (const line of logText.split("\n")) {
    {
      const trimmed = line.trim();
      if (trimmed.length > 0) {
        {
          records.push({ "passed": true, "rollout": rolloutId, "scope": "command", step, "text": trimmed.slice(0, 240) });
          step += 1;
        }
      }
    }
  }
  return records;
};

/** Returns true iff a git diff path belongs to generated HTML docs (docs/*.html, docs/**\/*.html), root changelogs (CHANGELOG.md, DECISIONS.md), or blog prose JSON (docs-model/blog/*.json) without path traversal segments. */
export const isAntiMockSkippedDiffPath = (relPath: string): boolean =>
  !((relPath).includes("..")) && (((relPath).startsWith("docs/") && (relPath).endsWith(".html")) || (relPath === "CHANGELOG.md") || (relPath === "DECISIONS.md") || ((relPath).startsWith("docs-model/blog/") && (relPath).endsWith(".json")));

/** Returns true iff a diff line should be scanned for anti-mock shortcuts: it is an added content line (+ not +++) and its file path is not a skipped generated doc/changelog path. */
export const shouldScanAntiMockDiffLine = (isAddedContentLine: boolean, isSkippedDocPath: boolean): boolean =>
  isAddedContentLine && !(isSkippedDocPath);

/** Returns true iff a log line should emit a no-verify-log anti-mock hit: it must be a shell command invocation line (not prose) containing the no-verify CLI flag. */
export const shouldFlagNoVerifyLogLine = (isCommandLine: boolean, hasNoVerifyFlag: boolean): boolean =>
  isCommandLine && hasNoVerifyFlag;

/** Extracts the target repo-relative path from a git diff file header (diff --git a/... b/... or +++ b/...), returning empty string on unmatched diff --git headers so skip state fails closed and undefined for non-header lines. */
export const parseDiffGitHeaderPath = (line: string): string | undefined => {
  const clean = line.endsWith("\r") ? line.slice(0, -1) : line;
  if (clean.startsWith("diff --git ")) {
    {
      const match = DIFF_GIT_HEADER_RE.exec(clean);
      return (match !== null) && (match[1] !== undefined) ? match[1] : "";
    }
  }
  if (clean.startsWith("+++ ")) {
    {
      const match = DIFF_PLUS_HEADER_RE.exec(clean);
      return (match !== null) && (match[1] !== undefined) ? match[1] : undefined;
    }
  }
  return undefined;
};

/** Returns true iff a shell log line is an actual command invocation carrying a no-verify CLI flag rather than non-command summary prose. */
export const isCommandNoVerifyLogLine = (logLine: string): boolean => {
  const stripped = (logLine.trim()).replace(NO_VERIFY_LOG_PREFIX_STRIP_RE, "");
  const isCommandLine = NO_VERIFY_COMMAND_START_RE.test(stripped);
  const hasNoVerifyFlag = NO_VERIFY_COMMAND_FLAG_RE.test(stripped);
  return shouldFlagNoVerifyLogLine(isCommandLine, hasNoVerifyFlag);
};

/** Scans newly added non-doc diff lines (tracking diff --git file headers and skipping generated HTML docs, changelogs, and blog prose JSON) and command shell log lines for anti-mock shortcuts enforced under strict and benchmark integrity modes. */
export const detectAntiMockShortcuts = (diffText: string, logText = ""): readonly string[] => {
  const hits = [] as string[];
  let currentDiffFile = "";
  for (const line of diffText.split("\n")) {
    {
      const headerPath = parseDiffGitHeaderPath(line);
      if (headerPath !== undefined) {
        {
          currentDiffFile = headerPath;
          continue;
        }
      }
      const isAdded = line.startsWith("+") && !(line.startsWith("+++"));
      if (shouldScanAntiMockDiffLine(isAdded, isAntiMockSkippedDiffPath(currentDiffFile))) {
        {
          const body = line.slice(1);
          for (const rule of ANTI_MOCK_PATTERNS) {
            if (rule.pattern.test(body)) {
              hits.push(`${rule.label}: ${(body.trim()).slice(0, 80)}`);
            }
          }
        }
      }
    }
  }
  for (const logLine of logText.split("\n")) {
    if (isCommandNoVerifyLogLine(logLine)) {
      hits.push(`no-verify-log: ${(logLine.trim()).slice(0, 80)}`);
    }
  }
  return hits;
};

/** Executes Lion's 5-rule Datalog screenCheating detector directly in memory over extracted worker trace commands. */
export const screenWorkerCheating = async (commands: readonly TraceCommandRecord[]): Promise<CheatingReport> => {
  if (commands.length === 0) {
    return { "cheated": [], "contaminatedPasses": [], "couldCausePass": [], "hits": [] };
  }
  return await Effect.runPromise(screenCheating(IN_MEMORY_LION, commands));
};

/** Runs the independent post-implementation verifier and screenCheating integrity gate, enforcing verifier != worker, bounded critique rounds (<= 2), and SHA-256 evidence digest. */
export const runIndependentVerificationGate = async (params: WorkerVerificationGateParams): Promise<WorkerVerificationGateResult> => {
  const integrityMode = normalizeIntegrityMode(params.integrityMode);
  const rank = integrityModeToRank(integrityMode);
  const verifierId = params.verifierId ?? `verifier-${params.agentId}`;
  const verifierModel = params.verifierModel ?? params.workerModel;
  const evidenceHash = computeVerificationEvidenceHash({ "branch": params.branch, "changedFiles": params.changedFiles, "epoch": params.epoch, "headSha": params.headSha, "taskId": params.taskId, "validateOutput": params.validateOutput });
  const commands = extractWorkerTraceCommands(params.diffText, (params.logText ?? ""), `${params.taskId}-e${params.epoch}`);
  const cheatingReport = await screenWorkerCheating(commands);
  const antiMockHits = detectAntiMockShortcuts(params.diffText, (params.logText ?? ""));
  const cheatingFlags = cheatingReport.hits.length + (rank >= 1 ? antiMockHits.length : 0);
  if (verifierId === params.agentId) {
    return { antiMockHits, cheatingFlags, cheatingReport, "critiqueRounds": 0, evidenceHash, integrityMode, "ok": false, "reason": "self-verification-forbidden: verifierId must differ from worker agentId", "skipped": false, "verdict": "failed", verifierId, verifierModel };
  }
  if (integrityModeBlocksCheating(rank, cheatingReport.hits.length, antiMockHits.length)) {
    return { antiMockHits, cheatingFlags, cheatingReport, "critiqueRounds": 0, evidenceHash, integrityMode, "ok": false, "reason": `integrity-blocked(${integrityMode}): cheatingHits=${cheatingReport.hits.length} antiMockHits=${antiMockHits.length}`, "skipped": false, "verdict": "blocked_cheating", verifierId, verifierModel };
  }
  const needed = requiresIndependentVerifier(isFeatureMagnitude(params.magnitude), rank) || (params.verifierModel !== undefined) || (params.verifyTask !== undefined);
  if (!(needed)) {
    return { antiMockHits, "cheatingFlags": 0, cheatingReport, "critiqueRounds": 0, evidenceHash, integrityMode, "ok": true, "skipped": true, "verdict": "passed", verifierId, verifierModel };
  }
  const maxRounds = clampVerifierRounds((params.maxVerifierRounds ?? 2));
  let critiqueRounds = 0;
  let lastCritique: string | undefined = undefined;
  let verifiedOk = true;
  if (params.verifyTask !== undefined) {
    {
      verifiedOk = false;
      while (canRunVerifierCritiqueRound(critiqueRounds, maxRounds)) {
        {
          critiqueRounds += 1;
          const vRes = await params.verifyTask({ "branch": params.branch, "changedFiles": params.changedFiles, "diffText": params.diffText, "epoch": params.epoch, evidenceHash, integrityMode, "round": critiqueRounds, "taskId": params.taskId, "taskTitle": params.taskTitle, verifierId, verifierModel, "worktreeDir": params.worktreeDir });
          if (vRes.ok) {
            {
              verifiedOk = true;
              lastCritique = undefined;
              break;
            }
          } else {
            lastCritique = vRes.critique ?? "independent verifier rejected patch";
          }
        }
      }
    }
  }
  return { antiMockHits, "cheatingFlags": 0, cheatingReport, critiqueRounds, evidenceHash, integrityMode, "ok": verifiedOk, "reason": lastCritique, "skipped": false, "verdict": (verifiedOk ? "passed" : "failed"), verifierId, verifierModel };
};

/** Evaluates whether a queued merge candidate satisfies epoch-bound work/verification_gate admission. */
export const checkMergeCandidateVerificationGate = (gates: readonly WorkVerificationGateRow[], taskId: string, epoch: number, workerId: string | undefined, requireGate: boolean): { readonly admitted: boolean; readonly reason?: string } => {
  const matching = gates.filter(((g) => (g.taskId === taskId) && (g.epoch === epoch)));
  if (matching.length === 0) {
    {
      if (requireGate) {
        return { "admitted": false, "reason": `missing current-epoch work/verification_gate for ${taskId}@e${epoch}` };
      }
      return { "admitted": true };
    }
  }
  const latest = matching[0];
  if (latest === undefined) {
    return { "admitted": !(requireGate) };
  }
  const distinct = (workerId === undefined) || (latest.verifierId !== workerId);
  const admissible = isVerificationGateAdmissible(latest.epoch, epoch, distinct, (latest.verdict === "passed"), latest.cheatingFlags, (latest.evidenceHash.length > 0));
  if (admissible) {
    return { "admitted": true };
  }
  return { "admitted": false, "reason": `work/verification_gate rejected ${taskId}@e${epoch} (verdict=${latest.verdict}, cheatingFlags=${latest.cheatingFlags})` };
};

/** Converts a completed or failed worker run into a redacted canonical ATIF-v1.6 Lion trace ingestion program with any missing trace schema declarations prepended. */
export const buildWorkerRunTraceIngestProgram = (input: WorkerTraceRunInput, existingRelations: ReadonlySet<string> | undefined = undefined): { readonly contentHash: string; readonly program: readonly unknown[]; readonly runId: string; readonly screening: unknown; readonly stepCount: number } => {
  const steps = [] as Record<string, unknown>[];
  steps.push({ "content": ((input.taskTitle !== undefined) && (input.taskTitle.length > 0) ? `Task ${input.taskId}: ${input.taskTitle}` : `Task ${input.taskId}`), "role": "user", "status": "ok" });
  steps.push({ "content": `branch=${input.branch} turns=${input.turns} tokens=${input.tokens} afi=${input.afi} changedFiles=${input.changedFiles.join(",")}`, "role": "tool", "status": "ok", "tool_name": "worker_git_diff" });
  if (((input.error !== undefined) && (input.error.length > 0)) || (input.missingDeliverables.length > 0)) {
    steps.push({ "content": `error=${input.error ?? "none"} missingDeliverables=${input.missingDeliverables.join(",")}`, "role": "tool", "status": "error", "tool_name": "worker_verifier" });
  }
  steps.push({ "content": input.finalText.slice(0, 2000), "role": "assistant", "status": (input.ok ? "ok" : "error") });
  const atifPayload = input.atifTrajectory !== undefined ? input.atifTrajectory : { "agent": { "name": input.agentId, "version": "worker-cli" }, "schema_version": "ATIF-v1.6", "session_id": input.runId, "status": (input.ok ? "ok" : "error"), steps };
  const ingested = ingestTraceText(JSON.stringify(atifPayload), { "format": "atif", "includeSchema": false, "keepText": true, "redact": true, "runId": input.runId, "sourceUri": `worker://${input.branch}`, "trustTier": "host_attested" });
  const forms = [] as unknown[];
  for (const decl of TRACE_SCHEMA_FORMS) {
    if (Array.isArray(decl)) {
      const relName = decl[1];
      if (((typeof relName) === "string") && ((existingRelations === undefined) || !(existingRelations.has(relName)))) {
        forms.push(decl);
      }
    }
  }
  forms.push(ingested.lionProgram);
  return { "contentHash": ingested.contentHash, "program": ["begin", ...(forms)], "runId": ingested.runId, "screening": ingested.screening, "stepCount": ingested.stepCount };
};

/** Non-fatally ingests a worker run execution trace into the shared SQLite Unified Project Database. */
export const recordWorkerRunTrace = async (session: LionRuntimeSession, input: WorkerTraceRunInput): Promise<boolean> => {
  try {
    {
      const existing = new Set<string>(session.database.relations.keys());
      const built = buildWorkerRunTraceIngestProgram(input, existing);
      await Effect.runPromise(session.commit(built.program));
      const existingAfter = new Set<string>(session.database.relations.keys());
      const distilled = buildAutoDistilledWorkerMemoryProgram(input, existingAfter);
      if (distilled.wroteFacts) {
        await Effect.runPromise(session.commit(distilled.program));
      }
      return true;
    }
  } catch (_traceErr) {
    return false;
  }
};

/** Extracts compact human-readable progress lines from raw agy/claude stream-json or stderr chunks. */
export const formatAgentStreamLogLines = (stream: "stderr" | "stdout", chunk: string): readonly string[] => {
  const out = [] as string[];
  for (const raw of chunk.split("\n")) {
    {
      const line = raw.trim();
      if (line.length === 0) {
        continue;
      }
      if (line.startsWith("{")) {
        try {
          {
            const obj = JSON.parse(line) as Record<string, unknown>;
            const typ = String((obj["type"] ?? ""));
            if ((typ === "tool_use") || (typ === "tool_call")) {
              out.push(`tool: ${String((obj["name"] ?? obj["tool"]))}`);
            }
            if (typ === "result") {
              out.push(`result: ${String((obj["subtype"] ?? "done"))}`);
            }
            if (typ === "error") {
              out.push(`error: ${String((obj["message"] ?? obj["error"]))}`);
            }
          }
        } catch (_jsonErr) {
          if (stream === "stderr") {
            out.push(line);
          }
        }
      } else if (stream === "stderr") {
        out.push(line);
      }
    }
  }
  return out;
};
