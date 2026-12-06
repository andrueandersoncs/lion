// Generated from specs/metrics/research-self-review.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Structured fail-closed autonomous research self-review rubric (review.json), live queue deduplication context, shared cross-worktree research run reports directory, and post-merge branch cleanup + status finalization.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gitEnvForCwd } from "./git-env.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { openSharedQueueSession, queryQueueStatus } from "./queue-cli.ts";
import { evaluateResearchSelfReviewVerdict } from "./research-quality-kernel.ts";

export interface ResearchReviewLeadMeta {
  readonly abstract?: string | undefined;
  readonly arxivId?: string | undefined;
  readonly authors?: string | undefined;
  readonly categories?: string | undefined;
  readonly defaultBranch?: string | undefined;
  readonly domain: string;
  readonly githubRepo?: string | undefined;
  readonly htmlUrl?: string | undefined;
  readonly level: string;
  readonly publishedCompact?: string | undefined;
  readonly slug: string;
  readonly title: string;
  readonly url: string;
}

export interface ResearchSelfReviewAxes {
  readonly caveatsExamined: boolean;
  readonly formalProofNonTrivial: boolean;
  readonly hostAuditSharpness: boolean;
  readonly primarySourceDepth: boolean;
  readonly queueDeduplicated: boolean;
}

export interface ResearchSelfReviewReport {
  readonly approved: boolean;
  readonly blockingFindings: readonly string[];
  readonly checkedAxes: ResearchSelfReviewAxes;
  readonly depthScore: number;
  readonly improvementsApplied: readonly string[];
  readonly parseError?: string | undefined;
  readonly reviewerModel: string;
  readonly summary: string;
  readonly valid: boolean;
  readonly verdict: "approved" | "needs_revision" | "rejected";
}

export interface ResearchBranchFinalizeResult {
  readonly branchDeleted: boolean;
  readonly inboxUpdated: boolean;
  readonly reportUpdated: boolean;
}

const PROMO_PREFIX_RE = /^implement\s+\[[^\]]+\]\s+[^:]+:\s*/i;

const PROMO_SUFFIX_RE = /\(see\s+research\/runs\/[^)]*\)\s*$/i;

const TOKEN_SPLIT_RE = /[^a-z0-9]+/g;

const STOP_TOKENS: ReadonlySet<string> = new Set<string>(["and", "for", "from", "implement", "into", "live", "lion", "over", "packages", "plus", "probes", "report", "research", "runs", "see", "the", "with", "caveats"]);

/** Resolves the shared cross-worktree research run reports directory (<git-common-dir>/lion-research-runs) so Mission Control and merge-queue share identical run state across all worktrees. */
export const resolveSharedResearchRunsDir = (repoRoot: string, storePath: string | undefined = undefined): string => {
  return join(dirname(resolveSharedProjectDbPath(repoRoot, storePath)), "lion-research-runs");
};

/** Reads a persisted research explorer HTML file from the shared cross-worktree lion-research-runs directory (falling back to legacy .cache/research-runs) after rejecting path traversal and whitespace. */
export const readResearchExplorerHtml = (repoRoot: string, runIdParam: string, storePath: string | undefined = undefined): { readonly error?: string; readonly html?: string; readonly status: number } => {
  const safeId = (runIdParam.length > 0) && !(runIdParam.includes("..")) && !(runIdParam.includes("/")) && !(runIdParam.includes("\\")) && !(runIdParam.includes(" "));
  if (!(safeId)) {
    return { "error": "Invalid research run id", "status": 400 };
  }
  const sharedDir = resolveSharedResearchRunsDir(repoRoot, storePath);
  const legacyDir = join(repoRoot, ".cache/research-runs");
  const expDirs = sharedDir === legacyDir ? [sharedDir] : [sharedDir, legacyDir];
  for (const d of expDirs) {
    {
      const expPath = join(d, `${runIdParam}.explorer.html`);
      if (existsSync(expPath)) {
        return { "html": readFileSync(expPath, "utf8"), "status": 200 };
      }
    }
  }
  return { "error": "Interactive explorer not found for run", "status": 404 };
};

/** Extracts normalized domain tokens (length >= 3, stop-words removed) for deterministic Jaccard semantic task deduplication. */
export const tokenizeTaskTitle = (text: string): ReadonlySet<string> => {
  const out = new Set<string>();
  const cleaned = ((text.trim()).replace(PROMO_PREFIX_RE, "")).replace(PROMO_SUFFIX_RE, "");
  const parts = (cleaned.toLowerCase()).split(TOKEN_SPLIT_RE);
  for (const tok of parts) {
    if ((tok.length >= 3) && !(STOP_TOKENS.has(tok))) {
      out.add(tok);
    }
  }
  return out;
};

