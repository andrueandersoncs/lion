// Generated from specs/metrics/research-execute.lion.json by `bun run extract`. Do not edit by hand.
/**
 * End-to-end autonomous branch-isolated deep research executor with arXiv/URL metadata hydration, SSRF-safe primary source prefetch, headless agy/claude execution, 12-gate mechanical quality auditing, automatic self-repair, and structured run reporting.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type AgentRunnerKind, runAgentPromptAsync } from "./agent-runner.ts";
import { cleanGitEnv, gitEnvForCwd } from "./git-env.ts";
import { gitExec, resolveGitSha, runGitSpeculativeMergeCycle } from "./merge-queue-cli.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { defaultResearchLedgerPath, isoWeekKeyFromDateCompact, readResearchLedgerSnapshot, recordResearchLedgerEntry } from "./research-ledger.ts";
import { promoteRoadmapCandidatesToQueue } from "./research-promote.ts";
import { cleanSourceTitle, deriveResearchSlug, deriveShortPrefixFromSlug, estimateResearchRunCostCents, evaluateResearchQualityGates, evaluateResearchSelfReviewVerdict, extractArxivIdFromUrl, extractGitHubRepoFromUrl, extractVerdictExcerpt, inferDomainFromText, inferLevelFromText, isCleanHttpUrl, type ResearchQualityChecks, type ResearchQualityScorecard, selectResearchRunDecision, selectResearchSelfReviewDecision, shouldAutoPromoteAfterReview } from "./research-quality-kernel.ts";
import { buildAdversarialReviewPrompt, parseResearchSelfReviewFile, type ResearchSelfReviewReport, resolveSharedResearchRunsDir, summarizeQueueForSelfReview, updateInboxLeadStatus } from "./research-self-review.ts";
import { assertBranchIsolatedSafety, canAutoLandResearchBranch, evaluateRunnerCycleAllowance, formatAutoBranchName } from "./research-runner-kernel.ts";
import { REPOSITORY } from "./sources.ts";
import { enqueueMergeItem } from "./work-queue.ts";

export { buildAdversarialReviewPrompt } from "./research-self-review.ts";

export interface HydratedLeadMetadata {
  readonly abstract: string;
  readonly arxivId: string;
  readonly authors: string;
  readonly categories: string;
  readonly defaultBranch?: string | undefined;
  readonly domain: string;
  readonly githubRepo?: string | undefined;
  readonly htmlUrl: string;
  readonly level: string;
  readonly publishedCompact: string;
  readonly slug: string;
  readonly title: string;
  readonly url: string;
}

export interface ResearchAuditMetrics {
  readonly candidatesCount: number;
  readonly checks: ResearchQualityChecks;
  readonly closedObligationsCount: number;
  readonly detailLog: readonly string[];
  readonly externalPublishersCount: number;
  readonly liveCapProbesCount: number;
  readonly reportBytes: number;
  readonly scorecard: ResearchQualityScorecard;
}

export interface ResearchExecutionCharter {
  readonly allowAutoMergeToMain: boolean;
  readonly autoPromoteToQueue?: boolean | undefined;
  readonly budget: {
    readonly circuitBreakerMinPromotions: number;
    readonly circuitBreakerWindow: number;
    readonly dailyMaxCents: number;
    readonly perRunMaxCents: number;
    readonly tier2DeepDiveCostCents: number;
    readonly weeklyMaxCents: number;
  };
  readonly schedule: {
    readonly branchPrefix: string;
    readonly digestDir: string;
    readonly mergeCommand: string;
  };
}

export interface AutonomousResearchAgentOutcome {
  readonly cacheReadTokens?: number | undefined;
  readonly costUsd: number;
  readonly error?: string | undefined;
  readonly finalText: string;
  readonly inputTokens?: number | undefined;
  readonly ok: boolean;
  readonly outputTokens?: number | undefined;
  readonly tokens: number;
  readonly turns: number;
}

export interface AutonomousResearchRunOptions {
  readonly autoLand?: boolean | undefined;
  readonly charter: ResearchExecutionCharter;
  readonly critic?: boolean | undefined;
  readonly dateCompact: string;
  readonly deepReview?: boolean | undefined;
  readonly domain?: string | undefined;
  readonly drainMergeNow?: boolean | undefined;
  readonly dryRun?: boolean | undefined;
  readonly executeAgent?: ((ctx: { readonly branchName: string; readonly isRepair: boolean; readonly prefix: string; readonly prompt: string; readonly slug: string; readonly worktreeDir: string }) => Promise<AutonomousResearchAgentOutcome>) | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly leadId: string;
  readonly ledgerPath?: string | undefined;
  readonly level?: string | undefined;
  readonly model?: string | undefined;
  readonly notes?: string | undefined;
  readonly printTimeout?: string | undefined;
  readonly relatedUrls?: readonly string[] | undefined;
  readonly repoRoot?: string | undefined;
  readonly reviewerModel?: string | undefined;
  readonly runner?: AgentRunnerKind | undefined;
  readonly runnerBin?: string | undefined;
  readonly storePath?: string | undefined;
  readonly title?: string | undefined;
  readonly url: string;
}

export interface AutonomousResearchRunReport {
  readonly audit: ResearchAuditMetrics;
  readonly autoPromotedCount?: number | undefined;
  readonly branchName: string;
  readonly changedFiles: readonly string[];
  readonly commitSha: string;
  readonly completedAt: string;
  readonly costCents: number;
  readonly costUsd: number;
  readonly criticApplied?: boolean | undefined;
  readonly deepReviewApplied?: boolean | undefined;
  readonly digestPath: string;
  readonly domain: string;
  readonly dryRun: boolean;
  readonly error: string | undefined;
  readonly explorerAvailable?: boolean | undefined;
  readonly id: string;
  readonly landedOnMain?: boolean | undefined;
  readonly leadId: string;
  readonly level: string;
  readonly mergeCommand: string;
  readonly mergeQueued?: boolean | undefined;
  readonly ok: boolean;
  readonly phase?: "agent" | "failed" | "landed" | "prefetch" | "queued_merge" | "repair" | "review" | "staged" | "verify" | undefined;
  readonly prefix: string;
  readonly promotedTaskIds?: readonly string[] | undefined;
  readonly relatedUrls?: readonly string[] | undefined;
  readonly repairAttempted: boolean;
  readonly reportMarkdown: string;
  readonly reportPath: string;
  readonly selfReview?: ResearchSelfReviewReport | undefined;
  readonly selfReviewApproved?: boolean | undefined;
  readonly selfReviewDepthScore?: number | undefined;
  readonly selfReviewSummary?: string | undefined;
  readonly selfReviewVerdict?: string | undefined;
  readonly slug: string;
  readonly title: string;
  readonly tokens: number;
  readonly turns: number;
  readonly url: string;
  readonly verdictSummary: string;
  readonly wipSaved: boolean;
}

export const DEFAULT_RESEARCH_MODEL: string = "gemini-4-neon-high";

const ENTRY_RE: RegExp = new RegExp("<entry>([\\s\\S]*?)<\\/entry>", "i");

const TITLE_RE: RegExp = new RegExp("<title[^>]*>([\\s\\S]*?)<\\/title>", "i");

const SUMMARY_RE: RegExp = new RegExp("<summary[^>]*>([\\s\\S]*?)<\\/summary>", "i");

const PUBLISHED_RE: RegExp = new RegExp("<published[^>]*>([\\s\\S]*?)<\\/published>", "i");

const CATEGORY_RE: RegExp = new RegExp("<category[^>]*term=\"([^\"]+)\"", "gi");

const AUTHOR_RE: RegExp = new RegExp("<author>[\\s\\S]*?<name>([\\s\\S]*?)<\\/name>[\\s\\S]*?<\\/author>", "gi");

const WS_RE: RegExp = new RegExp("\\s+", "g");

const URL_SPLIT_RE: RegExp = new RegExp("[\\s,]+");

const DIST_PACKAGES: readonly string[] = ["core", "cli", "ui", "rex", "typesafe-ai", "agent", "examples", "history", "site-runtime"];

const collapseSpaces = (raw: string): string =>
  (raw.replace(WS_RE, " ")).trim();

/** Parses whitespace-, newline-, or comma-separated companion URLs into a deduplicated array of clean http/https URLs. */
export const parseRelatedUrlsText = (raw: string): readonly string[] => {
  const seen = new Set<string>();
  const out = [] as string[];
  for (const part of (raw.trim()).split(URL_SPLIT_RE)) {
    {
      const u = part.trim();
      if (isCleanHttpUrl(u) && !(seen.has(u))) {
        {
          seen.add(u);
          out.push(u);
        }
      }
    }
  }
  return out;
};

