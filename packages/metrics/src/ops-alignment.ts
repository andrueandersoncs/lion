// Generated from specs/metrics/ops-alignment.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Selective live QA surface classification, awaiting_qa settlement and human approve/fail transitions, living user understanding/intention principles, and grounded Intent Alignment & Autonomy metrics for Lion Mission Control.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { gitExec } from "./hot-reload.ts";
import { alignmentMisalignmentWeight, buildQaVerificationTarget, classifyQaSurfaceFromPath, computeAlignmentScorePct, computeAutonomyRatePct, isValidGitCommitSha, mergeQaSurfaces, type OpsQaSurface, selectQaDiffMode, selectQaPreviewPathSource, shouldProposePrincipleFromMismatch, taskRequiresManualQa } from "./ops-kernel.ts";
import { extractTaskIdFromMergeItem, queryRows, settleMergeItemAndTaskAtomic, type WorkBriefRow, type WorkChildApprovalDecisionRow, type WorkMergeSettleRequest } from "./work-queue.ts";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";

export interface OpsQaSurfaceClassification {
  readonly inspectedPathCount?: number | undefined;
  readonly requiresManualQa: boolean;
  readonly surface: OpsQaSurface;
  readonly touchedSummary: string;
  readonly userFacingFiles: readonly string[];
}

export interface OpsPendingQaItem {
  readonly blogPath?: string | undefined;
  readonly changedFiles: readonly string[];
  readonly commitSha: string;
  readonly commitSubject: string;
  readonly diffPreview: string;
  readonly diffStat: string;
  readonly epoch: number;
  readonly fileStat: string;
  readonly landedMs: number;
  readonly surface: string;
  readonly taskId: string;
  readonly title: string;
  readonly touchedSummary: string;
  readonly verifyTarget: string;
}

export interface OpsQaCommitInspection {
  readonly blogPath?: string | undefined;
  readonly changedFiles: readonly string[];
  readonly commitSubject: string;
  readonly diffPreview: string;
  readonly diffStat: string;
  readonly fileStat: string;
  readonly verifyTarget: string;
}

export interface OpsQaReviewItem {
  readonly epoch: number;
  readonly mismatchKind: string;
  readonly note: string;
  readonly reviewedMs: number;
  readonly taskId: string;
  readonly verdict: string;
}

export interface OpsUserPrincipleItem {
  readonly active: boolean;
  readonly principleId: string;
  readonly statement: string;
  readonly status: "active" | "dismissed" | "paused" | "proposed";
  readonly title: string;
  readonly updatedMs: number;
}

export interface OpsIntentSignalItem {
  readonly aligned: boolean;
  readonly kind: string;
  readonly note: string;
  readonly recordedMs: number;
  readonly signalId: string;
  readonly taskId: string;
}

export interface OpsMismatchBreakdown {
  readonly defectRegression: number;
  readonly mentalModelGap: number;
  readonly overengineeredScope: number;
  readonly wrongIntent: number;
}

export interface OpsAlignmentSummary {
  readonly alignedCount: number;
  readonly autoDoneCount: number;
  readonly autonomyRatePct: number | null;
  readonly confidence: "high" | "low" | "medium" | "unmeasured";
  readonly firstPassQaPct: number | null;
  readonly intentAlignmentPct: number | null;
  readonly interventionsPerLandedTask: number;
  readonly manualQaDoneCount: number;
  readonly mentalModelClarityPct: number | null;
  readonly misalignedCount: number;
  readonly mismatchBreakdown: OpsMismatchBreakdown;
  readonly pendingQaCount: number;
  readonly pendingQaItems: readonly OpsPendingQaItem[];
  readonly preventableInterventionPct: number | null;
  readonly principles: readonly OpsUserPrincipleItem[];
  readonly proposedPrinciples: readonly OpsUserPrincipleItem[];
  readonly proposedPrinciplesCount: number;
  readonly ratedDecisions: number;
  readonly recentReviews: readonly OpsQaReviewItem[];
  readonly recentSignals: readonly OpsIntentSignalItem[];
  readonly totalLandedCount: number;
}

export const DEFAULT_USER_PRINCIPLES: readonly OpsUserPrincipleItem[] = [{ "active": true, "principleId": "p-single-queue-dod", "statement": "Merged into main (plus live manual QA for UI, user-facing, and CLI changes) is done; keep branch landing internal instead of exposing a separate merge queue.", "title": "Single Queue Definition of Done", "updatedMs": 0, "status": "active" }, { "active": true, "principleId": "p-minimal-human-intervention", "statement": "Maximize autonomy: only UI, user-facing, and CLI tasks pause in awaiting_qa for live QA; internal core, policy, compiler, test, and research tasks auto-complete on merge.", "title": "Minimal Human Intervention", "updatedMs": 0, "status": "active" }, { "active": true, "principleId": "p-workers-auto-drain", "statement": "Autonomous workers automatically claim, implement, verify, and land queued tasks without requiring manual start clicks.", "title": "Automatic Queue Drain", "updatedMs": 0, "status": "active" }, { "active": true, "principleId": "p-honest-mental-model", "statement": "Never show controls that contradict live state or fake alignment metrics; always explain plainly what changed, why, and how to verify it live.", "title": "Mental-Model Honest Controls", "updatedMs": 0, "status": "active" }];

const QA_COMMIT_INSPECTION_CACHE: Map<string, OpsQaCommitInspection> = new Map<string, OpsQaCommitInspection>();

const qStr = (s: string): readonly ["quote", string] =>
  ["quote", s];

/** Extracts write-scoped repository paths embedded in [scope:write:path1,path2,read:path3] directives inside a queued work/task title, ignoring read-only paths. */
export const extractWriteScopePathsFromTitle = (title: string): readonly string[] => {
  const out = [] as string[];
  let cursor: number = 0;
  while (cursor < title.length) {
    {
      const start = title.indexOf("[scope:", cursor);
      if (start < 0) {
        break;
      }
      const end = title.indexOf("]", start);
      if (end < 0) {
        break;
      }
      const body = (title.slice((start + 7), end)).trim();
      let mode: string = "write";
      for (const rawTok of body.split(",")) {
        {
          const tok = rawTok.trim();
          if (tok.length === 0) {
            continue;
          }
          if (tok.startsWith("write:")) {
            {
              mode = "write";
              const wp = (tok.slice(6)).trim();
              if (wp.length > 0) {
                out.push(wp);
              }
            }
          } else if (tok.startsWith("read:")) {
            mode = "read";
          } else if (mode === "write") {
            out.push(tok);
          }
        }
      }
      cursor = end + 1;
    }
  }
  return out;
};