/** Counts exact shared tokens between two normalized token sets. */
export const countSharedTokens = (left: ReadonlySet<string>, right: ReadonlySet<string>): number => {
  let n: number = 0;
  for (const tok of left) {
    if (right.has(tok)) {
      n += 1;
    }
  }
  return n;
};

/** Reads existing open/claimed/done work/task entries from the shared Project DB (read-only) so the independent self-reviewer detects overlapping candidates before approval. */
export const summarizeQueueForSelfReview = async (repoRoot: string, storePath: string | undefined = undefined): Promise<string> => {
  try {
    {
      const handle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
      try {
        {
          const status = await queryQueueStatus(handle.session, handle.storePath);
          const lines = [] as string[];
          for (const t of status.tasks.slice(0, 50)) {
            {
              const tid = String((t["id"] ?? ""));
              const st = String((t["status"] ?? "open"));
              const title = (String((t["title"] ?? ""))).slice(0, 120);
              if (tid.length > 0) {
                lines.push(`- [${st}] ${tid}: ${title}`);
              }
            }
          }
          handle.close();
          return lines.length > 0 ? lines.join("\n") : "(work queue currently empty)";
        }
      } catch (qErr) {
        {
          handle.close();
          return "(work queue summary unavailable)";
        }
      }
    }
  } catch (err) {
    {
      return "(work queue summary unavailable)";
    }
  }
};

/** Builds the structured independent self-review prompt instructing the reviewer to deepen evidence/proofs, deduplicate candidates against existing work/task rows, re-verify all 12 gates, and write a fail-closed research/runs/<slug>/review.json verdict. */
export const buildAdversarialReviewPrompt = (meta: ResearchReviewLeadMeta, prefix: string, existingTasksSummary = "", priorBlockingFindings: readonly string[] = []): string => {
  const queueBlock = (existingTasksSummary.trim()).length > 0 ? `\n\nExisting work/task items (avoid queueing duplicates; merge or mark redundant candidates as already-covered):\n${existingTasksSummary}` : "";
  const priorBlock = priorBlockingFindings.length > 0 ? `\n\nBlocking findings from previous self-review round that MUST be resolved:\n- ${priorBlockingFindings.join("\n- ")}` : "";
  return `Independent Adversarial Principal-Architect Self-Review for research run \`${meta.slug}\` (prefix \`${prefix}\`, target ${meta.url}).\n\nAll 12 baseline mechanical gates passed. Your review is the FAIL-CLOSED gate controlling automatic landing onto \`main\` and automatic \`work/task\` creation (there is NO manual human staging step). Perform a rigorous audit and fix every defect directly in this worktree:\n1. **Primary-Source & Failure-Mode Depth:** Verify \`research/runs/${meta.slug}/report.md\` inspects concrete source code, algorithms, and failure modes rather than surface README claims; deepen any thin claim or counter-evidence with verbatim quotes.\n2. **Lion Host Audit Sharpness:** Check \`research/probes/${meta.slug}/run.mjs\` for missed Lion edge cases, security/policy blind spots, or \`@lionlang/core\` bloat boundaries.\n3. **Formal Proof Non-Triviality:** Ensure every \`proof/prove\`, \`proof/bounds\`, \`proof/invariant\`, \`proof/bmc\`, or \`proof/smt\` theorem in \`research/probes/${prefix}-*.json\` proves a genuine non-tautological domain property with \`proof/valid? = true\`.\n4. **Candidate Quality & Queue Deduplication:** Verify every \`worth adopting\` candidate has concrete caveats, mitigations, and live probes, and does NOT duplicate an existing \`work/task\` item or prior run.${queueBlock}${priorBlock}\n5. **Strict Isolation, Green Gates & Mandatory \`review.json\` Verdict:** NEVER modify pre-existing files belonging to earlier runs. Rebuild \`explorer.html\`, run \`bun run --cwd packages/site-runtime artifacts\`, verify \`replay.mjs --no-cache\`, \`check-quotes.mjs\`, \`bunx ultracite check research/probes/${meta.slug}\`, and \`bun run policy\` pass with 0 errors. Do NOT run \`git commit\`.\nFinally, write \`research/runs/${meta.slug}/review.json\` with exact JSON schema:\n{\n  "verdict": "approved" | "needs_revision" | "rejected",\n  "reviewerModel": "<model-id>",\n  "depthScore": <integer 0..100, must be >= 70 to approve>,\n  "checkedAxes": {\n    "primarySourceDepth": true|false,\n    "hostAuditSharpness": true|false,\n    "formalProofNonTrivial": true|false,\n    "caveatsExamined": true|false,\n    "queueDeduplicated": true|false\n  },\n  "blockingFindings": ["<list any unresolved blocker; MUST be [] for approved>"],\n  "improvementsApplied": ["<concrete improvements made during review>"],\n  "summary": "<concise 1-2 sentence audit verdict>"\n}\nOnly emit \`"verdict": "approved"\` with \`blockingFindings: []\` and all 5 \`checkedAxes: true\` if this run genuinely meets publication + automatic work-queue standards.`;
};