/** Fetches official arXiv Atom metadata, GitHub repository API metadata, or cleaned HTML title for a submitted URL, auto-classifies MAP-Elites domain & abstraction level, and derives a clean research slug. */
export const hydrateResearchLeadMetadata = async (rawUrl: string, existingTitle: string = "", existingDomain: string = "", existingLevel: string = "", fetchFn: typeof fetch | undefined = undefined): Promise<HydratedLeadMetadata> => {
  const cleanUrl = rawUrl.trim();
  const arxivId = extractArxivIdFromUrl(cleanUrl);
  const githubRepo = extractGitHubRepoFromUrl(cleanUrl);
  const fn = fetchFn ?? fetch;
  let title: string = cleanSourceTitle(existingTitle.trim(), githubRepo);
  let abstract: string = "";
  let authors: string = "";
  let categories: string = "";
  let publishedCompact: string = "";
  let htmlUrl: string = "";
  let defaultBranch: string = "main";
  let canonicalUrl: string = cleanUrl;
  if (arxivId.length > 0) {
    {
      canonicalUrl = `https://arxiv.org/abs/${arxivId}`;
      htmlUrl = `https://arxiv.org/html/${arxivId}`;
      try {
        {
          const apiUrl = `https://export.arxiv.org/api/query?id_list=${arxivId}`;
          const resp = await fn(apiUrl, { "headers": { "user-agent": "lion-research-scout/1.0" }, "signal": AbortSignal.timeout(10_000) });
          if (resp.ok) {
            {
              const xml = await resp.text();
              const entryMatch = ENTRY_RE.exec(xml);
              const blockText = entryMatch?.[1] ?? xml;
              const tMatch = TITLE_RE.exec(blockText);
              const sMatch = SUMMARY_RE.exec(blockText);
              const pMatch = PUBLISHED_RE.exec(blockText);
              const parsedTitle = collapseSpaces((tMatch?.[1] ?? ""));
              if ((parsedTitle.length > 0) && ((title.length === 0) || (title === cleanUrl) || title.startsWith("http"))) {
                title = parsedTitle;
              }
              abstract = collapseSpaces((sMatch?.[1] ?? ""));
              const rawPub = ((pMatch?.[1] ?? "")).trim();
              if (rawPub.length >= 10) {
                publishedCompact = (rawPub.slice(0, 10)).replaceAll("-", "");
              }
              const catMatches = Array.from(blockText.matchAll(CATEGORY_RE));
              const cats = catMatches.map(((m: RegExpMatchArray) => m[1] ?? ""));
              categories = (cats.filter(((c: string) => c.length > 0))).join(", ");
              const authMatches = Array.from(blockText.matchAll(AUTHOR_RE));
              const auths = (authMatches.slice(0, 8)).map(((m: RegExpMatchArray) => collapseSpaces((m[1] ?? ""))));
              authors = (auths.filter(((a: string) => a.length > 0))).join(", ");
            }
          }
        }
      } catch (arxivErr) {
        undefined;
      }
    }
  } else if (githubRepo.length > 0) {
    {
      canonicalUrl = `https://github.com/${githubRepo}`;
      try {
        {
          const ghApiUrl = `https://api.github.com/repos/${githubRepo}`;
          const ghResp = await fn(ghApiUrl, { "headers": { "accept": "application/vnd.github+json", "user-agent": "lion-research-scout/1.0" }, "signal": AbortSignal.timeout(8000) });
          if (ghResp.ok) {
            {
              const ghJson = (await ghResp.json()) as Record<string, unknown>;
              const fullName = String((ghJson["full_name"] ?? githubRepo));
              const desc = collapseSpaces(String((ghJson["description"] ?? "")));
              const defBr = String((ghJson["default_branch"] ?? "main"));
              if (defBr.length > 0) {
                defaultBranch = defBr;
              }
              const ownerObj = (ghJson["owner"] ?? {  }) as Record<string, unknown>;
              const ownerLogin = String((ownerObj["login"] ?? ""));
              if (ownerLogin.length > 0) {
                authors = ownerLogin;
              }
              const langStr = String((ghJson["language"] ?? ""));
              const rawTopics = Array.isArray(ghJson["topics"]) ? ((ghJson["topics"] as unknown[])).map(((tp: unknown) => String(tp))) : [];
              const catList = langStr.length > 0 ? rawTopics.concat([langStr]) : rawTopics;
              categories = catList.join(", ");
              abstract = desc;
              const rawPushed = String(((ghJson["pushed_at"] ?? ghJson["created_at"]) ?? ""));
              if (rawPushed.length >= 10) {
                publishedCompact = (rawPushed.slice(0, 10)).replaceAll("-", "");
              }
              const ghTitle = desc.length > 0 ? `${fullName}: ${desc}` : fullName;
              if ((title.length === 0) || (title === cleanUrl) || (title === githubRepo) || title.startsWith("http")) {
                title = ghTitle;
              }
            }
          }
        }
      } catch (ghErr) {
        undefined;
      }
      if ((title.length === 0) || (title === cleanUrl) || (title === githubRepo)) {
        try {
          {
            const resp = await fn(canonicalUrl, { "headers": { "user-agent": "Mozilla/5.0 (compatible; lion-research-reader)" }, "signal": AbortSignal.timeout(8000) });
            if (resp.ok) {
              {
                const html = ((await resp.text())).slice(0, 65_536);
                const tMatch = TITLE_RE.exec(html);
                const parsedTitle = cleanSourceTitle(collapseSpaces((tMatch?.[1] ?? "")), githubRepo);
                if (parsedTitle.length > 0) {
                  title = parsedTitle;
                }
              }
            }
          }
        } catch (ghHtmlErr) {
          undefined;
        }
      }
    }
  } else if (((title.length === 0) || (title === cleanUrl)) && (cleanUrl.startsWith("https://") || cleanUrl.startsWith("http://"))) {
    try {
      {
        const resp = await fn(cleanUrl, { "headers": { "user-agent": "Mozilla/5.0 (compatible; lion-research-reader)" }, "signal": AbortSignal.timeout(8000) });
        if (resp.ok) {
          {
            const html = ((await resp.text())).slice(0, 65_536);
            const tMatch = TITLE_RE.exec(html);
            const parsedTitle = cleanSourceTitle(collapseSpaces((tMatch?.[1] ?? "")), "");
            if (parsedTitle.length > 0) {
              title = parsedTitle;
            }
          }
        }
      }
    } catch (htmlErr) {
      undefined;
    }
  }
  if (title.length === 0) {
    title = canonicalUrl;
  }
  const classifyText = `${title} ${categories} ${abstract}`;
  const domain = inferDomainFromText(classifyText, ((existingDomain.trim()).length > 0 ? existingDomain : "pl_compilers"));
  const level = inferLevelFromText(classifyText, ((existingLevel.trim()).length > 0 ? existingLevel : "system"));
  const slug = deriveResearchSlug(title, canonicalUrl, (githubRepo.length > 0 ? githubRepo : (arxivId.length > 0 ? `arxiv-${arxivId}` : "research-lead")));
  return { abstract, arxivId, authors, categories, defaultBranch, domain, githubRepo, htmlUrl, level, publishedCompact, slug, title, "url": canonicalUrl };
};

const prefetchPrimarySources = async (worktreeDir: string, prefix: string, meta: HydratedLeadMetadata, relatedUrls: readonly string[] = [], fetchFn: typeof fetch | undefined = undefined): Promise<readonly string[]> => {
  const saved = [] as string[];
  const fn = fetchFn ?? fetch;
  const pageTextScript = join(worktreeDir, "skills/lion-research/scripts/page-text.mjs");
  const sourcesDir = join(worktreeDir, "research/sources");
  mkdirSync(sourcesDir, { "recursive": true });
  const recordSavedText = (sourceId: string, rawText: string) => {
  const txt = rawText.trim();
  if (txt.length > 80) {
    {
      const relPath = `research/sources/${sourceId}.txt`;
      writeFileSync(join(worktreeDir, relPath), `${txt}\n`, "utf8");
      const sha = (((createHash("sha256")).update(txt)).digest("hex")).slice(0, 12);
      saved.push(`${relPath} (${txt.length} chars, sha256=${sha})`);
      process.stderr.write(`[research] prefetched ${relPath} (${txt.length} chars)\n`);
    }
  }
  return;
};
  const fetchAndSave = (targetUrl: string, sourceId: string) => {
  const res = spawnSync("node", [pageTextScript, targetUrl, "--max-bytes", "4194304"], { "cwd": worktreeDir, "encoding": "utf8", "env": cleanGitEnv(), "maxBuffer": 16_777_216 });
  const txt = ((res.stdout ?? "")).trim();
  if ((res.status === 0) && (txt.length > 200)) {
    recordSavedText(sourceId, txt);
  }
  return;
};
  const ghRepo = meta.githubRepo ?? "";
  if (meta.arxivId.length > 0) {
    {
      fetchAndSave(meta.url, `${prefix}-paper-abs`);
      if (meta.htmlUrl.length > 0) {
        fetchAndSave(meta.htmlUrl, `${prefix}-paper-full`);
      }
    }
  } else if (ghRepo.length > 0) {
    {
      const branch = meta.defaultBranch ?? "main";
      try {
        {
          const readmeUrl = `https://raw.githubusercontent.com/${ghRepo}/${branch}/README.md`;
          const rmResp = await fn(readmeUrl, { "headers": { "user-agent": "lion-research-scout/1.0" }, "signal": AbortSignal.timeout(10_000) });
          if (rmResp.ok) {
            recordSavedText(`${prefix}-repo-readme`, (await rmResp.text()));
          }
        }
      } catch (rmErr) {
        undefined;
      }
      try {
        {
          const treeUrl = `https://api.github.com/repos/${ghRepo}/git/trees/${branch}?recursive=1`;
          const trResp = await fn(treeUrl, { "headers": { "accept": "application/vnd.github+json", "user-agent": "lion-research-scout/1.0" }, "signal": AbortSignal.timeout(10_000) });
          if (trResp.ok) {
            {
              const trJson = (await trResp.json()) as { readonly tree?: readonly { readonly path?: string; readonly size?: number; readonly type?: string }[]; readonly truncated?: boolean };
              const entries = trJson.tree ?? [];
              const blobs = entries.filter(((e: { readonly type?: string }) => e.type === "blob"));
              const lines = [`GitHub Repository Tree: ${ghRepo} (branch: ${branch})`, `URL: ${meta.url}`, `Title: ${meta.title}`, `Total entries: ${entries.length} | Total blob files: ${blobs.length} | Truncated: ${String((trJson.truncated === true))}`, ""];
              for (const e of entries.slice(0, 500)) {
                lines.push(`${e.type ?? "blob"} ${e.size ?? 0} ${e.path ?? ""}`);
              }
              recordSavedText(`${prefix}-repo-tree`, lines.join("\n"));
            }
          }
        }
      } catch (trErr) {
        undefined;
      }
      if (saved.length === 0) {
        fetchAndSave(meta.url, `${prefix}-repo-page`);
      }
    }
  } else {
    fetchAndSave(meta.url, `${prefix}-primary-source`);
  }
  let relIdx: number = 0;
  for (const relUrl of relatedUrls) {
    {
      if (!(isCleanHttpUrl(relUrl)) || (relUrl === meta.url)) {
        continue;
      }
      relIdx += 1;
      fetchAndSave(relUrl, `${prefix}-rel-${relIdx}`);
      const relArxiv = extractArxivIdFromUrl(relUrl);
      if (relArxiv.length > 0) {
        fetchAndSave(`https://arxiv.org/html/${relArxiv}`, `${prefix}-rel-${relIdx}-full`);
      }
    }
  }
  return saved;
};