/** Returns true iff a cleaned title token explicitly names a repository path under packages/, specs/, policy/, docs-model/, research/, or skills/. */
const isKnownRepoPathToken = (tok: string): boolean =>
  tok.startsWith("packages/") || tok.startsWith("specs/") || tok.startsWith("policy/") || tok.startsWith("docs-model/") || tok.startsWith("research/") || tok.startsWith("skills/");

/** Extracts explicit repository paths mentioned outside [scope:...] tags in a task title so unscoped tasks classify via the exact same path kernel as post-land merge-queue settlement. */
export const extractMentionedRepoPathsFromTitle = (title: string): readonly string[] => {
  const stripped = title.replace(new RegExp("\\[scope:[^\\]]*\\]", "gi"), " ");
  const parts = stripped.split(new RegExp("[\\s,;()\\[\\]{}`'\"+]+"));
  const out = [] as string[];
  for (const raw of parts) {
    {
      const tok = (raw.trim()).replace(new RegExp("^\\./|[.:]+$", "g"), "");
      if (isKnownRepoPathToken(tok)) {
        out.push(tok);
      }
    }
  }
  return out;
};

/** Normalizes a human QA failure mismatch category into one of the four certified misalignment kinds (defaulting unknown input to wrong_intent). */
export const normalizeMismatchKind = (raw: string): "defect_regression" | "mental_model_gap" | "overengineered_scope" | "wrong_intent" => {
  const norm = (raw.trim()).toLowerCase();
  if (norm === "mental_model_gap") {
    return "mental_model_gap";
  }
  if (norm === "defect_regression") {
    return "defect_regression";
  }
  if (norm === "overengineered_scope") {
    return "overengineered_scope";
  }
  return "wrong_intent";
};

/** Classifies a set of changed repository paths plus task title into its highest-priority QA surface and whether live manual QA is required. */
export const classifyPathsQaSurface = (paths: readonly string[], title: string): OpsQaSurfaceClassification => {
  let bestSurface: OpsQaSurface = "internal";
  let inspectedPathCount: number = 0;
  const ufSet = new Set<string>();
  for (const rawPath of paths) {
    {
      const p = rawPath.trim();
      if (p.length > 0) {
        {
          inspectedPathCount += 1;
          const surf = classifyQaSurfaceFromPath(p);
          if (surf !== "internal") {
            {
              ufSet.add(p);
              bestSurface = mergeQaSurfaces(bestSurface, surf);
            }
          }
        }
      }
    }
  }
  const ufFiles = (Array.from(ufSet)).sort();
  const requiresManualQa = taskRequiresManualQa(bestSurface, title);
  const touchedSummary = ufFiles.length > 4 ? `${(ufFiles.slice(0, 4)).join(", ")} (+${ufFiles.length - 4} more)` : (ufFiles.length > 0 ? ufFiles.join(", ") : (requiresManualQa ? "Tagged [qa:manual]" : "Internal changes only"));
  return { inspectedPathCount, requiresManualQa, "surface": bestSurface, touchedSummary, "userFacingFiles": ufFiles.slice(0, 12) };
};

/** Previews a queued task's expected QA tier using the exact same canonical path classifier as post-land merge-queue settlement: strictly honors explicit or inline [scope:write:...] paths (never overridden by prose keywords), falling back to explicitly mentioned repo paths only when no scope is declared. */
export const classifyTaskQaSurfacePreview = (title: string, scopePrefixes: readonly string[]): { readonly requiresManualQa: boolean; readonly surface: OpsQaSurface } => {
  const inlineScopes = extractWriteScopePathsFromTitle(title);
  const mentionedPaths = extractMentionedRepoPathsFromTitle(title);
  const source = selectQaPreviewPathSource(scopePrefixes.length, inlineScopes.length, mentionedPaths.length);
  const effectivePaths = source === "scope_paths" ? [...(scopePrefixes), ...(inlineScopes)] : (source === "mentioned_paths" ? mentionedPaths : ([] as readonly string[]));
  const cls = classifyPathsQaSurface(effectivePaths, title);
  return { "requiresManualQa": cls.requiresManualQa, "surface": cls.surface };
};

/** Inspects committed files on a landing branch using explicit touchedPaths or contamination-free 3-dot merge-base diff (baseSha...headSha) and classifies whether the merged branch requires live manual QA. */
export const classifyBranchQaSurface = (repoRoot: string, baseSha: string, headSha: string, taskTitle: string, explicitPaths: readonly string[] = []): OpsQaSurfaceClassification => {
  let paths: string[] = [];
  const mode = selectQaDiffMode((explicitPaths.length > 0), (baseSha.length > 0), (headSha.length > 0), (baseSha === headSha));
  if (mode === "explicit_paths") {
    paths = [...(explicitPaths)];
  } else if (mode === "three_dot_diff") {
    {
      const dRes = gitExec(repoRoot, ["diff", "--name-only", `${baseSha}...${headSha}`]);
      if (dRes.ok) {
        paths = ((dRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0));
      } else {
        {
          const fbRes = gitExec(repoRoot, ["show", "-m", "--first-parent", "--pretty=format:", "--name-only", headSha]);
          if (fbRes.ok) {
            paths = ((fbRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0));
          }
        }
      }
    }
  } else if (mode === "head_show") {
    {
      const sRes = gitExec(repoRoot, ["show", "-m", "--first-parent", "--pretty=format:", "--name-only", headSha]);
      if (sRes.ok) {
        paths = ((sRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0));
      }
    }
  }
  return classifyPathsQaSurface(paths, taskTitle);
};

/** Atomically settles a merged branch via settleMergeItemAndTaskAtomic while classifying committed branch paths (preferring pre-computed touchedPaths or 3-dot merge-base diff) so UI/user-facing/CLI tasks pause in awaiting_qa and internal tasks auto-complete to done. */
export const settleMergedItemWithSelectiveQa = async (session: LionRuntimeSession, repoRoot: string, req: Omit<WorkMergeSettleRequest, "outcome"> & { readonly touchedPaths?: readonly string[] | undefined }): Promise<{ readonly revision: number; readonly taskId: string | undefined; readonly taskStatus: string | undefined }> => {
  const taskId = extractTaskIdFromMergeItem(req.id, req.branch);
  let title: string = "";
  if (taskId !== undefined) {
    {
      const tRows = await queryRows(session, ["query", ["work/task", qStr(taskId), "?title", "?_mag", "?_st", "?_cr"]]);
      const firstRow = tRows[0];
      if (firstRow !== undefined) {
        title = String((firstRow.title ?? ""));
      }
    }
  }
  const cls = classifyBranchQaSurface(repoRoot, req.baseSha, req.headSha, title, (req.touchedPaths ?? []));
  return await settleMergeItemAndTaskAtomic(session, { "agentId": req.agentId, "baseSha": req.baseSha, "branch": req.branch, "epoch": req.epoch, "headSha": req.headSha, "id": req.id, "outcome": "merged", "qaSurface": cls.surface, "qaTouchedSummary": cls.touchedSummary, "reason": req.reason, "requiresManualQa": cls.requiresManualQa });
};