/** Parses and fail-closed validates research/runs/<slug>/review.json against evaluateResearchSelfReviewVerdict and required axes. */
export const parseResearchSelfReviewFile = (wtDir: string, slug: string, gatesPassedAll = true, defaultReviewerModel = "unknown"): ResearchSelfReviewReport => {
  const emptyAxes = { "caveatsExamined": false, "formalProofNonTrivial": false, "hostAuditSharpness": false, "primarySourceDepth": false, "queueDeduplicated": false };
  const revPath = join(wtDir, "research/runs", slug, "review.json");
  if (!(existsSync(revPath))) {
    return { "approved": false, "blockingFindings": ["Missing mandatory self-review artifact research/runs/<slug>/review.json"], "checkedAxes": emptyAxes, "depthScore": 0, "improvementsApplied": [], "parseError": "missing-review-json", "reviewerModel": defaultReviewerModel, "summary": "Self-review artifact missing.", "valid": false, "verdict": "rejected" };
  }
  try {
    {
      const raw = JSON.parse(readFileSync(revPath, "utf8")) as Record<string, unknown>;
      const rawVerdict = ((String((raw["verdict"] ?? "rejected"))).trim()).toLowerCase();
      const verdict = (rawVerdict === "approved" ? "approved" : (rawVerdict === "needs_revision" ? "needs_revision" : "rejected")) as "approved" | "needs_revision" | "rejected";
      const rawScore = Number((raw["depthScore"] ?? 0));
      const depthScore = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 0;
      const rawAxes = (((typeof raw["checkedAxes"]) === "object") && (raw["checkedAxes"] !== null) ? raw["checkedAxes"] : {  }) as Record<string, unknown>;
      const checkedAxes = { "caveatsExamined": (rawAxes["caveatsExamined"] === true), "formalProofNonTrivial": (rawAxes["formalProofNonTrivial"] === true), "hostAuditSharpness": (rawAxes["hostAuditSharpness"] === true), "primarySourceDepth": (rawAxes["primarySourceDepth"] === true), "queueDeduplicated": (rawAxes["queueDeduplicated"] === true) };
      const allAxesOk = checkedAxes.primarySourceDepth && checkedAxes.hostAuditSharpness && checkedAxes.formalProofNonTrivial && checkedAxes.caveatsExamined && checkedAxes.queueDeduplicated;
      const rawFindings = Array.isArray(raw["blockingFindings"]) ? (((raw["blockingFindings"] as unknown[])).map(((x) => (String(x)).trim()))).filter(((s) => s.length > 0)) : [];
      const blockingFindings = [...(rawFindings)] as string[];
      if (!(allAxesOk)) {
        blockingFindings.push("Not all 5 required self-review axes passed (primarySourceDepth, hostAuditSharpness, formalProofNonTrivial, caveatsExamined, queueDeduplicated).");
      }
      const improvementsApplied = Array.isArray(raw["improvementsApplied"]) ? (((raw["improvementsApplied"] as unknown[])).map(((x) => (String(x)).trim()))).filter(((s) => s.length > 0)) : [];
      const reviewerModel = (String((raw["reviewerModel"] ?? defaultReviewerModel))).trim();
      const summary = (String((raw["summary"] ?? ""))).trim();
      const approved = evaluateResearchSelfReviewVerdict(verdict, blockingFindings.length, gatesPassedAll, depthScore);
      return { approved, blockingFindings, checkedAxes, depthScore, improvementsApplied, "reviewerModel": (reviewerModel.length > 0 ? reviewerModel : defaultReviewerModel), summary, "valid": true, verdict };
    }
  } catch (err) {
    {
      return { "approved": false, "blockingFindings": [`Invalid review.json: ${String(err)}`], "checkedAxes": emptyAxes, "depthScore": 0, "improvementsApplied": [], "parseError": String(err), "reviewerModel": defaultReviewerModel, "summary": "Self-review JSON parse failure.", "valid": false, "verdict": "rejected" };
    }
  }
};