const buildExistingOntologySummary = (repoRoot: string): string => {
  const runsDir = join(repoRoot, "research/runs");
  const runs = existsSync(runsDir) ? (readdirSync(runsDir)).sort() : [];
  return `Existing research runs (${runs.length}): ${runs.join(", ")}`;
};

/** Builds the full Lion proof-building autonomous research prompt (or targeted self-repair prompt) enforcing verbatim quotes, multi-publisher corroboration, live codebase probes, formal Lion proofs, live capability probes, caveats, and all 12 mechanical quality gates. */
export const buildAutonomousResearchPrompt = (meta: HydratedLeadMetadata, prefix: string, dateCompact: string, ontologySummary: string, prefetchedFiles: readonly string[], userNotes: string = "", repairDiagnostics: string = "", relatedUrls: readonly string[] = []): string => {
  const slug = meta.slug;
  const prefetchedBlock = prefetchedFiles.length > 0 ? prefetchedFiles.join("\n- ") : "(none pre-fetched; fetch primary text via page-text.mjs)";
  const relatedBlock = relatedUrls.length > 0 ? `\n- Companion Related URLs to synthesize together:\n  - ${relatedUrls.join("\n  - ")}` : "";
  const repairBlock = (repairDiagnostics.trim()).length > 0 ? `\n\nCRITICAL SELF-REPAIR PASS — Fix ALL failing mechanical quality gates below without regressing passing gates:\n${repairDiagnostics}\nRe-run replay, check-quotes, build-explorer, bun run policy, and bun run --cwd packages/site-runtime artifacts before finishing.\n` : "";
  const notesBlock = (userNotes.trim()).length > 0 ? `\nUser focus notes: ${userNotes.trim()}` : "";
  const pubDateHint = meta.publishedCompact.length > 0 ? meta.publishedCompact : dateCompact;
  const ghRepo = meta.githubRepo ?? "";
  const isGitHub = ghRepo.length > 0;
  const subjectKind = isGitHub ? "GitHub Repository" : (meta.arxivId.length > 0 ? "arXiv Paper" : "Web Source");
  const repoDeepGuide = isGitHub ? `\n   - GITHUB REPOSITORY COMPLETENESS RULE: Inspect the pre-fetched complete file tree (\`research/sources/${prefix}-repo-tree.txt\`) and README (\`research/sources/${prefix}-repo-readme.txt\`). Fetch and save verbatim raw primary sources under \`research/sources/\` for EVERY top-level skill/module/component in the repository (INCLUDING deferred or rejected ones — NEVER describe or count details of a skill/script/module without saving its verbatim source file!) plus key executable/security/measurement scripts (e.g. redactors, test suites, CLI/measurement harnesses, manifests). Ground your comprehensiveness proof universe directly in the exact repository tree count.` : "";
  return `You are Lion's Autonomous Proof-Building Research Agent executing a complete, publication-grade deep research run inside an isolated git worktree.\nYour output is graded mechanically against 12 strict Lion quality gates and MUST match or exceed the rigor of Lion's best manual research runs (e.g. research/runs/nonstop-research/report.md and research/runs/code-redundancy/report.md).\n${repairBlock}\nTarget Research Subject (${subjectKind}):\n- Title: ${meta.title}\n- URL: ${meta.url}\n- Full-Text HTML URL: ${meta.htmlUrl.length > 0 ? meta.htmlUrl : "(same as URL)"}\n- Authors / Maintainer: ${meta.authors.length > 0 ? meta.authors : "(inspect source)"}\n- Published / Updated: ${pubDateHint}\n- MAP-Elites Niche: domain=\`${meta.domain}\`, level=\`${meta.level}\`\n- Run Slug: \`${slug}\` | Run ID Prefix: \`${prefix}-\` | Today UTC: \`${dateCompact}\`${relatedBlock}${notesBlock}\n- Pre-fetched primary source files already saved in this worktree:\n- ${prefetchedBlock}\n- ${ontologySummary}\n\nMandatory Proof-Building Research Procedure (follow guidelines/researching.md & skills/lion-research/SKILL.md strictly):\n1. READ FULL PRIMARY EVIDENCE & CORROBORATE INDEPENDENTLY:\n   - Read the pre-fetched primary source text(s) thoroughly (every mechanism, algorithm, script, benchmark, ablation, security boundary, and limitation).${repoDeepGuide}\n   - Fetch and save AT LEAST 2 additional independent external primary sources (from distinct publishers — e.g. key baselines, open specifications, benchmarks, or foundational papers cited by this work, or official primary docs) using \`node skills/lion-research/scripts/page-text.mjs "<url>" > research/sources/${prefix}-<name>.txt\` so findings achieve >= 3 distinct external publishers and multi-publisher \`corroborated\` status.\n   - Check existing runs in \`research/runs/\` (especially \`moldable-ux\`, \`repl-on-lion-ui\`, \`rex-integration\`, \`self-improvement\`, \`nonstop-research\`, \`unified-project-db\`, \`jaz-harness\`, \`autofit\`, \`code-redundancy\`) to reuse vocabulary and build directly on prior Lion findings.\n2. AUDIT LION LIVE AT HEAD (HOST PROBE) + PROVE BOUNDS & SAFETY IN LION (FORMAL PROBE):\n   - Inspect ALL Lion packages relevant to this subject (check \`packages/ui\`, \`packages/rex\` including \`<lion-rex-canvas>\`, \`packages/repl\`, \`packages/site-runtime\`, \`packages/agent\`, \`packages/cli\`, \`packages/metrics\`, \`packages/core\`, \`improvement/\`, \`policy/\`, \`skills/\`, \`docs-model/\`).\n   - Write an executable host audit probe \`research/probes/${slug}/run.mjs\` (hoist all regexes to top-level constants and run \`bunx ultracite check research/probes/${slug}\` so Pass 1 passes lint cleanly!) that measures concrete, real Lion codebase metrics/gaps relevant to the subject and saves verbatim output via \`emitOrSnapshot\` (from \`research/probes/safe-runner.mjs\`) into \`research/sources/lion-host-${prefix}-${dateCompact}.txt\`. Run it with \`--snapshot\`.\n   - Write an executable Lion formal proof suite \`research/probes/${prefix}-formal-proofs.json\` using real \`proof/bounds\`, \`proof/prove\`, \`proof/smt\`, \`proof/invariant\`, \`proof/bmc\`, and \`proof/valid?\` proving quantitative speedup/cost/fidelity bounds and safety/refinement guarantees relevant to adopting the paper's mechanisms in Lion! Run \`node research/probes/run.mjs lion-probes-${prefix}-${dateCompact} ${prefix}-formal-proofs\` so its verbatim \`proof/valid? = true\` output is saved in \`research/sources/lion-probes-${prefix}-${dateCompact}.txt\`. Also write a kernel-verified Lion proof of comprehensiveness \`research/probes/${prefix}-comprehensiveness-proof.json\` (\`proof/prove\` + \`proof/valid?\` + counterfactual \`assuming\` omission checks over the grounded scope universe, verified with \`bun packages/cli/dist/bin.mjs\`) and register \`["comprehensiveness_proof", "${slug}", <universe_n>, <covered_n>, "research/probes/${prefix}-comprehensiveness-proof.json"]\` in the frame step (enforced by \`bun run policy\`).\n   - IMPORTANT timestamp rule: for any \`Lion probes\` source published today, ALWAYS use 14-digit timestamp integer \`${dateCompact}HHMMSS\` (e.g. \`${dateCompact}153000\`) instead of 8-digit \`${dateCompact}\` to avoid same-day \`probe_contradiction\` ties!\n3. EXTEND LION'S SHARED RESEARCH ONTOLOGY (\`research/steps/\` & \`research/notes/\`):\n   - Read \`research/steps/01-frame.src.json\` and a recent frame step like \`research/steps/20261204-142000-mux-frame.json\` (plus \`research/runs/nonstop-research/page.json\`) so every relation & \`Says\` schema matches 100%.\n   - Create conflict-free timestamped steps:\n     * \`research/steps/${dateCompact}-150000-${prefix}-frame.json\`: weigh >= 5 concrete candidates (\`candidate\`, \`weighed_in\` with \`"${slug}"\`, \`uses\`, \`offers\`, \`builds_on\` where staged, plus at least 1 deferred/rejected option so tradeoffs are sharp!), explicit \`concern\`, \`concern_meta\` (\`inherent_limit\`|\`gateable_tradeoff\`|\`complexity_cost\`|\`composability_break\`), \`mitigation\`, >= 3 formal \`obligation\`s (\`${prefix}-ob-...\`) with data-driven \`closed_obligation\` rules, >= 3 \`assumption\`s (\`${prefix}-a-...\`) with \`violated\` rules (testing real hypotheses where evidence confirms or overturns them!), and the mandatory \`["invariant", ["and", ["weighed_in", "?c", ["quote", "${slug}"]], ["unexamined_adoption", "?c"]], {"assert": "none"}]\`.\n     * \`research/notes/${dateCompact}-150001-${prefix}-sources.json\` -> \`node skills/lion-research/scripts/record.mjs ...\` -> \`research/steps/${dateCompact}-150001-${prefix}-sources.json\` (verbatim quotes from all external sources, including \`covers\` with \`"is": false\` for every \`concern_meta\` caveat — NEVER \`is: true\`!).\n     * \`research/notes/${dateCompact}-150002-${prefix}-lion.json\` -> \`record.mjs\` -> \`research/steps/${dateCompact}-150002-${prefix}-lion.json\` (verbatim quotes from host probe & formal proof probe outputs!).\n   - Every number in \`says\` MUST appear verbatim as digits in its \`quote\` (keep \`unquoted = []\`!). Every claim MUST be read by an \`answer\` rule.\n4. LIVE OFFLINE CAPABILITY PROBES (\`research/probes/capabilities/${slug}.json\`):\n   - Create \`research/probes/capabilities/${slug}.json\` with >= 4 deterministic offline boolean probes (\`{"id": "cap-${prefix}-...", "run": "${slug}", "feature": "<exact feature string matching offers/lion claim>", "program": <pure Lion expr using repo/files, repo/read, repo/json, string/includes, array/length, and/or/cond — NO repo/run, NO network>}\`) covering EVERY present-tense \`{"lion": feature, "has": true/false}\` claim in this run.\n5. REPORT, INTERACTIVE PAGE, README & FRONTIER TAXONOMY:\n   - Write \`research/runs/${slug}/report.md\` (thorough, deeply specific, >= 5,000 bytes) with sections: \`## Verdict\`, deep technical analysis of the paper's mechanisms & empirical benchmarks, \`## Staged Adoption Roadmap, Package Placement & Concrete Lion Caveats\` (explicit table with \`@lionlang/core\` LOC impact, Goal #1 composability, Goal #2 complexity, package placement, and concrete gates for every adopted option), \`## Already Covered, Deferred & Rejected Options\`, \`## Formal Proof Obligations\`, \`## Assumptions Tested\`, \`## Epistemic Integrity, Corroboration & Limits\`, and \`## Sources\`.\n   - Write \`research/runs/${slug}/page.json\` matching the exact schema of \`research/runs/nonstop-research/page.json\`.\n   - Append a row for \`${slug}\` to the runs table in \`research/README.md\`.\n   - Add \`["explored_run", "${slug}", "${meta.domain}", "${meta.level}"]\` to the fact block in \`research/frontier/taxonomy.json\`.\n6. VERIFY ALL 12 MECHANICAL GATES BEFORE FINISHING (DO NOT run git commit; leave verified files in working tree):\n   - \`(cd research && LION_CLI="bun ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/replay.mjs --no-cache)\`\n   - \`(cd research && node ../skills/lion-research/scripts/check-quotes.mjs)\`\n   - \`(cd research && LION_CLI="bun ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/lion.mjs checks.json --database model.json)\` -> confirm 0 unquoted, 0 misquoted, 0 probe_contradiction, 0 inverted_concern_claim, 0 unexamined_adoption, 0 unjudged, 0 unread claims, 0 open_obligation for \`${prefix}-\`.\n   - \`(cd research && LION_CLI="bun ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/build-explorer.mjs model.json --page runs/${slug}/page.json --out runs/${slug}/explorer.html)\` -> confirm clean build, then remove untracked \`research/model.json\`, \`research/runs/${slug}/explorer.html\`, and \`research/runs/${slug}/page-check.json\`.\n   - \`bun run policy\` -> confirm 0 violations!\n   - \`bun run --cwd packages/site-runtime artifacts\` -> confirm \`docs/research.html\` builds cleanly!\n`;
};