/** Human-only live QA approval: records aligned work/qa_review and atomically transitions an awaiting_qa work/task to done. */
export const approveTaskQa = async (session: LionRuntimeSession, taskId: string, note = ""): Promise<{ readonly revision: number; readonly taskId: string }> => {
  const baseRev = session.revision;
  const taskRows = await queryRows(session, ["query", ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"]]);
  const taskRow = taskRows[0];
  if (taskRow === undefined) {
    throw new Error(`Unknown work/task: ${taskId}`);
  }
  const status = String((taskRow.status ?? ""));
  if (status !== "awaiting_qa") {
    throw new Error(`Task ${taskId} is not awaiting_qa (status=${status})`);
  }
  let epoch: number = 1;
  if (session.database.relations.has("work/qa_gate")) {
    {
      const gates = await queryRows(session, ["query", ["work/qa_gate", qStr(taskId), "?ep", "?_sha", "?_s", "?_t", "?_m", "?_ts"]]);
      for (const g of gates) {
        {
          const gep = Number((g.ep ?? 1));
          if (gep > epoch) {
            epoch = gep;
          }
        }
      }
    }
  }
  const forms: unknown[] = [];
  if (!(session.database.relations.has("work/qa_review"))) {
    forms.push(["relation", "work/qa_review", ["task_id", "epoch", "verdict", "mismatch_kind", "note", "reviewed_ms"], { "certified": true, "key": ["task_id", "epoch"] }]);
  }
  const cleanNote = (note.trim()).slice(0, 400);
  forms.push(["fact", ["work/qa_review", qStr(taskId), epoch, qStr("aligned"), qStr("none"), qStr(cleanNote), Date.now()], ["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr("done"), Number((taskRow.created ?? 0))]]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  return { "revision": Number((res.revision ?? session.revision)), taskId };
};

/** Human-only live QA rejection: records misaligned work/qa_review with structured mismatchKind, reopens work/task to open (preserving monotonic lease epoch), logs human friction for HFI, and posts verbatim feedback to work/board_post. */
export const failTaskQa = async (session: LionRuntimeSession, taskId: string, mismatchKind: string, note = ""): Promise<{ readonly mismatchKind: string; readonly proposedPrincipleId?: string | undefined; readonly revision: number; readonly taskId: string }> => {
  const baseRev = session.revision;
  const taskRows = await queryRows(session, ["query", ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"]]);
  const taskRow = taskRows[0];
  if (taskRow === undefined) {
    throw new Error(`Unknown work/task: ${taskId}`);
  }
  const status = String((taskRow.status ?? ""));
  if (status !== "awaiting_qa") {
    throw new Error(`Task ${taskId} is not awaiting_qa (status=${status})`);
  }
  const kind = normalizeMismatchKind(mismatchKind);
  let epoch: number = 1;
  if (session.database.relations.has("work/qa_gate")) {
    {
      const gates = await queryRows(session, ["query", ["work/qa_gate", qStr(taskId), "?ep", "?_sha", "?_s", "?_t", "?_m", "?_ts"]]);
      for (const g of gates) {
        {
          const gep = Number((g.ep ?? 1));
          if (gep > epoch) {
            epoch = gep;
          }
        }
      }
    }
  }
  const existingLeases = await queryRows(session, ["query", ["work/lease", qStr(taskId), "?agent", "?ep", "?_exp"]]);
  let leaseAgent: string = "human-qa";
  let leaseEpoch: number = epoch;
  for (const lr of existingLeases) {
    {
      const lep = Number((lr.ep ?? 0));
      if (lep >= leaseEpoch) {
        {
          leaseEpoch = lep;
          leaseAgent = String((lr.agent ?? leaseAgent));
        }
      }
    }
  }
  const nowMs = Date.now();
  const trimmedNote = note.trim();
  const cleanNote = ((trimmedNote.length > 0 ? trimmedNote : `Live QA flagged ${kind}`)).slice(0, 400);
  const forms: unknown[] = [];
  if (!(session.database.relations.has("work/qa_review"))) {
    forms.push(["relation", "work/qa_review", ["task_id", "epoch", "verdict", "mismatch_kind", "note", "reviewed_ms"], { "certified": true, "key": ["task_id", "epoch"] }]);
  }
  const facts: unknown[] = [["work/qa_review", qStr(taskId), epoch, qStr("misaligned"), qStr(kind), qStr(cleanNote), nowMs], ["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr("open"), Number((taskRow.created ?? 0))], ["work/lease", qStr(taskId), qStr(leaseAgent), leaseEpoch, 0], ["work/friction_event", qStr(`fr-qa-fail-${taskId}-e${epoch}-${nowMs}`), qStr("human-operator"), qStr("human"), qStr(kind), qStr(cleanNote), epoch]];
  if (session.database.relations.has("work/board_post")) {
    facts.push(["work/board_post", qStr(`qa-fail-${taskId}-e${epoch}-${nowMs}`), qStr(taskId), qStr("human-operator"), qStr("human"), qStr(`[Live QA Failed: ${kind}] ${cleanNote}`), nowMs]);
  }
  forms.push(["fact", ...(facts)]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  const proposedPrincipleId = trimmedNote.length > 0 ? (await proposePrincipleFromFeedback(session, kind, taskId, cleanNote)) : undefined;
  return { "mismatchKind": kind, proposedPrincipleId, "revision": Number((res.revision ?? session.revision)), taskId };
};

/** Records a direct human understanding/intention alignment observation in work/intent_signal (and logs human friction when misaligned). */
export const recordIntentSignal = async (session: LionRuntimeSession, taskId: string, kind: string, aligned: boolean, note: string): Promise<{ readonly proposedPrincipleId?: string | undefined; readonly revision: number; readonly signalId: string }> => {
  const nowMs = Date.now();
  const sigId = `sig-${nowMs}`;
  const cleanKind = aligned ? "aligned_confirm" : normalizeMismatchKind(kind);
  const cleanNote = (note.trim()).slice(0, 400);
  const cleanTask = taskId.trim();
  const forms: unknown[] = [];
  if (!(session.database.relations.has("work/intent_signal"))) {
    forms.push(["relation", "work/intent_signal", ["signal_id", "task_id", "kind", "aligned", "note", "recorded_ms"], { "certified": true, "key": ["signal_id"] }]);
  }
  const facts: unknown[] = [["work/intent_signal", qStr(sigId), qStr(cleanTask), qStr(cleanKind), (aligned ? 1 : 0), qStr(cleanNote), nowMs]];
  if (!(aligned)) {
    facts.push(["work/friction_event", qStr(`fr-intent-${nowMs}`), qStr("human-operator"), qStr("human"), qStr(cleanKind), qStr((cleanNote.length > 0 ? cleanNote : cleanKind)), 0]);
  }
  forms.push(["fact", ...(facts)]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  const proposedPrincipleId = !(aligned) && (cleanNote.length > 0) ? (await proposePrincipleFromFeedback(session, cleanKind, (cleanTask.length > 0 ? cleanTask : cleanNote), cleanNote)) : undefined;
  return { proposedPrincipleId, "revision": Number((res.revision ?? session.revision)), "signalId": sigId };
};

/** Persists a living user understanding/intention principle in work/user_principle so autonomous workers align with it automatically. */
export const addUserPrinciple = async (session: LionRuntimeSession, title: string, statement: string, principleId: string | undefined = undefined): Promise<{ readonly principleId: string; readonly revision: number }> => {
  const cleanTitle = (title.trim()).slice(0, 120);
  const cleanStatement = (statement.trim()).slice(0, 400);
  if ((cleanTitle.length === 0) || (cleanStatement.length === 0)) {
    throw new Error("Principle title and statement are required");
  }
  const nowMs = Date.now();
  const pid = (principleId !== undefined) && ((principleId.trim()).length > 0) ? principleId.trim() : `p-user-${nowMs}`;
  const forms: unknown[] = [];
  if (!(session.database.relations.has("work/user_principle"))) {
    forms.push(["relation", "work/user_principle", ["principle_id", "title", "statement", "active", "updated_ms"], { "certified": true, "key": ["principle_id"] }]);
  }
  forms.push(["fact", ["work/user_principle", qStr(pid), qStr(cleanTitle), qStr(cleanStatement), 1, nowMs]]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return { "principleId": pid, "revision": Number((res.revision ?? session.revision)) };
};

/** Activates or pauses a user understanding/intention principle in work/user_principle (materializing built-in defaults on first toggle). */
export const toggleUserPrinciple = async (session: LionRuntimeSession, principleId: string, active: boolean): Promise<{ readonly active: boolean; readonly principleId: string; readonly revision: number }> => {
  let title: string = "";
  let statement: string = "";
  if (session.database.relations.has("work/user_principle")) {
    {
      const rows = await queryRows(session, ["query", ["work/user_principle", qStr(principleId), "?title", "?stmt", "?_act", "?_ts"]]);
      const first = rows[0];
      if (first !== undefined) {
        {
          title = String((first.title ?? ""));
          statement = String((first.stmt ?? ""));
        }
      }
    }
  }
  if (title.length === 0) {
    for (const d of DEFAULT_USER_PRINCIPLES) {
      if (d.principleId === principleId) {
        {
          title = d.title;
          statement = d.statement;
        }
      }
    }
  }
  if (title.length === 0) {
    throw new Error(`Unknown work/user_principle: ${principleId}`);
  }
  const forms: unknown[] = [];
  if (!(session.database.relations.has("work/user_principle"))) {
    forms.push(["relation", "work/user_principle", ["principle_id", "title", "statement", "active", "updated_ms"], { "certified": true, "key": ["principle_id"] }]);
  }
  forms.push(["fact", ["work/user_principle", qStr(principleId), qStr(title), qStr(statement), (active ? 1 : 0), Date.now()]]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return { active, principleId, "revision": Number((res.revision ?? session.revision)) };
};

/** Loads all living user understanding/intention principles, merging built-in defaults with any persisted overrides or additions from work/user_principle. */
export const queryUserPrinciples = async (session: LionRuntimeSession): Promise<readonly OpsUserPrincipleItem[]> => {
  const byId = new Map<string, OpsUserPrincipleItem>();
  for (const d of DEFAULT_USER_PRINCIPLES) {
    byId.set(d.principleId, d);
  }
  if (session.database.relations.has("work/user_principle")) {
    {
      const rows = await queryRows(session, ["query", ["work/user_principle", "?pid", "?title", "?stmt", "?act", "?ts"]]);
      for (const r of rows) {
        {
          const pid = String((r.pid ?? ""));
          if (pid.length > 0) {
            {
              const actNum = Number((r.act ?? 0));
              const status = (actNum === 1 ? "active" : (actNum === 2 ? "proposed" : (actNum < 0 ? "dismissed" : "paused"))) as "active" | "dismissed" | "paused" | "proposed";
              byId.set(pid, { "active": (status === "active"), "principleId": pid, "statement": String((r.stmt ?? "")), status, "title": String((r.title ?? "")), "updatedMs": Number((r.ts ?? 0)) });
            }
          }
        }
      }
    }
  }
  const all = (Array.from(byId.values())).filter(((p: OpsUserPrincipleItem) => p.status !== "dismissed"));
  all.sort(((a: OpsUserPrincipleItem, b: OpsUserPrincipleItem) => {
  if (a.active !== b.active) {
    {
      if (a.active) {
        return -1;
      }
      return 1;
    }
  }
  return a.principleId.localeCompare(b.principleId);
}));
  return all;
};

/** Formats active user understanding/intention principles into a compact worker prompt block so autonomous agents align with operator expectations. */
export const formatActivePrinciplesPromptBlock = (principles: readonly OpsUserPrincipleItem[]): string => {
  const active = (principles.filter(((p: OpsUserPrincipleItem) => p.active && (p.status === "active")))).slice(0, 8);
  if (active.length === 0) {
    return "";
  }
  const lines = active.map(((p: OpsUserPrincipleItem) => `- ${p.title}: ${p.statement}`));
  return `\nUser Understanding & Intention Principles (optimize for alignment and minimal human intervention):\n${lines.join("\n")}\n`;
};

/** Computes grounded Intent Alignment, Mental-Model Clarity, First-Pass Live QA, Autonomy Rate, and human-intervention telemetry strictly from Project DB facts. */
export const collectOpsAlignmentSnapshot = async (session: LionRuntimeSession, tasks: readonly { readonly id: string; readonly status: string; readonly title: string }[], briefs: readonly WorkBriefRow[], childDecisions: readonly WorkChildApprovalDecisionRow[], repoRoot = "", opsPort = 3040): Promise<OpsAlignmentSummary> => {
  const principles = await queryUserPrinciples(session);
  const gateByTask = new Map<string, { readonly commitSha: string; readonly epoch: number; readonly landedMs: number; readonly mode: string; readonly surface: string; readonly touchedSummary: string }>();
  let autoDoneCount: number = 0;
  let manualGateCount: number = 0;
  if (session.database.relations.has("work/qa_gate")) {
    {
      const gRows = await queryRows(session, ["query", ["work/qa_gate", "?tid", "?ep", "?sha", "?surf", "?touched", "?mode", "?ts"]]);
      for (const g of gRows) {
        {
          const tid = String((g.tid ?? ""));
          const ep = Number((g.ep ?? 1));
          const prev = gateByTask.get(tid);
          if ((prev === undefined) || (ep >= prev.epoch)) {
            gateByTask.set(tid, { "commitSha": String((g.sha ?? "")), "epoch": ep, "landedMs": Number((g.ts ?? 0)), "mode": String((g.mode ?? "auto_done")), "surface": String((g.surf ?? "internal")), "touchedSummary": String((g.touched ?? "")) });
          }
        }
      }
    }
  }
  const reviews: OpsQaReviewItem[] = [];
  if (session.database.relations.has("work/qa_review")) {
    {
      const rRows = await queryRows(session, ["query", ["work/qa_review", "?tid", "?ep", "?v", "?mk", "?note", "?ts"]]);
      for (const r of rRows) {
        reviews.push({ "epoch": Number((r.ep ?? 1)), "mismatchKind": String((r.mk ?? "none")), "note": String((r.note ?? "")), "reviewedMs": Number((r.ts ?? 0)), "taskId": String((r.tid ?? "")), "verdict": String((r.v ?? "aligned")) });
      }
    }
  }
  reviews.sort(((a: OpsQaReviewItem, b: OpsQaReviewItem) => b.reviewedMs - a.reviewedMs));
  const signals: OpsIntentSignalItem[] = [];
  if (session.database.relations.has("work/intent_signal")) {
    {
      const sRows = await queryRows(session, ["query", ["work/intent_signal", "?sid", "?tid", "?kind", "?al", "?note", "?ts"]]);
      for (const s of sRows) {
        signals.push({ "aligned": (Number((s.al ?? 0)) > 0), "kind": String((s.kind ?? "")), "note": String((s.note ?? "")), "recordedMs": Number((s.ts ?? 0)), "signalId": String((s.sid ?? "")), "taskId": String((s.tid ?? "")) });
      }
    }
  }
  signals.sort(((a: OpsIntentSignalItem, b: OpsIntentSignalItem) => b.recordedMs - a.recordedMs));
  const pendingQaItems: OpsPendingQaItem[] = [];
  let manualQaDoneCount: number = 0;
  for (const t of tasks) {
    {
      const gate = gateByTask.get(t.id);
      if (t.status === "awaiting_qa") {
        {
          manualGateCount += 1;
          const gSha = gate !== undefined ? gate.commitSha : "";
          const gSurf = gate !== undefined ? gate.surface : "ui";
          const gTouched = gate !== undefined ? gate.touchedSummary : "UI/CLI surface change on main";
          const qaInfo = inspectLandedQaCommit(repoRoot, gSha, gSurf, gTouched, opsPort);
          pendingQaItems.push({ "blogPath": qaInfo.blogPath, "changedFiles": qaInfo.changedFiles, "commitSha": gSha, "commitSubject": qaInfo.commitSubject, "diffPreview": qaInfo.diffPreview, "diffStat": qaInfo.diffStat, "epoch": (gate !== undefined ? gate.epoch : 1), "fileStat": qaInfo.fileStat, "landedMs": (gate !== undefined ? gate.landedMs : 0), "surface": gSurf, "taskId": t.id, "title": t.title, "touchedSummary": gTouched, "verifyTarget": qaInfo.verifyTarget });
        }
      } else if (t.status === "done") {
        if ((gate !== undefined) && (gate.mode === "manual_qa")) {
          {
            manualGateCount += 1;
            manualQaDoneCount += 1;
          }
        } else {
          autoDoneCount += 1;
        }
      }
    }
  }
  pendingQaItems.sort(((a: OpsPendingQaItem, b: OpsPendingQaItem) => b.landedMs - a.landedMs));
  let alignedCount: number = 0;
  let misalignedCount: number = 0;
  let alignedWeight: number = 0;
  let misalignedWeight: number = 0;
  let wrongIntent: number = 0;
  let mentalModelGap: number = 0;
  let defectRegression: number = 0;
  let overengineeredScope: number = 0;
  let firstPassAlignedQa: number = 0;
  let qaTotalCount: number = 0;
  for (const rev of reviews) {
    {
      qaTotalCount += 1;
      if (rev.verdict === "aligned") {
        {
          alignedCount += 1;
          alignedWeight += 2;
          if (rev.epoch === 1) {
            firstPassAlignedQa += 1;
          }
        }
      } else {
        {
          misalignedCount += 1;
          const w = alignmentMisalignmentWeight(rev.mismatchKind);
          misalignedWeight += (w > 0 ? w : 1);
          if (rev.mismatchKind === "wrong_intent") {
            wrongIntent += 1;
          } else if (rev.mismatchKind === "mental_model_gap") {
            mentalModelGap += 1;
          } else if (rev.mismatchKind === "defect_regression") {
            defectRegression += 1;
          } else if (rev.mismatchKind === "overengineered_scope") {
            overengineeredScope += 1;
          } else {
            wrongIntent += 1;
          }
        }
      }
    }
  }
  for (const sig of signals) {
    if (sig.aligned) {
      {
        alignedCount += 1;
        alignedWeight += 1;
      }
    } else {
      {
        misalignedCount += 1;
        const sw = alignmentMisalignmentWeight(sig.kind);
        misalignedWeight += (sw > 0 ? sw : 1);
        if (sig.kind === "wrong_intent") {
          wrongIntent += 1;
        } else if (sig.kind === "mental_model_gap") {
          mentalModelGap += 1;
        } else if (sig.kind === "defect_regression") {
          defectRegression += 1;
        } else if (sig.kind === "overengineered_scope") {
          overengineeredScope += 1;
        } else {
          wrongIntent += 1;
        }
      }
    }
  }
  for (const br of briefs) {
    if (br.status === "approved") {
      {
        alignedCount += 1;
        alignedWeight += 1;
      }
    } else if (br.status === "rejected") {
      {
        misalignedCount += 1;
        misalignedWeight += 2;
        wrongIntent += 1;
      }
    }
  }
  for (const cd of childDecisions) {
    if (cd.decision === "approve") {
      {
        alignedCount += 1;
        alignedWeight += 1;
      }
    } else if (cd.decision === "deny") {
      {
        misalignedCount += 1;
        misalignedWeight += 2;
        wrongIntent += 1;
      }
    }
  }
  const ratedDecisions = alignedCount + misalignedCount;
  const rawAlign = computeAlignmentScorePct(alignedWeight, misalignedWeight);
  const intentAlignmentPct = rawAlign < 0 ? null : rawAlign;
  const totalLandedCount = autoDoneCount + manualGateCount;
  const rawAutonomy = computeAutonomyRatePct(autoDoneCount, totalLandedCount);
  const autonomyRatePct = rawAutonomy < 0 ? null : rawAutonomy;
  const interventionsPerLandedTask = totalLandedCount > 0 ? (Math.round(((ratedDecisions / totalLandedCount) * 100)) / 100) : 0;
  const preventableInterventionPct = ratedDecisions > 0 ? Math.floor(((misalignedCount * 100) / ratedDecisions)) : null;
  const firstPassQaPct = qaTotalCount > 0 ? Math.floor(((firstPassAlignedQa * 100) / qaTotalCount)) : null;
  const clarityDenom = qaTotalCount + signals.length;
  const mentalModelClarityPct = clarityDenom > 0 ? Math.max(0, Math.floor((((clarityDenom - mentalModelGap) * 100) / clarityDenom))) : null;
  const confidence: "high" | "low" | "medium" | "unmeasured" = ratedDecisions === 0 ? "unmeasured" : (ratedDecisions < 5 ? "low" : (ratedDecisions < 15 ? "medium" : "high"));
  const proposedPrinciples = principles.filter(((p: OpsUserPrincipleItem) => p.status === "proposed"));
  const settledPrinciples = principles.filter(((p: OpsUserPrincipleItem) => p.status !== "proposed"));
  return { alignedCount, autoDoneCount, autonomyRatePct, confidence, firstPassQaPct, intentAlignmentPct, interventionsPerLandedTask, manualQaDoneCount, mentalModelClarityPct, misalignedCount, "mismatchBreakdown": { defectRegression, mentalModelGap, overengineeredScope, wrongIntent }, "pendingQaCount": pendingQaItems.length, pendingQaItems, preventableInterventionPct, "principles": settledPrinciples, ratedDecisions, "recentReviews": reviews.slice(0, 12), "recentSignals": signals.slice(0, 12), totalLandedCount, proposedPrinciples, "proposedPrinciplesCount": proposedPrinciples.length };
};

/** Extracts UI/CLI-ranked changedFiles, commitSubject, per-file stat, bounded inline diffPreview, optional docs blog walkthrough path, shortstat diffStat, and deterministic 10-second verifyTarget for an awaiting_qa task (memoized per immutable commit SHA). */
export const inspectLandedQaCommit = (repoRoot: string, commitSha: string, surface: string, touchedSummary: string, opsPort = 3040): OpsQaCommitInspection => {
  const normSurf = ((surface === "ui") || (surface === "cli") || (surface === "user-facing") ? surface : "internal") as OpsQaSurface;
  const cacheKey = `${repoRoot}|${commitSha}|${normSurf}|${opsPort}`;
  if ((repoRoot.length > 0) && isValidGitCommitSha(commitSha)) {
    {
      const hit = QA_COMMIT_INSPECTION_CACHE.get(cacheKey);
      if (hit !== undefined) {
        return hit;
      }
    }
  }
  let allPaths: string[] = [] as string[];
  let commitSubject: string = "";
  let diffStat: string = "";
  let fileStat: string = "";
  let diffPreview: string = "";
  let blogPath: string | undefined = undefined;
  if ((repoRoot.length > 0) && isValidGitCommitSha(commitSha)) {
    {
      const nRes = gitExec(repoRoot, ["show", "-m", "--first-parent", "--pretty=format:%s%n__LION_FILES__", "--name-only", commitSha]);
      if (nRes.ok) {
        {
          const rawLines = nRes.stdout.split("\n");
          const markerIdx = rawLines.indexOf("__LION_FILES__");
          if (markerIdx > 0) {
            commitSubject = ((rawLines[0] ?? "")).trim();
          }
          const fileSlice = markerIdx >= 0 ? rawLines.slice((markerIdx + 1)) : rawLines;
          allPaths = (fileSlice.map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0));
        }
      }
      const sRes = gitExec(repoRoot, ["show", "-m", "--first-parent", "--shortstat", "--pretty=format:", commitSha]);
      if (sRes.ok) {
        diffStat = sRes.stdout.trim();
      }
    }
  }
  const uiCliPaths = [] as string[];
  const codePaths = [] as string[];
  const otherPaths = [] as string[];
  for (const p of allPaths) {
    {
      if ((blogPath === undefined) && p.startsWith("docs/blog/") && p.endsWith(".html")) {
        blogPath = p.slice(5);
      }
      if (classifyQaSurfaceFromPath(p) !== "internal") {
        uiCliPaths.push(p);
      } else if ((p.startsWith("packages/") || p.startsWith("specs/")) && !(p.includes("/tests/")) && !(p.endsWith(".test.ts"))) {
        codePaths.push(p);
      } else {
        otherPaths.push(p);
      }
    }
  }
  const rankedPaths = (uiCliPaths.concat(codePaths)).concat(otherPaths);
  let changedFiles: string[] = rankedPaths.slice(0, 8);
  if ((changedFiles.length === 0) && (touchedSummary.length > 0)) {
    changedFiles = (((touchedSummary.split(",")).map(((p: string) => p.trim()))).filter(((p: string) => (p.length > 0) && (p.charCodeAt(0) !== 40)))).slice(0, 6);
  }
  const previewTargets = ((uiCliPaths.length > 0 ? uiCliPaths : (codePaths.length > 0 ? codePaths : rankedPaths))).slice(0, 6);
  if ((repoRoot.length > 0) && isValidGitCommitSha(commitSha) && (previewTargets.length > 0)) {
    {
      const fsRes = gitExec(repoRoot, (["show", "-m", "--first-parent", "--stat=96", "--pretty=format:", commitSha, "--"]).concat(previewTargets));
      if (fsRes.ok) {
        fileStat = fsRes.stdout.trim();
      }
      const dpRes = gitExec(repoRoot, (["show", "-m", "--first-parent", "--no-color", "--pretty=format:", "--unified=2", commitSha, "--"]).concat(previewTargets));
      if (dpRes.ok) {
        {
          const dpLines = (dpRes.stdout.trim()).split("\n");
          const clipped = (dpLines.slice(0, 85)).join("\n");
          const bounded = clipped.length > 5200 ? `${clipped.slice(0, 5200)}\n... (truncated — click Open Full Git Diff for complete patch)` : (dpLines.length > 85 ? `${clipped}\n... (${dpLines.length - 85} more lines — click Open Full Git Diff)` : clipped);
          diffPreview = bounded;
        }
      }
    }
  }
  const hintText = uiCliPaths.length > 0 ? (uiCliPaths.slice(0, 6)).join(", ") : (changedFiles.length > 0 ? changedFiles.join(", ") : touchedSummary);
  const verifyTarget = buildQaVerificationTarget(normSurf, hintText, opsPort);
  const finalStat = diffStat.length > 0 ? diffStat : (touchedSummary.length > 0 ? touchedSummary : "Landed on main");
  const finalFileStat = fileStat.length > 0 ? fileStat : changedFiles.join("\n");
  const finalDiffPreview = diffPreview.length > 0 ? diffPreview : "No inline UI/CLI patch available (click Open Full Git Diff to inspect commit).";
  const result = { blogPath, changedFiles, commitSubject, "diffPreview": finalDiffPreview, "diffStat": finalStat, "fileStat": finalFileStat, verifyTarget };
  if ((repoRoot.length > 0) && isValidGitCommitSha(commitSha) && (allPaths.length > 0)) {
    {
      if (QA_COMMIT_INSPECTION_CACHE.size > 64) {
        QA_COMMIT_INSPECTION_CACHE.clear();
      }
      QA_COMMIT_INSPECTION_CACHE.set(cacheKey, result);
    }
  }
  return result;
};

/** Synthesizes a deduplicated draft User Principle (status=proposed, active=2) from human wrong_intent or mental_model_gap feedback without auto-activating it into worker prompts until explicitly adopted. */
export const proposePrincipleFromFeedback = async (session: LionRuntimeSession, mismatchKind: string, sourceKey: string, note: string): Promise<string | undefined> => {
  const kind = normalizeMismatchKind(mismatchKind);
  const cleanNote = (note.trim()).slice(0, 360);
  if (!(shouldProposePrincipleFromMismatch(kind)) || (cleanNote.length < 8)) {
    return undefined;
  }
  const keySrc = (sourceKey.trim()).length > 0 ? sourceKey : cleanNote;
  const rawSlug = ((keySrc.toLowerCase()).replace(/[^a-z0-9]+/g, "-")).replace(/^-+|-+$/g, "");
  const slug = rawSlug.length > 0 ? rawSlug.slice(0, 36) : "feedback";
  const pid = `p-prop-${slug}`;
  if (session.database.relations.has("work/user_principle")) {
    {
      const ex = await queryRows(session, ["query", ["work/user_principle", qStr(pid), "?_t", "?_s", "?act", "?_ts"]]);
      const first = ex[0];
      if (first !== undefined) {
        {
          const curAct = Number((first.act ?? 0));
          if ((curAct === 1) || (curAct < 0)) {
            return undefined;
          }
        }
      }
    }
  }
  const title = kind === "mental_model_gap" ? `Clarify: ${slug.slice(0, 48)}` : `Align Intent: ${slug.slice(0, 48)}`;
  const forms = [] as unknown[];
  if (!(session.database.relations.has("work/user_principle"))) {
    forms.push(["relation", "work/user_principle", ["principle_id", "title", "statement", "active", "updated_ms"], { "certified": true, "key": ["principle_id"] }]);
  }
  forms.push(["fact", ["work/user_principle", qStr(pid), qStr(title), qStr(cleanNote), 2, Date.now()]]);
  await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return pid;
};

/** Human-only adoption of a proposed or paused work/user_principle (sets active=1 so future autonomous workers inherit it). */
export const adoptUserPrinciple = async (session: LionRuntimeSession, principleId: string): Promise<{ readonly principleId: string; readonly revision: number; readonly status: "active" }> => {
  const res = await toggleUserPrinciple(session, principleId, true);
  return { "principleId": res.principleId, "revision": res.revision, "status": "active" };
};

/** Human-only dismissal of a proposed work/user_principle (sets active=-1 so it is removed from pending proposals and never injected into workers). */
export const dismissUserPrinciple = async (session: LionRuntimeSession, principleId: string): Promise<{ readonly principleId: string; readonly revision: number; readonly status: "dismissed" }> => {
  let title: string = "";
  let statement: string = "";
  if (session.database.relations.has("work/user_principle")) {
    {
      const rows = await queryRows(session, ["query", ["work/user_principle", qStr(principleId), "?title", "?stmt", "?_act", "?_ts"]]);
      const first = rows[0];
      if (first !== undefined) {
        {
          title = String((first.title ?? ""));
          statement = String((first.stmt ?? ""));
        }
      }
    }
  }
  if (title.length === 0) {
    throw new Error(`Unknown work/user_principle: ${principleId}`);
  }
  const res = await Effect.runPromise(session.commit(["fact", ["work/user_principle", qStr(principleId), qStr(title), qStr(statement), -1, Date.now()]]));
  return { principleId, "revision": Number((res.revision ?? session.revision)), "status": "dismissed" };
};

/** Fail-closed plain-text Git diff reader for Mission Control GET /api/ops/qa-diff?sha=<hex>: validates commitSha via isValidGitCommitSha and returns bounded stat+patch output. */
export const readQaCommitFullDiff = (repoRoot: string, rawSha: string): { readonly diff: string; readonly error?: string | undefined; readonly status: number } => {
  const sha = rawSha.trim();
  if (!(isValidGitCommitSha(sha))) {
    return { "diff": "", "error": "Invalid commit SHA (expected 7..40 hex chars).", "status": 400 };
  }
  const statRes = gitExec(repoRoot, ["show", "-m", "--first-parent", "--no-color", "--stat=110", "--pretty=fuller", sha]);
  if (!(statRes.ok)) {
    return { "diff": "", "error": "Commit not found in repository.", "status": 404 };
  }
  const codePatchRes = gitExec(repoRoot, ["show", "-m", "--first-parent", "--no-color", "--pretty=format:", "--patch", sha, "--", ".", ":(exclude)docs/*.html", ":(exclude)docs/artifacts/*", ":(exclude)docs/blog/*.html", ":(exclude)docs/llms*.txt", ":(exclude)CHANGELOG.md", ":(exclude)DECISIONS.md", ":(exclude)packages/examples/capability-atlas.json"]);
  let patchText: string = codePatchRes.ok && (codePatchRes.stdout.length > 0) ? codePatchRes.stdout : "";
  if (patchText.length === 0) {
    {
      const fullPatchRes = gitExec(repoRoot, ["show", "-m", "--first-parent", "--no-color", "--pretty=format:", "--patch", sha]);
      if (fullPatchRes.ok) {
        patchText = fullPatchRes.stdout;
      }
    }
  }
  const text = patchText.length > 0 ? `${statRes.stdout}\n\n# Source & Spec Diff (generated docs/*.html, docs/artifacts/*, CHANGELOG/DECISIONS omitted from patch; see stat above)\n\n${patchText}` : statRes.stdout;
  const bounded = text.length > 240_000 ? `${text.slice(0, 240_000)}\n\n... (diff truncated at 240 KB; inspect locally with: git show ${sha})\n` : text;
  return { "diff": bounded, "status": 200 };
};

/** Re-classifies existing awaiting_qa tasks against the tightened visual UI/CLI classifier using each landed branch's full git diff via classifyBranchQaSurface (with matching work/merge_item base_sha when present) and atomically graduates internal-only false positives to done (work/qa_gate mode = auto_done). */
export const reconcileFalsePositivePendingQa = async (session: LionRuntimeSession, repoRoot: string): Promise<{ readonly checked: number; readonly graduated: readonly string[] }> => {
  if (!(session.database.relations.has("work/task")) || !(session.database.relations.has("work/qa_gate"))) {
    return { "checked": 0, "graduated": [] };
  }
  const tRows = await queryRows(session, ["query", ["work/task", "?id", "?title", "?mag", "?st", "?cr"]]);
  const gRows = await queryRows(session, ["query", ["work/qa_gate", "?tid", "?ep", "?sha", "?surf", "?touched", "?mode", "?ts"]]);
  const gateByTask = new Map<string, { readonly commitSha: string; readonly epoch: number; readonly landedMs: number }>();
  for (const g of gRows) {
    {
      const tid = String((g.tid ?? ""));
      if (tid.length > 0) {
        {
          const ep = Number((g.ep ?? 1));
          const prev = gateByTask.get(tid);
          if ((prev === undefined) || (ep >= prev.epoch)) {
            gateByTask.set(tid, { "commitSha": (String((g.sha ?? ""))).trim(), "epoch": ep, "landedMs": Number((g.ts ?? 0)) });
          }
        }
      }
    }
  }
  const mergeItems = [] as { readonly baseSha: string; readonly epoch: number; readonly headSha: string; readonly status: string; readonly taskId: string | undefined }[];
  if (session.database.relations.has("work/merge_item")) {
    {
      const mRows = await queryRows(session, ["query", ["work/merge_item", "?id", "?branch", "?base", "?head", "?ep", "?st"]]);
      for (const m of mRows) {
        {
          const mid = String((m.id ?? ""));
          const mbranch = String((m.branch ?? ""));
          const mbase = (String((m.base ?? ""))).trim();
          const mhead = (String((m.head ?? ""))).trim();
          if (isValidGitCommitSha(mbase)) {
            mergeItems.push({ "baseSha": mbase, "epoch": Number((m.ep ?? 0)), "headSha": mhead, "status": String((m.st ?? "")), "taskId": extractTaskIdFromMergeItem(mid, mbranch) });
          }
        }
      }
    }
  }
  const forms = [] as unknown[];
  const graduated = [] as string[];
  let checked: number = 0;
  for (const t of tRows) {
    {
      if (String((t.st ?? "")) !== "awaiting_qa") {
        continue;
      }
      checked += 1;
      const tid = String((t.id ?? ""));
      const title = String((t.title ?? ""));
      const mag = String((t.mag ?? "M"));
      const cr = Number((t.cr ?? 0));
      const gate = gateByTask.get(tid);
      if ((gate === undefined) || !(isValidGitCommitSha(gate.commitSha))) {
        continue;
      }
      const baseSha = findMatchingMergeBaseSha(mergeItems, tid, gate.commitSha, gate.epoch);
      const cls = classifyBranchQaSurface(repoRoot, baseSha, gate.commitSha, title);
      if ((cls.inspectedPathCount ?? 0) === 0) {
        continue;
      }
      if (!(cls.requiresManualQa)) {
        {
          forms.push(["fact", ["work/task", qStr(tid), qStr(title), qStr(mag), qStr("done"), cr]]);
          forms.push(["fact", ["work/qa_gate", qStr(tid), gate.epoch, qStr(gate.commitSha), qStr("internal"), qStr("Internal changes only (reconciled)"), qStr("auto_done"), gate.landedMs]]);
          graduated.push(tid);
        }
      }
    }
  }
  if (forms.length > 0) {
    await Effect.runPromise(session.commit(["begin", ...(forms)]));
  }
  return { checked, graduated };
};

/** Selects the best matching work/merge_item base_sha for an awaiting_qa task and qa_gate (preferring matching taskId + headSha + merged status + epoch while never cross-matching distinct tasks). */
export const findMatchingMergeBaseSha = (mergeItems: readonly { readonly baseSha: string; readonly epoch: number; readonly headSha: string; readonly status: string; readonly taskId: string | undefined }[], taskId: string, commitSha: string, epoch: number): string => {
  let bestBase: string = "";
  let bestScore: number = -1;
  let bestDistinct: number = -1;
  let bestEpoch: number = -1;
  for (const m of mergeItems) {
    {
      if (!(isValidGitCommitSha(m.baseSha))) {
        continue;
      }
      if ((m.taskId !== undefined) && (m.taskId !== taskId)) {
        continue;
      }
      const sameTask = m.taskId === taskId;
      const sameHead = m.headSha === commitSha;
      const isMerged = m.status === "merged";
      const sameEpoch = m.epoch === epoch;
      if (!(((sameTask && sameHead) || (sameTask && (sameEpoch && isMerged)) || ((m.taskId === undefined) && sameHead)))) {
        continue;
      }
      const score = ((sameTask ? 8 : 0) + (sameHead ? 4 : 0)) + ((isMerged ? 2 : 0) + (sameEpoch ? 1 : 0));
      const distinct = m.baseSha !== commitSha ? 1 : 0;
      if ((score > bestScore) || ((score === bestScore) && ((distinct > bestDistinct) || ((distinct === bestDistinct) && (m.epoch >= bestEpoch))))) {
        {
          bestBase = m.baseSha;
          bestScore = score;
          bestDistinct = distinct;
          bestEpoch = m.epoch;
        }
      }
    }
  }
  return bestBase;
};