/** After a research/auto/* branch merges onto targetBranch: verifies git ancestry, safely deletes the merged branch, marks the shared run report landed with merged promotedTaskIds, and updates research/inbox.json status to landed. */
export const finalizeLandedResearchBranch = (repoRoot: string, branchName: string, targetBranch = "main", storePath: string | undefined = undefined, promotedTaskIds: readonly string[] = []): ResearchBranchFinalizeResult => {
  let branchDeleted: boolean = false;
  let reportUpdated: boolean = false;
  let inboxUpdated: boolean = false;
  if (!(branchName.startsWith("research/auto/"))) {
    return { "branchDeleted": false, "inboxUpdated": false, "reportUpdated": false };
  }
  const runId = branchName.slice(14);
  const env = gitEnvForCwd(repoRoot);
  const refCheck = spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`], { "cwd": repoRoot, "encoding": "utf8", env });
  const branchExists = refCheck.status === 0;
  if (branchExists) {
    {
      const anc = spawnSync("git", ["merge-base", "--is-ancestor", branchName, targetBranch], { "cwd": repoRoot, "encoding": "utf8", env });
      if (anc.status !== 0) {
        return { "branchDeleted": false, "inboxUpdated": false, "reportUpdated": false };
      }
      const del = spawnSync("git", ["branch", "-d", branchName], { "cwd": repoRoot, "encoding": "utf8", env });
      if (del.status === 0) {
        branchDeleted = true;
      }
    }
  }
  const sharedDir = resolveSharedResearchRunsDir(repoRoot, storePath);
  const legacyDir = join(repoRoot, ".cache/research-runs");
  const candidateDirs = [sharedDir, legacyDir];
  for (const dir of candidateDirs) {
    {
      const rp = join(dir, `${runId}.json`);
      if (existsSync(rp)) {
        try {
          {
            const parsed = JSON.parse(readFileSync(rp, "utf8")) as Record<string, unknown>;
            const prevIds = Array.isArray(parsed["promotedTaskIds"]) ? ((parsed["promotedTaskIds"] as unknown[])).map(((x) => String(x))) : [];
            const mergedSet = new Set<string>([...(prevIds), ...(promotedTaskIds)]);
            const mergedIds = Array.from(mergedSet);
            const updated = { ...(parsed), "autoPromotedCount": mergedIds.length, "landedAt": (new Date()).toISOString(), "landedOnMain": true, "mergeQueued": false, "phase": "landed", "promotedTaskIds": mergedIds };
            mkdirSync(dir, { "recursive": true });
            writeFileSync(rp, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
            reportUpdated = true;
          }
        } catch (err) {
          {
            undefined;
          }
        }
      }
    }
  }
  const inboxPath = join(repoRoot, "research/inbox.json");
  if (existsSync(inboxPath)) {
    try {
      {
        const rawInbox = JSON.parse(readFileSync(inboxPath, "utf8")) as { readonly description?: string; readonly items?: readonly Record<string, unknown>[]; readonly version?: number };
        const items = rawInbox.items ?? [];
        let touched: boolean = false;
        const nextItems = items.map(((it) => {
  if (String((it["branchName"] ?? "")) === branchName) {
    touched = true;
    return { ...(it), "status": "landed" };
  }
  return it;
}));
        if (touched) {
          {
            writeFileSync(inboxPath, `${JSON.stringify({ "description": (rawInbox.description ?? "Manual human drop-box for ad-hoc links, X threads, papers, repos, or UX ideas."), "items": nextItems, "version": (rawInbox.version ?? 1) }, null, 2)}\n`, "utf8");
            inboxUpdated = true;
          }
        }
      }
    } catch (err) {
      {
        undefined;
      }
    }
  }
  return { branchDeleted, inboxUpdated, reportUpdated };
};

/** Updates matching research/inbox.json entry metadata, branchName, qualityScore, and lifecycle status (landed | queued_merge | failed). */
export const updateInboxLeadStatus = (repoRoot: string, leadId: string, url: string, meta: ResearchReviewLeadMeta, status: string, branchName: string, qualityScore: string): void => {
  const inboxPath = join(repoRoot, "research/inbox.json");
  if (!(existsSync(inboxPath))) {
    return;
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(inboxPath, "utf8")) as { readonly description?: string; readonly items?: readonly Record<string, unknown>[]; readonly version?: number };
      const items = parsed.items ?? [];
      let matched: boolean = false;
      const nextItems = items.map(((it: Record<string, unknown>) => {
  const same = (String((it["id"] ?? "")) === leadId) || (String((it["url"] ?? "")) === url);
  if (!(same)) {
    return it;
  }
  matched = true;
  return { ...(it), branchName, "domain": meta.domain, "level": meta.level, qualityScore, "runId": meta.slug, status, "title": meta.title };
}));
      if (matched) {
        writeFileSync(inboxPath, `${JSON.stringify({ "description": (parsed.description ?? "Manual human drop-box for ad-hoc links, X threads, papers, repos, or UX ideas. Entries are harvested at top human priority by `bun run research-scout`."), "items": nextItems, "version": (parsed.version ?? 1) }, null, 2)}\n`, "utf8");
      }
    }
  } catch (inboxErr) {
    undefined;
  }
  return;
};