/** Builds a Phase-3 adversarial senior-maintainer critic-and-refiner prompt auditing a passing research run against Lion's manual gold-standard bar to expand sources, codebase precision, formal rigor, and caveats. */
export const buildAdversarialCriticPrompt = (slug: string, prefix: string, url: string, passedCount: number, totalCount: number): string => {
  return `Adversarial Critic & Depth Refinement Pass for autonomous research run \`${slug}\` (prefix \`${prefix}-\`, target: ${url}, current scorecard: ${passedCount}/${totalCount}).\nAudit and UPGRADE the worktree directly against our gold-standard manual run \`research/runs/duckdb/report.md\` across five dimensions:\n1. SOURCE COMPLETENESS: Archive missed subpages/specs on \`${url}\` and ensure every recommended adoption has >= 3 independent external publishers.\n2. LION CODEBASE PRECISION: Verify every present-tense Lion capability claim against actual files in \`packages/core\`, \`packages/metrics\`, \`packages/agent\`, \`packages/cli\`, \`skills/\` and back it with deterministic offline capability probes in \`research/probes/capabilities/${slug}.json\`.\n3. FORMAL PROOF RIGOR: Strengthen obligations using real Lion solver proofs (\`proof/prove\`, \`proof/smt\`, \`proof/bounds\`, \`proof/invariant\`, \`proof/bmc\`, \`proof/liveness\`, \`proof/refines\`, \`proof/sensitivity\`, \`graph/cycles\`, \`graph/dominators\`).\n4. CAVEATS & ANTI-PATTERNS: Ensure every adoption states concrete Goal #1/#2 tradeoffs, package placement, and required gates, and model conflicting patterns as deferred/rejected.\n5. STRICT PROSE & LINT CHECK: Re-run \`replay.mjs --no-cache\`, \`check-quotes.mjs\`, \`check-report.mjs --report research/runs/${slug}/report.md --facts research/model.json\`, \`build-explorer.mjs model.json --page runs/${slug}/page.json --out runs/${slug}/explorer.html\`, \`bunx ultracite check research/probes/${slug}\`, \`bun run --cwd packages/site-runtime artifacts\`, and \`bun run policy\`. Remove untracked \`research/model.json\`, \`explorer.html\`, and \`page-check.json\`. Do NOT commit.`;
};

/** Independently audits an autonomous research worktree against all 12 mechanical quality gates (replay, quotes, Datalog hygiene, closed obligations, substantive report + check-report.mjs --facts, explorer build, multi-publisher corroboration, host/formal/live capability probes, policy + ultracite probe lint, and site artifacts). */
export const auditAutonomousResearchWorktree = (worktreeDir: string, slug: string, prefix: string): ResearchAuditMetrics => {
  const absWorktreeDir = resolve(worktreeDir);
  const detailLog = [] as string[];
  const researchDir = join(absWorktreeDir, "research");
  const cliBin = join(absWorktreeDir, "packages/cli/dist/bin.mjs");
  const lionEnv = { ...(gitEnvForCwd(absWorktreeDir)), "LION_CLI": `bun ${cliBin}` };
  const replayRes = spawnSync("node", [join(absWorktreeDir, "skills/lion-research/scripts/replay.mjs"), "--no-cache"], { "cwd": researchDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 33_554_432 });
  const replayOk = replayRes.status === 0;
  if (!(replayOk)) {
    detailLog.push(`replay.mjs failed: ${(((replayRes.stderr ?? replayRes.stdout) ?? "error")).slice(0, 400)}`);
  }
  const quotesRes = spawnSync("node", [join(absWorktreeDir, "skills/lion-research/scripts/check-quotes.mjs")], { "cwd": researchDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 16_777_216 });
  const quotesOk = quotesRes.status === 0;
  if (!(quotesOk)) {
    detailLog.push(`check-quotes.mjs failed: ${(((quotesRes.stderr ?? quotesRes.stdout) ?? "error")).slice(0, 400)}`);
  }
  let zeroUnquoted: boolean = false;
  let zeroMisquoted: boolean = false;
  let zeroUnexamined: boolean = false;
  let obligationsClosed: boolean = false;
  let corroboratedPublishersOk: boolean = false;
  let candidatesCount: number = 0;
  let closedObligationsCount: number = 0;
  let externalPublishersCount: number = 0;
  const modelPath = join(researchDir, "model.json");
  if (replayOk && existsSync(modelPath)) {
    {
      const prefDash = `${prefix}-`;
      const auditProg = JSON.stringify({ "candidates": ["find", "?c", ["weighed_in", "?c", ["quote", slug]]], "closedObs": ["find", "?o", ["and", ["closed_obligation", "?o", "?_s", "?_d"], ["string/startsWith", "?o", ["quote", prefDash]]]], "extPubs": ["aggregate/unique", ["find", "?p", ["and", ["source", "?s", "?_u", "?_t", "?p", "?_k", "?_d"], ["string/startsWith", "?s", ["quote", prefDash]], ["!=", "?p", ["quote", "Lion probes"]]]]], "inverted": ["find", "?c", ["inverted_concern_claim", "?c", "?_f", "?_t"]], "misquoted": ["find", "?c", ["misquoted", "?c", "?_to", "?_q", "?_r", "?_s"]], "openObs": ["find", "?o", ["and", ["open_obligation", "?o"], ["string/startsWith", "?o", ["quote", prefDash]]]], "probeContra": ["find", "?f", ["probe_contradiction", "?f"]], "unexamined": ["find", "?c", ["and", ["weighed_in", "?c", ["quote", slug]], ["unexamined_adoption", "?c"]]], "unjudged": ["find", "?c", ["and", ["weighed_in", "?c", ["quote", slug]], ["unjudged", "?c"]]], "unquoted": ["find", "?c", ["and", ["unquoted", "?c", "?_f", "?_v"], ["string/startsWith", "?c", ["quote", prefDash]]]], "unreadClaims": ["find", "?c", ["and", ["claim", "?c", "?_s", "?_q", "?_y"], ["string/startsWith", "?c", ["quote", prefDash]], ["not", ["answer", "?_a", "?_v", "?c"]]]] });
      const qRes = spawnSync("bun", [cliBin, "-e", auditProg, "--database", modelPath], { "cwd": absWorktreeDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 33_554_432 });
      if (qRes.status === 0) {
        try {
          {
            const data = JSON.parse(qRes.stdout) as Record<string, readonly unknown[]>;
            const uq = ((data["unquoted"] ?? [])).length;
            const mq = ((data["misquoted"] ?? [])).length;
            const unex = ((data["unexamined"] ?? [])).length;
            const unj = ((data["unjudged"] ?? [])).length;
            const inv = ((data["inverted"] ?? [])).length;
            const pc = ((data["probeContra"] ?? [])).length;
            const uc = ((data["unreadClaims"] ?? [])).length;
            const oo = ((data["openObs"] ?? [])).length;
            closedObligationsCount = ((data["closedObs"] ?? [])).length;
            candidatesCount = ((data["candidates"] ?? [])).length;
            externalPublishersCount = ((data["extPubs"] ?? [])).length;
            zeroUnquoted = (uq === 0) && (uc === 0);
            zeroMisquoted = mq === 0;
            zeroUnexamined = (unex === 0) && (unj === 0) && (inv === 0) && (pc === 0) && (candidatesCount >= 3);
            obligationsClosed = (oo === 0) && (closedObligationsCount >= 2);
            corroboratedPublishersOk = externalPublishersCount >= 3;
            if (!(zeroUnquoted)) {
              detailLog.push(`Datalog unquoted=${uq}, unreadClaims=${uc}`);
            }
            if (!(zeroMisquoted)) {
              detailLog.push(`Datalog misquoted=${mq}`);
            }
            if (!(zeroUnexamined)) {
              detailLog.push(`Datalog unexamined=${unex}, unjudged=${unj}, inverted=${inv}, probeContra=${pc}, candidates=${candidatesCount}`);
            }
            if (!(obligationsClosed)) {
              detailLog.push(`Obligations open=${oo}, closed=${closedObligationsCount} (need >= 2 closed, 0 open)`);
            }
            if (!(corroboratedPublishersOk)) {
              detailLog.push(`External publishers=${externalPublishersCount} (need >= 3 distinct external publishers with prefix ${prefDash})`);
            }
          }
        } catch (qParseErr) {
          detailLog.push(`Audit query JSON parse failed: ${String(qParseErr)}`);
        }
      } else {
        detailLog.push(`Audit query failed: ${((qRes.stderr ?? "error")).slice(0, 300)}`);
      }
    }
  }
  const reportFile = join(researchDir, "runs", slug, "report.md");
  let reportBytes: number = 0;
  let reportSubstantive: boolean = false;
  if (existsSync(reportFile)) {
    {
      const repTxt = readFileSync(reportFile, "utf8");
      reportBytes = (statSync(reportFile)).size;
      const repLower = repTxt.toLowerCase();
      let proseOk: boolean = true;
      if (replayOk && existsSync(modelPath) && existsSync(join(absWorktreeDir, "skills/lion-research/scripts/check-report.mjs"))) {
        {
          const crRes = spawnSync("node", [join(absWorktreeDir, "skills/lion-research/scripts/check-report.mjs"), "--report", reportFile, "--facts", modelPath], { "cwd": absWorktreeDir, "encoding": "utf8", "env": lionEnv });
          proseOk = crRes.status === 0;
          if (!(proseOk)) {
            detailLog.push(`check-report.mjs --facts failed: ${(((crRes.stderr ?? crRes.stdout) ?? "error")).slice(0, 350)}`);
          }
        }
      }
      reportSubstantive = proseOk && (reportBytes >= 3500) && repLower.includes("verdict") && repLower.includes("caveat") && repLower.includes("obligation") && repLower.includes("assumption") && repLower.includes("sources");
      if (!(reportSubstantive)) {
        detailLog.push(`report.md too thin, failed check-report.mjs --facts, or missing required sections (${reportBytes} bytes)`);
      }
    }
  } else {
    detailLog.push(`Missing research/runs/${slug}/report.md`);
  }
  const pageFile = join(researchDir, "runs", slug, "page.json");
  const expOut = join(researchDir, "runs", slug, "explorer.html");
  let pageBuiltOk: boolean = false;
  if (replayOk && existsSync(pageFile) && existsSync(modelPath)) {
    {
      const expRes = spawnSync("node", [join(absWorktreeDir, "skills/lion-research/scripts/build-explorer.mjs"), "model.json", "--page", `runs/${slug}/page.json`, "--out", `runs/${slug}/explorer.html`], { "cwd": researchDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 33_554_432 });
      pageBuiltOk = (expRes.status === 0) && existsSync(expOut);
      if (!(pageBuiltOk)) {
        detailLog.push(`build-explorer.mjs failed: ${(((expRes.stderr ?? expRes.stdout) ?? "error")).slice(0, 350)}`);
      }
    }
  } else {
    detailLog.push(`Missing page.json or model.json for explorer build: ${pageFile}`);
  }
  const hostProbeDir = join(researchDir, "probes", slug);
  const hostProbePresent = existsSync(hostProbeDir) && ((readdirSync(hostProbeDir)).length > 0);
  if (!(hostProbePresent)) {
    detailLog.push(`Missing host audit probe directory research/probes/${slug}/`);
  }
  const probesDir = join(researchDir, "probes");
  const probeFiles = existsSync(probesDir) ? readdirSync(probesDir) : [];
  const formalProbeName = probeFiles.find(((f: string) => f.startsWith(`${prefix}-`) && f.endsWith(".json")));
  const formalProofPresent = (formalProbeName !== undefined) && (readFileSync(join(probesDir, formalProbeName), "utf8")).includes("proof/");
  if (!(formalProofPresent)) {
    detailLog.push(`Missing formal Lion proof probe research/probes/${prefix}-*.json using proof/*`);
  }
  const capPath = join(researchDir, "probes/capabilities", `${slug}.json`);
  let liveCapProbesCount: number = 0;
  if (existsSync(capPath)) {
    try {
      {
        const parsedCaps = JSON.parse(readFileSync(capPath, "utf8"));
        if (Array.isArray(parsedCaps)) {
          liveCapProbesCount = parsedCaps.length;
        }
      }
    } catch (capErr) {
      undefined;
    }
  }
  const liveCapProbesPresent = liveCapProbesCount >= 3;
  if (!(liveCapProbesPresent)) {
    detailLog.push(`Need >= 3 live capability probes in research/probes/capabilities/${slug}.json (found ${liveCapProbesCount})`);
  }
  const polRes = spawnSync("bun", ["run", "policy"], { "cwd": absWorktreeDir, "encoding": "utf8", "env": cleanGitEnv(), "maxBuffer": 33_554_432 });
  let probeLintOk: boolean = true;
  if (hostProbePresent) {
    {
      const lintRes = spawnSync("bunx", ["ultracite", "check", `research/probes/${slug}`], { "cwd": absWorktreeDir, "encoding": "utf8", "env": cleanGitEnv(), "maxBuffer": 16_777_216 });
      probeLintOk = lintRes.status === 0;
      if (!(probeLintOk)) {
        detailLog.push(`ultracite check on research/probes/${slug} failed (hoist top-level regexes and format cleanly): ${(((lintRes.stderr ?? lintRes.stdout) ?? "lint error")).slice(0, 350)}`);
      }
    }
  }
  const unrelatedDiffRes = gitExec(worktreeDir, ["diff", "--name-only", "HEAD"]);
  const unrelatedFiles = findUnrelatedModifiedResearchFiles((unrelatedDiffRes.ok ? unrelatedDiffRes.stdout.split("\n") : []), slug, prefix);
  const isolationOk = unrelatedFiles.length === 0;
  if (!(isolationOk)) {
    detailLog.push(`Unrelated prior-run research files modified (restore via \`git checkout HEAD -- <file>\`): ${unrelatedFiles.join(", ")}`);
  }
  const policyOk = (polRes.status === 0) && probeLintOk && isolationOk;
  if (polRes.status !== 0) {
    detailLog.push(`bun run policy failed: ${(((polRes.stderr ?? polRes.stdout) ?? "error")).slice(0, 400)}`);
  }
  const artRes = spawnSync("bun", ["run", "--cwd", "packages/site-runtime", "artifacts"], { "cwd": absWorktreeDir, "encoding": "utf8", "env": cleanGitEnv(), "maxBuffer": 33_554_432 });
  const artifactsOk = artRes.status === 0;
  if (!(artifactsOk)) {
    detailLog.push(`site-runtime artifacts failed: ${(((artRes.stderr ?? artRes.stdout) ?? "error")).slice(0, 350)}`);
  }
  const checks = { artifactsOk, corroboratedPublishersOk, formalProofPresent, hostProbePresent, liveCapProbesPresent, obligationsClosed, pageBuiltOk, policyOk, quotesOk, replayOk, reportSubstantive, zeroMisquoted, zeroUnexamined, zeroUnquoted };
  const scorecard = evaluateResearchQualityGates(checks);
  return { candidatesCount, checks, closedObligationsCount, detailLog, externalPublishersCount, liveCapProbesCount, reportBytes, scorecard };
};

/** Filters `git diff --name-only HEAD` paths to flag any pre-existing tracked file under research/{steps,notes,sources,runs} belonging to an earlier unrelated research run. */
export const findUnrelatedModifiedResearchFiles = (modifiedPaths: readonly string[], slug: string, prefix: string): readonly string[] => {
  const flagged = [] as string[];
  for (const rawRel of modifiedPaths) {
    {
      const rel = rawRel.trim();
      if (rel.length === 0) {
        continue;
      }
      const isPriorHistory = rel.startsWith("research/steps/") || rel.startsWith("research/notes/") || rel.startsWith("research/sources/");
      const belongsToRun = rel.includes(`-${prefix}-`) || rel.includes(`/${prefix}-`) || rel.includes(slug);
      if (isPriorHistory && !(belongsToRun)) {
        flagged.push(rel);
      }
      if (rel.startsWith("research/runs/") && !(rel.startsWith(`research/runs/${slug}/`))) {
        flagged.push(rel);
      }
    }
  }
  return flagged;
};

/** Executes a complete branch-isolated autonomous deep research run for a target lead/URL: hydrates metadata, enforces charter safety & budget gates, prefetches primary sources, runs headless agent + 12-gate audit + optional self-repair, commits on research/auto/<date>-<slug>, records ledger & structured run report, and updates inbox status. */
export const executeAutonomousResearchLead = async (options: AutonomousResearchRunOptions): Promise<AutonomousResearchRunReport> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const charter = options.charter;
  const dateCompact = options.dateCompact;
  const ledgerPath = options.ledgerPath ?? defaultResearchLedgerPath(repoRoot);
  const ledgerSnap = readResearchLedgerSnapshot(ledgerPath, dateCompact, charter.budget.circuitBreakerWindow);
  const allowance = evaluateRunnerCycleAllowance(charter.budget.tier2DeepDiveCostCents, charter.budget.perRunMaxCents, ledgerSnap.spentTodayCents, charter.budget.dailyMaxCents, ledgerSnap.spentWeekCents, charter.budget.weeklyMaxCents, ledgerSnap.recentPromotions, charter.budget.circuitBreakerWindow, charter.budget.circuitBreakerMinPromotions);
  if (allowance !== "allow") {
    throw new Error(`Research cycle blocked by charter budget/circuit-breaker gate: ${allowance}`);
  }
  process.stderr.write(`[research] hydrating metadata for ${options.url}...\n`);
  const meta = await hydrateResearchLeadMetadata(options.url, (options.title ?? ""), (options.domain ?? ""), (options.level ?? ""), options.fetchFn);
  const slug = meta.slug;
  const prefix = deriveShortPrefixFromSlug(slug);
  const branchName = formatAutoBranchName(dateCompact, slug);
  if (!(assertBranchIsolatedSafety(branchName, charter.allowAutoMergeToMain))) {
    throw new Error(`Refused unsafe research branch: ${branchName}`);
  }
  const runId = `${dateCompact}-${slug}`;
  const digestRel = join(charter.schedule.digestDir, `${runId}.md`);
  const reportDir = resolveSharedResearchRunsDir(repoRoot, options.storePath);
  const reportPath = join(reportDir, `${runId}.json`);
  const emptyChecks = { "artifactsOk": false, "corroboratedPublishersOk": false, "formalProofPresent": false, "hostProbePresent": false, "liveCapProbesPresent": false, "obligationsClosed": false, "pageBuiltOk": false, "policyOk": false, "quotesOk": false, "replayOk": false, "reportSubstantive": false, "zeroMisquoted": false, "zeroUnexamined": false, "zeroUnquoted": false };
  if (options.dryRun === true) {
    return { "audit": { "candidatesCount": 0, "checks": emptyChecks, "closedObligationsCount": 0, "detailLog": ["dry-run"], "externalPublishersCount": 0, "liveCapProbesCount": 0, "reportBytes": 0, "scorecard": evaluateResearchQualityGates(emptyChecks) }, branchName, "changedFiles": [], "commitSha": "", "completedAt": (new Date()).toISOString(), "costCents": 0, "costUsd": 0, "digestPath": join(repoRoot, digestRel), "domain": meta.domain, "dryRun": true, "error": undefined, "id": runId, "leadId": options.leadId, "level": meta.level, "mergeCommand": charter.schedule.mergeCommand, "ok": true, prefix, "repairAttempted": false, "reportMarkdown": "", reportPath, slug, "title": meta.title, "tokens": 0, "turns": 0, "url": meta.url, "verdictSummary": `Dry-run planned for ${meta.title} on ${branchName}`, "wipSaved": false };
  }
  const wtDir = join(repoRoot, ".cache/research-worktrees", runId);
  if (existsSync(wtDir)) {
    {
      gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
      rmSync(wtDir, { "force": true, "recursive": true });
    }
  }
  mkdirSync(dirname(wtDir), { "recursive": true });
  const baseSha = resolveGitSha(repoRoot, "HEAD");
  const addRes = gitExec(repoRoot, ["worktree", "add", "-B", branchName, wtDir, "HEAD"]);
  if (!(addRes.ok)) {
    throw new Error(`git worktree add failed: ${addRes.stderr}`);
  }
  process.stderr.write(`[research] created isolated worktree on ${branchName} (${meta.domain} / ${meta.level})\n`);
  const relatedUrls = options.relatedUrls ?? [];
  let totalTurns: number = 0;
  let totalTokens: number = 0;
  let totalInputTokens: number = 0;
  let totalOutputTokens: number = 0;
  let totalCacheReadTokens: number = 0;
  let totalCostUsd: number = 0;
  let repairAttempted: boolean = false;
  let criticApplied: boolean = false;
  let deepReviewApplied: boolean = false;
  let explorerAvailable: boolean = false;
  let errMsg: string | undefined = undefined;
  let audit: ResearchAuditMetrics = { "candidatesCount": 0, "checks": emptyChecks, "closedObligationsCount": 0, "detailLog": [], "externalPublishersCount": 0, "liveCapProbesCount": 0, "reportBytes": 0, "scorecard": evaluateResearchQualityGates(emptyChecks) };
  let ok: boolean = false;
  let wipSaved: boolean = false;
  let commitSha: string = "";
  let changedFiles: readonly string[] = [] as readonly string[];
  let reportMarkdown: string = "";
  let autoPromotedCount: number = 0;
  let promotedTaskIds: readonly string[] = [] as readonly string[];
  let selfReview: ResearchSelfReviewReport | undefined = undefined;
  let selfReviewApproved: boolean = false;
  let landedOnMain: boolean = false;
  const persistPhase = (phaseName: "agent" | "failed" | "landed" | "prefetch" | "queued_merge" | "repair" | "review" | "staged" | "verify") => {
  try {
    {
      mkdirSync(reportDir, { "recursive": true });
      const prog = { audit, autoPromotedCount, branchName, changedFiles, commitSha, "completedAt": "", "costCents": 0, "costUsd": totalCostUsd, "digestPath": digestRel, "domain": meta.domain, "dryRun": false, "error": errMsg, "id": runId, "leadId": options.leadId, "level": meta.level, "mergeCommand": charter.schedule.mergeCommand, ok, "phase": phaseName, prefix, promotedTaskIds, relatedUrls, repairAttempted, reportMarkdown, reportPath, slug, "title": meta.title, "tokens": totalTokens, "turns": totalTurns, "url": meta.url, "verdictSummary": `Running phase: ${phaseName}`, wipSaved };
      writeFileSync(reportPath, `${JSON.stringify(prog, null, 2)}\n`, "utf8");
    }
  } catch (progErr) {
    undefined;
  }
};
  try {
    {
      persistPhase("prefetch");
      if (existsSync(join(wtDir, "bun.lock")) && !(existsSync(join(wtDir, "node_modules")))) {
        {
          process.stderr.write("[research] installing workspace dependencies in isolated worktree...\n");
          const inst = spawnSync("bun", ["install", "--frozen-lockfile", "--offline"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
          if (inst.status !== 0) {
            spawnSync("bun", ["install", "--frozen-lockfile"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
          }
        }
      }
      for (const pkg of DIST_PACKAGES) {
        {
          const srcDist = join(repoRoot, "packages", pkg, "dist");
          const dstDist = join(wtDir, "packages", pkg, "dist");
          if (existsSync(srcDist) && !(existsSync(dstDist))) {
            try {
              cpSync(srcDist, dstDist, { "recursive": true });
            } catch (cpErr) {
              undefined;
            }
          }
        }
      }
      const prefetched = await prefetchPrimarySources(wtDir, prefix, meta, relatedUrls, options.fetchFn);
      const ontSummary = buildExistingOntologySummary(repoRoot);
      const initialPrompt = buildAutonomousResearchPrompt(meta, prefix, dateCompact, ontSummary, prefetched, (options.notes ?? ""), "", relatedUrls);
      const invokeResearcher = async (prompt: string, isRepair: boolean, modelOverride: string | undefined = undefined) => {
  if (options.executeAgent !== undefined) {
    return await options.executeAgent({ branchName, isRepair, prefix, prompt, slug, "worktreeDir": wtDir });
  }
  const runnerKind = options.runner ?? "agy";
  const modelId = (modelOverride ?? options.model) ?? DEFAULT_RESEARCH_MODEL;
  process.stderr.write(`[research] launching ${runnerKind} (${modelId}) ${isRepair ? "self-repair pass" : "deep research pass"}...\n`);
  const res = await runAgentPromptAsync({ "cwd": wtDir, "extraEnv": { "LION_RESEARCH_BRANCH": branchName, "LION_RESEARCH_RUN": slug, "LION_RESEARCH_URL": meta.url }, "model": modelId, "onProgress": ((pLine: string) => process.stderr.write(`[research] ${pLine}\n`)), "printTimeout": (options.printTimeout ?? "0s"), prompt, "rolloutId": `research-${runId}${isRepair ? "-repair" : ""}`, "runner": runnerKind, "runnerBin": options.runnerBin });
  return { "cacheReadTokens": res.parsed.cacheReadTokens, "costUsd": res.parsed.costUsd, "error": (res.exitCode === 0 ? undefined : `agent-exit-${res.exitCode}:${res.rawStderr.slice(0, 200)}`), "finalText": res.parsed.finalText, "inputTokens": res.parsed.inputTokens, "ok": (res.exitCode === 0), "outputTokens": res.parsed.outputTokens, "tokens": res.parsed.totalTokens, "turns": res.parsed.turns };
};
      persistPhase("agent");
      const pass1 = await invokeResearcher(initialPrompt, false);
      totalTurns += pass1.turns;
      totalTokens += pass1.tokens;
      totalInputTokens += (pass1.inputTokens ?? 0);
      totalOutputTokens += (pass1.outputTokens ?? 0);
      totalCacheReadTokens += (pass1.cacheReadTokens ?? 0);
      totalCostUsd += pass1.costUsd;
      if (!(pass1.ok) && (pass1.error !== undefined)) {
        errMsg = pass1.error;
      }
      process.stderr.write("[research] running independent 12-gate quality audit...\n");
      persistPhase("verify");
      audit = auditAutonomousResearchWorktree(wtDir, slug, prefix);
      process.stderr.write(`[research] pass 1 quality scorecard: ${audit.scorecard.passedCount}/${audit.scorecard.totalCount} gates passed\n`);
      if (!(audit.scorecard.passedAll)) {
        {
          process.stderr.write(`[research] failing gates: ${audit.scorecard.failingGates.join(", ")}\n`);
          for (const dLine of audit.detailLog) {
            process.stderr.write(`[research]   - ${dLine}\n`);
          }
        }
      }
      const dec1 = selectResearchRunDecision(audit.scorecard.passedAll, false);
      if (dec1 === "run_repair") {
        {
          repairAttempted = true;
          persistPhase("repair");
          const diagText = `Failing gates: ${audit.scorecard.failingGates.join(", ")}\nDetails:\n- ${audit.detailLog.join("\n- ")}`;
          const repairPrompt = buildAutonomousResearchPrompt(meta, prefix, dateCompact, ontSummary, prefetched, (options.notes ?? ""), diagText, relatedUrls);
          const pass2 = await invokeResearcher(repairPrompt, true);
          totalTurns += pass2.turns;
          totalTokens += pass2.tokens;
          totalInputTokens += (pass2.inputTokens ?? 0);
          totalOutputTokens += (pass2.outputTokens ?? 0);
          totalCacheReadTokens += (pass2.cacheReadTokens ?? 0);
          totalCostUsd += pass2.costUsd;
          process.stderr.write("[research] re-running 12-gate quality audit after self-repair...\n");
          persistPhase("verify");
          audit = auditAutonomousResearchWorktree(wtDir, slug, prefix);
          process.stderr.write(`[research] pass 2 quality scorecard: ${audit.scorecard.passedCount}/${audit.scorecard.totalCount} gates passed\n`);
          if (!(audit.scorecard.passedAll)) {
            {
              process.stderr.write(`[research] failing gates: ${audit.scorecard.failingGates.join(", ")}\n`);
              for (const dLine2 of audit.detailLog) {
                process.stderr.write(`[research]   - ${dLine2}\n`);
              }
            }
          }
        }
      }
      const shouldDeepReview = (options.deepReview === true) || (options.critic === true) || ((options.critic !== false) && (options.deepReview !== false) && (options.executeAgent === undefined));
      if (shouldDeepReview && audit.scorecard.passedAll) {
        {
          deepReviewApplied = true;
          criticApplied = true;
          persistPhase("review");
          const reviewerModel = (options.reviewerModel ?? options.model) ?? DEFAULT_RESEARCH_MODEL;
          const queueSummary = await summarizeQueueForSelfReview(repoRoot, options.storePath);
          process.stderr.write(`[research] running fail-closed independent self-review (${reviewerModel})...\n`);
          const revPass = await invokeResearcher(buildAdversarialReviewPrompt(meta, prefix, queueSummary), false, reviewerModel);
          totalTurns += revPass.turns;
          totalTokens += revPass.tokens;
          totalInputTokens += (revPass.inputTokens ?? 0);
          totalOutputTokens += (revPass.outputTokens ?? 0);
          totalCacheReadTokens += (revPass.cacheReadTokens ?? 0);
          totalCostUsd += revPass.costUsd;
          audit = auditAutonomousResearchWorktree(wtDir, slug, prefix);
          selfReview = parseResearchSelfReviewFile(wtDir, slug, audit.scorecard.passedAll, reviewerModel);
          const revDec = selectResearchSelfReviewDecision(audit.scorecard.passedAll, selfReview.approved, false);
          if (revDec === "run_revision") {
            {
              repairAttempted = true;
              persistPhase("repair");
              const allBlockers = [...((audit.scorecard.passedAll ? [] : [`Failing 12-gate checks: ${audit.scorecard.failingGates.join(", ")}`])), ...(selfReview.blockingFindings)];
              const postRev = await invokeResearcher(buildAdversarialReviewPrompt(meta, prefix, queueSummary, allBlockers), true, reviewerModel);
              totalTurns += postRev.turns;
              totalTokens += postRev.tokens;
              totalInputTokens += (postRev.inputTokens ?? 0);
              totalOutputTokens += (postRev.outputTokens ?? 0);
              totalCacheReadTokens += (postRev.cacheReadTokens ?? 0);
              totalCostUsd += postRev.costUsd;
              audit = auditAutonomousResearchWorktree(wtDir, slug, prefix);
              selfReview = parseResearchSelfReviewFile(wtDir, slug, audit.scorecard.passedAll, reviewerModel);
            }
          }
          selfReviewApproved = evaluateResearchSelfReviewVerdict(selfReview.verdict, selfReview.blockingFindings.length, audit.scorecard.passedAll, selfReview.depthScore);
        }
      } else if (!(shouldDeepReview)) {
        selfReviewApproved = true;
      }
      const finalDec = selectResearchSelfReviewDecision(audit.scorecard.passedAll, selfReviewApproved, true);
      ok = finalDec === "auto_land_and_queue";
      if (!(ok)) {
        if (!(audit.scorecard.passedAll)) {
          errMsg = `quality-gates-failed (${audit.scorecard.passedCount}/${audit.scorecard.totalCount}): ${audit.scorecard.failingGates.join(", ")}`;
        } else {
          errMsg = `self-review-blocked (${selfReview !== undefined ? selfReview.verdict : "missing"}, depth=${selfReview !== undefined ? selfReview.depthScore : 0}): ${selfReview !== undefined ? selfReview.blockingFindings.join("; ") : "review not approved"}`;
        }
      }
      if (shouldAutoPromoteAfterReview(ok, (charter.autoPromoteToQueue === true), selfReviewApproved, audit.checks.zeroUnexamined, audit.candidatesCount)) {
        try {
          {
            const targetStore = options.storePath ?? resolveSharedProjectDbPath(repoRoot);
            const promoRes = await promoteRoadmapCandidatesToQueue({ "repoRoot": wtDir, "runId": slug, "storePath": targetStore });
            autoPromotedCount = promoRes.enqueuedCount;
            promotedTaskIds = (promoRes.results.filter(((r: typeof promoRes.results[number]) => r.status === "enqueued"))).map(((r: typeof promoRes.results[number]) => r.taskId));
            process.stderr.write(`[research] auto-promoted ${autoPromotedCount} candidate(s) into CALM work queue: ${promotedTaskIds.join(", ")}\n`);
          }
        } catch (promoErr) {
          process.stderr.write(`[research] auto-promote warning: ${promoErr instanceof Error ? promoErr.message : String(promoErr)}\n`);
        }
      }
      const wtExpPath = join(wtDir, "research/runs", slug, "explorer.html");
      if (existsSync(wtExpPath)) {
        try {
          {
            mkdirSync(reportDir, { "recursive": true });
            cpSync(wtExpPath, join(reportDir, `${runId}.explorer.html`));
            explorerAvailable = true;
          }
        } catch (expCopyErr) {
          undefined;
        }
      }
      rmSync(join(wtDir, "research/model.json"), { "force": true });
      rmSync(join(wtDir, "research/.cache"), { "force": true, "recursive": true });
      rmSync(wtExpPath, { "force": true });
      rmSync(join(wtDir, "research/runs", slug, "page-check.json"), { "force": true });
      const repFile = join(wtDir, "research/runs", slug, "report.md");
      if (existsSync(repFile)) {
        reportMarkdown = readFileSync(repFile, "utf8");
      }
      const digestFull = join(wtDir, digestRel);
      mkdirSync(dirname(digestFull), { "recursive": true });
      writeFileSync(digestFull, `# Autonomous Research Run: ${meta.title}\n\n- **Run Slug:** \`${slug}\` | **Branch:** \`${branchName}\`\n- **Source:** ${meta.url}\n- **MAP-Elites Niche:** \`${meta.domain}\` / \`${meta.level}\`\n- **12-Gate Quality Scorecard:** **${audit.scorecard.passedCount} / ${audit.scorecard.totalCount}** (${ok ? (canAutoLandResearchBranch(charter.allowAutoMergeToMain, ok, branchName) ? "PASSED — 12/12 gates verified, queued for automatic landing on main" : "PASSED — 12/12 gates verified, ready to land") : `FAILED: ${audit.scorecard.failingGates.join(", ")}`})\n- **Evidence Depth:** ${audit.externalPublishersCount} external publishers · ${audit.candidatesCount} candidates · ${audit.closedObligationsCount} closed obligations · ${audit.liveCapProbesCount} live capability probes\n- **Landing:** report in \`research/runs/${slug}/report.md\`; ${canAutoLandResearchBranch(charter.allowAutoMergeToMain, ok, branchName) ? `12/12 gates passed — queued for automatic speculative merge onto \`main\` via \`${charter.schedule.mergeCommand}\`.\n` : `run \`${charter.schedule.mergeCommand}\` after verification.\n`}`, "utf8");
      const stRes = gitExec(wtDir, ["status", "--porcelain", "-uall"]);
      if (stRes.ok && ((stRes.stdout.trim()).length > 0)) {
        {
          gitExec(wtDir, ["add", "-A"]);
          const commitMsg = ok ? `docs(research): autonomous deep dive on ${slug} (${audit.scorecard.passedCount}/${audit.scorecard.totalCount} gates)` : `wip(research): partial autonomous run on ${slug}`;
          const cRes = gitExec(wtDir, ["commit", "--no-verify", "-m", commitMsg]);
          if (!(ok) && cRes.ok) {
            wipSaved = true;
          }
          if (ok && !(cRes.ok)) {
            {
              ok = false;
              errMsg = `git-commit-failed:${cRes.stderr.slice(0, 180)}`;
            }
          }
        }
      }
      try {
        commitSha = resolveGitSha(wtDir, "HEAD");
      } catch (shaErr) {
        undefined;
      }
      const diffRes = gitExec(wtDir, ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]);
      if (diffRes.ok) {
        changedFiles = ((diffRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0));
      }
    }
  } catch (runErr) {
    {
      ok = false;
      errMsg = String(runErr);
    }
  }
  gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
  rmSync(wtDir, { "force": true, "recursive": true });
  const costCents = estimateResearchRunCostCents(totalCostUsd, totalInputTokens, totalOutputTokens, totalCacheReadTokens, totalTokens, charter.budget.tier2DeepDiveCostCents);
  const verdictSummary = reportMarkdown.length > 0 ? extractVerdictExcerpt(reportMarkdown) : (errMsg ?? "(no report produced)");
  let mergeQueued: boolean = false;
  if (ok && (options.autoLand !== false) && (commitSha.length > 0) && canAutoLandResearchBranch(charter.allowAutoMergeToMain, ok, branchName)) {
    try {
      {
        const mqId = `mq-res-${runId}`;
        await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": branchName, "epoch": 1, "headSha": commitSha, "id": mqId, "status": "queued" })));
        mergeQueued = true;
        process.stderr.write(`[research] self-review & 12/12 gates passed — auto-enqueued ${branchName} into speculative merge queue (${mqId})\n`);
        if ((options.drainMergeNow !== false) && (options.executeAgent === undefined)) {
          try {
            {
              const mqRes = await runGitSpeculativeMergeCycle({ "autoResolveConflicts": true, "dryRun": false, repoRoot, "storePath": options.storePath, "targetBranch": "main", "useDb": true });
              if (mqRes.cycle.merged.some(((m: { readonly branch: string }) => m.branch === branchName))) {
                {
                  landedOnMain = true;
                  mergeQueued = false;
                  const mergedPromos = Array.from(new Set<string>([...(promotedTaskIds), ...((mqRes.promotedTasks ?? []))]));
                  promotedTaskIds = mergedPromos;
                  autoPromotedCount = mergedPromos.length;
                }
              }
            }
          } catch (drainErr) {
            process.stderr.write(`[research] immediate merge-queue drain deferred: ${String(drainErr)}\n`);
          }
        }
      }
    } catch (mqErr) {
      process.stderr.write(`[research] merge-queue auto-enqueue skipped: ${String(mqErr)}\n`);
    }
  }
  const finalPhase = (ok ? (landedOnMain ? "landed" : (mergeQueued ? "queued_merge" : "landed")) : "failed") as "failed" | "landed" | "queued_merge";
  const finalReport = { audit, autoPromotedCount, branchName, changedFiles, commitSha, "completedAt": (new Date()).toISOString(), costCents, "costUsd": totalCostUsd, criticApplied, deepReviewApplied, "digestPath": digestRel, "domain": meta.domain, "dryRun": false, "error": errMsg, explorerAvailable, "id": runId, landedOnMain, "leadId": options.leadId, "level": meta.level, "mergeCommand": charter.schedule.mergeCommand, mergeQueued, ok, "phase": finalPhase, prefix, promotedTaskIds, relatedUrls, repairAttempted, reportMarkdown, reportPath, selfReview, selfReviewApproved, "selfReviewDepthScore": (selfReview !== undefined ? selfReview.depthScore : undefined), "selfReviewSummary": (selfReview !== undefined ? selfReview.summary : undefined), "selfReviewVerdict": (selfReview !== undefined ? selfReview.verdict : undefined), slug, "title": meta.title, "tokens": totalTokens, "turns": totalTurns, "url": meta.url, verdictSummary, wipSaved };
  try {
    {
      mkdirSync(reportDir, { "recursive": true });
      writeFileSync(reportPath, `${JSON.stringify(finalReport, null, 2)}\n`, "utf8");
    }
  } catch (repWriteErr) {
    undefined;
  }
  try {
    recordResearchLedgerEntry(ledgerPath, { branchName, "channel": "autonomous-execute", costCents, dateCompact, "domain": meta.domain, "id": runId, "level": meta.level, "outcome": (ok ? "promote_to_deep_dive" : "discard_branch"), "promoted": ok, "tokens": totalTokens, "weekKey": isoWeekKeyFromDateCompact(dateCompact) });
  } catch (ledErr) {
    undefined;
  }
  updateInboxLeadStatus(repoRoot, options.leadId, options.url, meta, finalPhase, branchName, `${audit.scorecard.passedCount}/${audit.scorecard.totalCount}`);
  process.stderr.write(`[research] finished ${slug}: ok=${ok} phase=${finalPhase} score=${audit.scorecard.passedCount}/${audit.scorecard.totalCount} branch=${branchName}\n`);
  return finalReport;
};
