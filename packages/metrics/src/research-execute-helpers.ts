// Generated from specs/metrics/research-execute-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Acyclic leaf helpers extracted from research-execute for lead metadata hydration, prompt construction, ontology summary, and inbox status updates.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] selectResearchInboxStorageKind always routes writes to untracked git_common_dir or local_cache and never to git_tracked_seed (proved: true, proof/valid?: true)
 * - [prove] resolveResearchInboxItemSource suppresses tombstoned seeds, prefers runtime overrides over immutable seeds, and preserves seed-only and runtime-added leads (proved: true, proof/valid?: true)
 * - [prove] shouldTombstoneSeedInboxId records tombstones for omitted seeds, clears tombstones on re-add, and composes with resolveResearchInboxItemSource to prevent seed resurrection (proved: true, proof/valid?: true)
 * - [prove] canAdvanceTargetRefCasWithInboxMutation holds whenever runtime inbox writes target git-common-dir without touching tracked seed or dirtying other files, and fails closed if tracked seed is written (proved: true, proof/valid?: true)
 * - [invariant] TLA+ inductive invariant: runtime inbox mutations in git-common-dir never dirty git-tracked research/inbox.json or deadlock merge-queue advanceTargetRefCas (proved: true, proof/valid?: true)
 */

import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { gitExec, resolveGitCommonDir, writeFileAtomic } from "./git-env.ts";
import { comparePendingInboxLeads, computeRetryBackoffMs, DEFAULT_RETRY_BASE_COOLDOWN_MS, DEFAULT_RETRY_MAX_COOLDOWN_MS } from "./infinite-retry-kernel.ts";
import { isInboxLeadPendingResearch } from "./research-autonomy-kernel.ts";
import { cleanSourceTitle, deriveResearchSlug, extractArxivIdFromUrl, extractGitHubRepoFromUrl, inferDomainFromText, inferLevelFromText, isCleanHttpUrl } from "./research-quality-kernel.ts";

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

export interface ResearchExecutionCharter {
  readonly allowAutoMergeToMain: boolean;
  readonly autoPromoteToQueue?: boolean | undefined;
  readonly budget: {
    readonly circuitBreakerCooldownMin?: number | undefined;
    readonly circuitBreakerMinPromotions: number;
    readonly circuitBreakerWindow: number;
    readonly dailyMaxCents?: number | undefined;
    readonly perRunMaxCents?: number | undefined;
    readonly tier2DeepDiveCostCents?: number | undefined;
    readonly weeklyMaxCents?: number | undefined;
  };
  readonly schedule: {
    readonly branchPrefix: string;
    readonly digestDir: string;
    readonly mergeCommand: string;
  };
}

export interface ResearchWorktreePreparation {
  readonly branchName: string;
  readonly mergedBaseCleanly: boolean;
  readonly resumed: boolean;
}

export interface ResearchInboxRuntimeState { readonly description?: string | undefined; readonly items: readonly Record<string, unknown>[]; readonly removedIds: readonly string[]; readonly version: number; }

const ENTRY_RE: RegExp = new RegExp("<entry>([\\s\\S]*?)<\\/entry>", "i");

const TITLE_RE: RegExp = new RegExp("<title[^>]*>([\\s\\S]*?)<\\/title>", "i");

const SUMMARY_RE: RegExp = new RegExp("<summary[^>]*>([\\s\\S]*?)<\\/summary>", "i");

const PUBLISHED_RE: RegExp = new RegExp("<published[^>]*>([\\s\\S]*?)<\\/published>", "i");

const CATEGORY_RE: RegExp = new RegExp("<category[^>]*term=\"([^\"]+)\"", "gi");

const AUTHOR_RE: RegExp = new RegExp("<author>[\\s\\S]*?<name>([\\s\\S]*?)<\\/name>[\\s\\S]*?<\\/author>", "gi");

const WS_RE: RegExp = new RegExp("\\s+", "g");

const URL_SPLIT_RE: RegExp = new RegExp("[\\s,]+");

export const SHARED_RESEARCH_INBOX_FILE: string = "lion-research-inbox.json";

export const LOCAL_RESEARCH_INBOX_CACHE_REL: string = ".cache/lion-research-inbox.json";

const RESEARCH_INBOX_RUNTIME_DESCRIPTION: string = "Untracked runtime research inbox state (additions, status overrides, tombstones). Git-tracked research/inbox.json is read as an immutable seed only.";

export const collapseSpaces = (raw: string): string =>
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

export const buildExistingOntologySummary = (repoRoot: string): string => {
  const runsDir = join(repoRoot, "research/runs");
  const runs = existsSync(runsDir) ? (readdirSync(runsDir)).sort() : [];
  return `Existing research runs (${runs.length}): ${runs.join(", ")}`;
};

/** Builds the full Lion proof-building autonomous research prompt (or targeted self-repair prompt) enforcing verbatim quotes, multi-publisher corroboration, live codebase probes, formal Lion proofs, live capability probes, caveats, and all 12 mechanical quality gates. */
export const buildAutonomousResearchPrompt = (meta: HydratedLeadMetadata, prefix: string, dateCompact: string, ontologySummary: string, prefetchedFiles: readonly string[], userNotes: string = "", repairDiagnostics: string = "", relatedUrls: readonly string[] = [], resumeContext: string = ""): string => {
  const slug = meta.slug;
  const resumeBlock = (resumeContext.trim()).length > 0 ? `\n\nCONTINUOUS WIP RESUME & ROOT-CAUSE ESCALATION:\n${resumeContext.trim()}\nInspect existing WIP files on disk BEFORE rewriting anything so you preserve all already-passing gates, diagnose the exact root cause of failing gates by reading the checker script/output, and iterate until 12/12 gates pass.\n` : "";
  const prefetchedBlock = prefetchedFiles.length > 0 ? prefetchedFiles.join("\n- ") : "(none pre-fetched; fetch primary text via page-text.mjs)";
  const relatedBlock = relatedUrls.length > 0 ? `\n- Companion Related URLs to synthesize together:\n  - ${relatedUrls.join("\n  - ")}` : "";
  const repairBlock = (repairDiagnostics.trim()).length > 0 ? `\n\nCRITICAL SELF-REPAIR PASS — Fix ALL failing mechanical quality gates below without regressing passing gates:\n${repairDiagnostics}\nRe-run replay, check-quotes, build-explorer, bun run policy, and bun run --cwd packages/site-runtime artifacts before finishing.\n` : "";
  const notesBlock = (userNotes.trim()).length > 0 ? `\nUser focus notes: ${userNotes.trim()}` : "";
  const pubDateHint = meta.publishedCompact.length > 0 ? meta.publishedCompact : dateCompact;
  const ghRepo = meta.githubRepo ?? "";
  const isGitHub = ghRepo.length > 0;
  const subjectKind = isGitHub ? "GitHub Repository" : (meta.arxivId.length > 0 ? "arXiv Paper" : "Web Source");
  const repoDeepGuide = isGitHub ? `\n   - GITHUB REPOSITORY COMPLETENESS RULE: Inspect the pre-fetched complete file tree (\`research/sources/${prefix}-repo-tree.txt\`) and README (\`research/sources/${prefix}-repo-readme.txt\`). Fetch and save verbatim raw primary sources under \`research/sources/\` for EVERY top-level skill/module/component in the repository (INCLUDING deferred or rejected ones — NEVER describe or count details of a skill/script/module without saving its verbatim source file!) plus key executable/security/measurement scripts (e.g. redactors, test suites, CLI/measurement harnesses, manifests). Ground your comprehensiveness proof universe directly in the exact repository tree count.` : "";
  return `You are Lion's Autonomous Proof-Building Research Agent executing a complete, publication-grade deep research run inside an isolated git worktree.\nYour output is graded mechanically against 12 strict Lion quality gates and MUST match or exceed the rigor of Lion's best manual research runs (e.g. research/runs/nonstop-research/report.md and research/runs/code-redundancy/report.md).\n${resumeBlock}${repairBlock}\nTarget Research Subject (${subjectKind}):\n- Title: ${meta.title}\n- URL: ${meta.url}\n- Full-Text HTML URL: ${meta.htmlUrl.length > 0 ? meta.htmlUrl : "(same as URL)"}\n- Authors / Maintainer: ${meta.authors.length > 0 ? meta.authors : "(inspect source)"}\n- Published / Updated: ${pubDateHint}\n- MAP-Elites Niche: domain=\`${meta.domain}\`, level=\`${meta.level}\`\n- Run Slug: \`${slug}\` | Run ID Prefix: \`${prefix}-\` | Today UTC: \`${dateCompact}\`${relatedBlock}${notesBlock}\n- Pre-fetched primary source files already saved in this worktree:\n- ${prefetchedBlock}\n- ${ontologySummary}\n\nMandatory Proof-Building Research Procedure (follow guidelines/researching.md & skills/lion-research/SKILL.md strictly):\n1. READ FULL PRIMARY EVIDENCE & CORROBORATE INDEPENDENTLY:\n   - Read the pre-fetched primary source text(s) thoroughly (every mechanism, algorithm, script, benchmark, ablation, security boundary, and limitation).${repoDeepGuide}\n   - Fetch and save AT LEAST 2 additional independent external primary sources (from distinct publishers — e.g. key baselines, open specifications, benchmarks, or foundational papers cited by this work, or official primary docs) using \`node skills/lion-research/scripts/page-text.mjs "<url>" > research/sources/${prefix}-<name>.txt\` so findings achieve >= 3 distinct external publishers and multi-publisher \`corroborated\` status.\n   - Check existing runs in \`research/runs/\` (especially \`moldable-ux\`, \`repl-on-lion-ui\`, \`rex-integration\`, \`self-improvement\`, \`nonstop-research\`, \`unified-project-db\`, \`jaz-harness\`, \`autofit\`, \`code-redundancy\`) to reuse vocabulary and build directly on prior Lion findings.\n2. AUDIT LION LIVE AT HEAD (HOST PROBE) + PROVE BOUNDS & SAFETY IN LION (FORMAL PROBE):\n   - Inspect ALL Lion packages relevant to this subject (check \`packages/ui\`, \`packages/rex\` including \`<lion-rex-canvas>\`, \`packages/repl\`, \`packages/site-runtime\`, \`packages/agent\`, \`packages/cli\`, \`packages/metrics\`, \`packages/core\`, \`improvement/\`, \`policy/\`, \`skills/\`, \`docs-model/\`).\n   - Write an executable host audit probe \`research/probes/${slug}/run.mjs\` (hoist all regexes to top-level constants and run \`bunx ultracite check research/probes/${slug}\` so Pass 1 passes lint cleanly!) that measures concrete, real Lion codebase metrics/gaps relevant to the subject and saves verbatim output via \`emitOrSnapshot\` (from \`research/probes/safe-runner.mjs\`) into \`research/sources/lion-host-${prefix}-${dateCompact}.txt\`. Run it with \`--snapshot\`.\n   - Write an executable Lion formal proof suite \`research/probes/${prefix}-formal-proofs.json\` using real \`proof/bounds\`, \`proof/prove\`, \`proof/smt\`, \`proof/invariant\`, \`proof/bmc\`, and \`proof/valid?\` proving quantitative speedup/cost/fidelity bounds and safety/refinement guarantees relevant to adopting the paper's mechanisms in Lion! Run \`node research/probes/run.mjs lion-probes-${prefix}-${dateCompact} ${prefix}-formal-proofs\` so its verbatim \`proof/valid? = true\` output is saved in \`research/sources/lion-probes-${prefix}-${dateCompact}.txt\`. Also write a kernel-verified Lion proof of comprehensiveness \`research/probes/${prefix}-comprehensiveness-proof.json\` (\`proof/prove\` + \`proof/valid?\` + counterfactual \`assuming\` omission checks over the grounded scope universe, verified with \`bun packages/cli/dist/bin.mjs\`) and register \`["comprehensiveness_proof", "${slug}", <universe_n>, <covered_n>, "research/probes/${prefix}-comprehensiveness-proof.json"]\` in the frame step (enforced by \`bun run policy\`).\n   - IMPORTANT timestamp rule: for any \`Lion probes\` source published today, ALWAYS use 14-digit timestamp integer \`${dateCompact}HHMMSS\` (e.g. \`${dateCompact}153000\`) instead of 8-digit \`${dateCompact}\` to avoid same-day \`probe_contradiction\` ties!\n3. EXTEND LION'S SHARED RESEARCH ONTOLOGY (\`research/steps/\` & \`research/notes/\`):\n   - Read \`research/steps/01-frame.src.json\` and a recent frame step like \`research/steps/20261204-142000-mux-frame.json\` (plus \`research/runs/nonstop-research/page.json\`) so every relation & \`Says\` schema matches 100%.\n   - Create conflict-free timestamped steps:\n     * \`research/steps/${dateCompact}-150000-${prefix}-frame.json\`: weigh >= 5 concrete candidates (\`candidate\`, \`weighed_in\` with \`"${slug}"\`, \`uses\`, \`offers\`, \`builds_on\` where staged, plus at least 1 deferred/rejected option so tradeoffs are sharp!), explicit \`concern\`, \`concern_meta\` (\`inherent_limit\`|\`gateable_tradeoff\`|\`complexity_cost\`|\`composability_break\`), \`mitigation\`, >= 3 formal \`obligation\`s (\`${prefix}-ob-...\`) with data-driven \`closed_obligation\` rules, >= 3 \`assumption\`s (\`${prefix}-a-...\`) with \`violated\` rules (testing real hypotheses where evidence confirms or overturns them!), and the mandatory \`["invariant", ["and", ["weighed_in", "?c", ["quote", "${slug}"]], ["unexamined_adoption", "?c"]], {"assert": "none"}]\`.\n     * \`research/notes/${dateCompact}-150001-${prefix}-sources.json\` -> \`node skills/lion-research/scripts/record.mjs ...\` -> \`research/steps/${dateCompact}-150001-${prefix}-sources.json\` (verbatim quotes from all external sources, including \`covers\` with \`"is": false\` for every \`concern_meta\` caveat — NEVER \`is: true\`!).\n     * \`research/notes/${dateCompact}-150002-${prefix}-lion.json\` -> \`record.mjs\` -> \`research/steps/${dateCompact}-150002-${prefix}-lion.json\` (verbatim quotes from host probe & formal proof probe outputs!).\n   - Every number in \`says\` MUST appear verbatim as digits in its \`quote\` (keep \`unquoted = []\`!). Every claim MUST be read by an \`answer\` rule.\n4. LIVE OFFLINE CAPABILITY PROBES (\`research/probes/capabilities/${slug}.json\`):\n   - Create \`research/probes/capabilities/${slug}.json\` with >= 4 deterministic offline boolean probes (\`{"id": "cap-${prefix}-...", "run": "${slug}", "feature": "<exact feature string matching offers/lion claim>", "program": <pure Lion expr using repo/files, repo/read, repo/json, string/includes, array/length, and/or/cond — NO repo/run, NO network>}\`) covering EVERY present-tense \`{"lion": feature, "has": true/false}\` claim in this run.\n5. REPORT, INTERACTIVE PAGE, README & FRONTIER TAXONOMY:\n   - Write \`research/runs/${slug}/report.md\` (thorough, deeply specific, >= 5,000 bytes) with sections: \`## Verdict\`, deep technical analysis of the paper's mechanisms & empirical benchmarks, \`## Staged Adoption Roadmap, Package Placement & Concrete Lion Caveats\` (explicit table with \`@lionlang/core\` LOC impact, Goal #1 composability, Goal #2 complexity, package placement, and concrete gates for every adopted option), \`## Already Covered, Deferred & Rejected Options\`, \`## Formal Proof Obligations\`, \`## Assumptions Tested\`, \`## Epistemic Integrity, Corroboration & Limits\`, and \`## Sources\`.\n   - Write \`research/runs/${slug}/page.json\` matching the exact schema of \`research/runs/nonstop-research/page.json\`.\n   - Append a row for \`${slug}\` to the runs table in \`research/README.md\`.\n   - Add \`["explored_run", "${slug}", "${meta.domain}", "${meta.level}"]\` to the fact block in \`research/frontier/taxonomy.json\`.\n6. VERIFY ALL 12 MECHANICAL GATES BEFORE FINISHING (DO NOT run git commit; leave verified files in working tree):\n   - \`(cd research && LION_CLI="bun ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/replay.mjs --no-cache)\`\n   - \`(cd research && node ../skills/lion-research/scripts/check-quotes.mjs)\`\n   - \`(cd research && LION_CLI="bun ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/lion.mjs checks.json --database model.json)\` -> confirm 0 unquoted, 0 misquoted, 0 probe_contradiction, 0 inverted_concern_claim, 0 unexamined_adoption, 0 unjudged, 0 unread claims, 0 open_obligation for \`${prefix}-\`.\n   - \`(cd research && LION_CLI="bun ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/build-explorer.mjs model.json --page runs/${slug}/page.json --out runs/${slug}/explorer.html)\` -> confirm clean build, then remove untracked \`research/model.json\`, \`research/runs/${slug}/explorer.html\`, and \`research/runs/${slug}/page-check.json\`.\n   - \`bun run policy\` -> confirm 0 violations!\n   - \`bun run --cwd packages/site-runtime artifacts\` -> confirm \`docs/research.html\` builds cleanly!\n`;
};

/** Builds a Phase-3 adversarial senior-maintainer critic-and-refiner prompt auditing a passing research run against Lion's manual gold-standard bar to expand sources, codebase precision, formal rigor, and caveats. */
export const buildAdversarialCriticPrompt = (slug: string, prefix: string, url: string, passedCount: number, totalCount: number): string => {
  return `Adversarial Critic & Depth Refinement Pass for autonomous research run \`${slug}\` (prefix \`${prefix}-\`, target: ${url}, current scorecard: ${passedCount}/${totalCount}).\nAudit and UPGRADE the worktree directly against our gold-standard manual run \`research/runs/duckdb/report.md\` across five dimensions:\n1. SOURCE COMPLETENESS: Archive missed subpages/specs on \`${url}\` and ensure every recommended adoption has >= 3 independent external publishers.\n2. LION CODEBASE PRECISION: Verify every present-tense Lion capability claim against actual files in \`packages/core\`, \`packages/metrics\`, \`packages/agent\`, \`packages/cli\`, \`skills/\` and back it with deterministic offline capability probes in \`research/probes/capabilities/${slug}.json\`.\n3. FORMAL PROOF RIGOR: Strengthen obligations using real Lion solver proofs (\`proof/prove\`, \`proof/smt\`, \`proof/bounds\`, \`proof/invariant\`, \`proof/bmc\`, \`proof/liveness\`, \`proof/refines\`, \`proof/sensitivity\`, \`graph/cycles\`, \`graph/dominators\`).\n4. CAVEATS & ANTI-PATTERNS: Ensure every adoption states concrete Goal #1/#2 tradeoffs, package placement, and required gates, and model conflicting patterns as deferred/rejected.\n5. STRICT PROSE & LINT CHECK: Re-run \`replay.mjs --no-cache\`, \`check-quotes.mjs\`, \`check-report.mjs --report research/runs/${slug}/report.md --facts research/model.json\`, \`build-explorer.mjs model.json --page runs/${slug}/page.json --out runs/${slug}/explorer.html\`, \`bunx ultracite check research/probes/${slug}\`, \`bun run --cwd packages/site-runtime artifacts\`, and \`bun run policy\`. Remove untracked \`research/model.json\`, \`explorer.html\`, and \`page-check.json\`. Do NOT commit.`;
};

/** Updates mutable research inbox lead status, branchName, runId, qualityScore, retryCount, and diagnostics in shared untracked runtime storage without modifying git-tracked research/inbox.json. */
export const updateInboxLeadStatus = (repoRoot: string, leadId: string, url: string, meta: HydratedLeadMetadata, status: string, branchName: string, qualityScore: string, lastError: string = ''): void => {
  try {
    {
      const items = readMergedResearchInboxRecords(repoRoot);
      if (items.length === 0) {
        return;
      }
      const nowIso = (new Date()).toISOString();
      let matched: boolean = false;
      const nextItems = items.map(((it: Record<string, unknown>) => {
  const same = (String((it["id"] ?? "")) === leadId) || (String((it["url"] ?? "")) === url);
  if (!(same)) {
    return it;
  }
  matched = true;
  const prevRetries = Number((it["retryCount"] ?? 0));
  const safePrev = Number.isFinite(prevRetries) && (prevRetries > 0) ? Math.floor(prevRetries) : 0;
  const nextRetries = status === "retrying" ? (safePrev + 1) : safePrev;
  const cleanErr = (lastError.trim()).slice(0, 240);
  const baseUpdate = { ...(it), branchName, "domain": meta.domain, "lastAttemptAt": nowIso, "level": meta.level, qualityScore, "retryCount": nextRetries, "runId": meta.slug, status, "title": meta.title };
  if ((status === "retrying") && (cleanErr.length > 0)) {
    return { ...(baseUpdate), "lastError": cleanErr };
  }
  if ((status !== "retrying") && (status !== "running")) {
    return { ...(baseUpdate), "lastError": undefined };
  }
  return baseUpdate;
}));
      if (matched) {
        writeRuntimeResearchInboxRecords(repoRoot, nextItems);
      }
    }
  } catch (inboxErr) {
    undefined;
  }
  return;
};

/** Detects and safely removes any stale foreign .cache/research-worktrees/<runId> worktree holding branchName across linked git worktrees (checkpointing dirty WIP first and sparing any run whose owner PID is still alive), preventing git worktree add -B crashes. */
export const releaseOrphanResearchBranchWorktree = (repoRoot: string, branchName: string, targetWtDir: string): boolean => {
  const wantRef = `branch refs/heads/${branchName}`;
  const wtListRes = gitExec(repoRoot, ["worktree", "list", "--porcelain"]);
  if (!(wtListRes.ok)) {
    return false;
  }
  let curWt: string = "";
  let removedAny: boolean = false;
  const commonRes = gitExec(repoRoot, ["rev-parse", "--git-common-dir"]);
  const runsDir = commonRes.ok ? join(commonRes.stdout.trim(), "lion-research-runs") : join(repoRoot, ".cache/research-runs");
  for (const rawLn of wtListRes.stdout.split("\n")) {
    {
      const ln = rawLn.trim();
      if (ln.startsWith("worktree ")) {
        curWt = ln.slice(9);
      } else if ((ln === wantRef) && (curWt.length > 0) && (curWt !== targetWtDir) && curWt.includes("/.cache/research-worktrees/")) {
        {
          const runKey = basename(curWt);
          let ownerAlive: boolean = false;
          try {
            {
              const recPath = join(runsDir, `${runKey}.json`);
              if (existsSync(recPath)) {
                {
                  const recObj = JSON.parse(readFileSync(recPath, "utf8")) as Record<string, unknown>;
                  const recPid = Number((recObj["pid"] ?? 0));
                  const recPhase = String((recObj["phase"] ?? ""));
                  if (Number.isInteger(recPid) && (recPid > 0) && (recPhase !== "retrying") && (recPhase !== "landed") && (recPhase !== "merged")) {
                    try {
                      {
                        process.kill(recPid, 0);
                        ownerAlive = true;
                      }
                    } catch (_kErr) {
                      if (((_kErr as { readonly code?: string }))?.code === "EPERM") {
                        ownerAlive = true;
                      }
                    }
                  }
                }
              }
            }
          } catch (_recErr) {
            undefined;
          }
          if (ownerAlive) {
            continue;
          }
          if (existsSync(curWt)) {
            {
              const stRes = gitExec(curWt, ["status", "--porcelain", "-uall"]);
              if (stRes.ok && ((stRes.stdout.trim()).length > 0)) {
                {
                  gitExec(curWt, ["add", "-A"]);
                  gitExec(curWt, ["commit", "--no-verify", "-m", `wip(research): auto-recovered foreign worktree checkpoint for ${runKey}`]);
                }
              }
            }
          }
          gitExec(repoRoot, ["worktree", "remove", "--force", curWt]);
          try {
            if (existsSync(curWt)) {
              rmSync(curWt, { "force": true, "recursive": true });
            }
          } catch (_rmErr) {
            undefined;
          }
          gitExec(repoRoot, ["worktree", "prune"]);
          removedAny = true;
        }
      }
    }
  }
  return removedAny;
};

/** Prepares an isolated research worktree, resuming an existing WIP branch with commits ahead of baseSha (merging latest baseSha cleanly when possible while keeping WIP intact on conflict) instead of resetting prior work with git worktree add -B. */
export const prepareResearchWorktreeForRun = (repoRoot: string, wtDir: string, baseSha: string, defaultBranchName: string, slug: string, existingBranchName: string = ""): ResearchWorktreePreparation => {
  gitExec(repoRoot, ["worktree", "prune"]);
  const candidates = [] as string[];
  const seen = new Set<string>();
  const pushCand = (b: string) => {
  const tr = b.trim();
  if ((tr.length > 0) && tr.startsWith("research/auto/") && !(seen.has(tr))) {
    {
      seen.add(tr);
      candidates.push(tr);
    }
  }
};
  pushCand(existingBranchName);
  pushCand(defaultBranchName);
  const refsRes = gitExec(repoRoot, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", `refs/heads/research/auto/*-${slug}`]);
  if (refsRes.ok) {
    for (const line of refsRes.stdout.split("\n")) {
      pushCand(line);
    }
  }
  for (const cand of candidates) {
    {
      const verRes = gitExec(repoRoot, ["rev-parse", "--verify", "--quiet", `refs/heads/${cand}`]);
      if (!(verRes.ok)) {
        continue;
      }
      releaseOrphanResearchBranchWorktree(repoRoot, cand, wtDir);
      const aheadRes = gitExec(repoRoot, ["rev-list", "--count", `${baseSha}..refs/heads/${cand}`]);
      const aheadCount = aheadRes.ok ? Number(aheadRes.stdout.trim()) : 0;
      if (!(Number.isFinite(aheadCount)) || (aheadCount <= 0)) {
        continue;
      }
      const resumeRes = gitExec(repoRoot, ["worktree", "add", wtDir, cand]);
      if (resumeRes.ok) {
        {
          const mergeRes = gitExec(wtDir, ["merge", "--no-edit", baseSha]);
          if (!(mergeRes.ok)) {
            gitExec(wtDir, ["merge", "--abort"]);
          }
          return { "branchName": cand, "mergedBaseCleanly": mergeRes.ok, "resumed": true };
        }
      }
    }
  }
  releaseOrphanResearchBranchWorktree(repoRoot, defaultBranchName, wtDir);
  const addRes = gitExec(repoRoot, ["worktree", "add", "-B", defaultBranchName, wtDir, baseSha]);
  if (!(addRes.ok)) {
    throw new Error(`git worktree add failed: ${addRes.stderr}`);
  }
  return { "branchName": defaultBranchName, "mergedBaseCleanly": true, "resumed": false };
};

/** Filters research inbox leads to pending or retrying items and sorts them in starvation-free round-robin order using comparePendingInboxLeads (unattempted leads first, then oldest-attempted retrying leads). */
export const sortEligibleInboxLeads = (items: readonly Record<string, unknown>[]): readonly Record<string, unknown>[] => {
  const eligible = [] as { readonly idx: number; readonly item: Record<string, unknown>; readonly lastAttemptMs: number }[];
  let idx: number = 0;
  for (const it of items) {
    {
      const st = String((it["status"] ?? ""));
      const hasBranch = (String((it["branchName"] ?? ""))).length > 0;
      const hasRun = (String((it["runId"] ?? ""))).length > 0;
      if (isInboxLeadPendingResearch(st, hasBranch, hasRun)) {
        {
          const lastRaw = String((it["lastAttemptAt"] ?? ""));
          const parsedMs = lastRaw.length > 0 ? Date.parse(lastRaw) : 0;
          const normSt = (st.trim()).toLowerCase();
          const attemptMs = Number.isFinite(parsedMs) && (parsedMs > 0) ? parsedMs : (normSt === "retrying" ? 1 : 0);
          eligible.push({ idx, "item": it, "lastAttemptMs": attemptMs });
        }
      }
      idx += 1;
    }
  }
  eligible.sort(((a: { readonly idx: number; readonly lastAttemptMs: number }, b: { readonly idx: number; readonly lastAttemptMs: number }) => comparePendingInboxLeads(a.lastAttemptMs, a.idx, b.lastAttemptMs, b.idx)));
  return eligible.map(((entry: { readonly item: Record<string, unknown> }) => entry.item));
};

/** Selects the next starvation-free round-robin eligible inbox lead ready to run at nowMs, respecting bounded exponential retry backoff on retrying leads when no uncooled lead is ready. */
export const pickNextEligibleInboxLead = (items: readonly Record<string, unknown>[], nowMs: number = Date.now()): Record<string, unknown> | undefined => {
  const sorted = sortEligibleInboxLeads(items);
  for (const it of sorted) {
    {
      const st = ((String((it["status"] ?? ""))).trim()).toLowerCase();
      if (st !== "retrying") {
        return it;
      }
      const lastRaw = String((it["lastAttemptAt"] ?? ""));
      const parsedMs = lastRaw.length > 0 ? Date.parse(lastRaw) : 0;
      const retries = Number((it["retryCount"] ?? 0));
      const cooldownMs = Number.isFinite(parsedMs) && (parsedMs > 0) && Number.isFinite(retries) && (retries > 0) ? computeRetryBackoffMs(retries, DEFAULT_RETRY_BASE_COOLDOWN_MS, DEFAULT_RETRY_MAX_COOLDOWN_MS) : 0;
      if ((cooldownMs <= 0) || ((nowMs - parsedMs) >= cooldownMs)) {
        return it;
      }
    }
  }
  return undefined;
};

/** Selects untracked runtime research inbox storage target: shared <git-common-dir> inside git repos, or local .cache fallback outside git (never git-tracked research/inbox.json). */
export const selectResearchInboxStorageKind = (hasGitCommonDir: boolean): 'git_common_dir' | 'local_cache' =>
  hasGitCommonDir ? "git_common_dir" : "local_cache";

/** Resolves the effective visibility and provenance of a research inbox lead from immutable seed presence, runtime override/addition presence, and tombstone status. */
export const resolveResearchInboxItemSource = (inSeed: boolean, inRuntime: boolean, isTombstoned: boolean): 'absent' | 'runtime_added' | 'runtime_override' | 'seed_only' => {
  if (isTombstoned) {
    return "absent";
  }
  if (inSeed && inRuntime) {
    return "runtime_override";
  }
  if (inRuntime) {
    return "runtime_added";
  }
  if (inSeed) {
    return "seed_only";
  }
  return "absent";
};

/** Determines whether a research inbox lead ID must remain tombstoned in untracked runtime storage so omitted immutable seed entries never resurrect while re-added entries clear their tombstone. */
export const shouldTombstoneSeedInboxId = (inSeed: boolean, inNextItems: boolean, wasTombstoned: boolean): boolean =>
  !(inNextItems) && (inSeed || wasTombstoned);

/** Formal safety predicate verifying that merge-queue advanceTargetRefCas remains unblocked when inbox mutations write exclusively to untracked <git-common-dir> storage without modifying tracked research/inbox.json. */
export const canAdvanceTargetRefCasWithInboxMutation = (writesTrackedSeed: boolean, runtimeInGitCommonDir: boolean, otherDirtyFiles: number): boolean =>
  !(writesTrackedSeed) && runtimeInGitCommonDir && (otherDirtyFiles <= 0);

/** Resolves the shared cross-worktree untracked runtime research inbox file under <git-common-dir>/lion-research-inbox.json (falling back to .cache/lion-research-inbox.json outside git). */
export const resolveSharedResearchInboxPath = (repoRoot: string): string => {
  const commonDir = resolveGitCommonDir(repoRoot);
  const hasCommon = (commonDir !== undefined) && (commonDir.length > 0);
  if (selectResearchInboxStorageKind(hasCommon) === "git_common_dir") {
    return join((commonDir as string), SHARED_RESEARCH_INBOX_FILE);
  }
  return join(repoRoot, LOCAL_RESEARCH_INBOX_CACHE_REL);
};

/** Reads git-tracked research/inbox.json strictly as an immutable read-only seed list, normalizing missing IDs deterministically. */
export const readSeedResearchInboxRecords = (repoRoot: string): readonly Record<string, unknown>[] => {
  const seedPath = join(repoRoot, "research/inbox.json");
  if (!(existsSync(seedPath))) {
    return [];
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(seedPath, "utf8")) as { readonly items?: readonly Record<string, unknown>[] };
      const rawItems = parsed.items ?? [];
      const out = [] as Record<string, unknown>[];
      let idx: number = 0;
      for (const raw of rawItems) {
        {
          idx += 1;
          const rawId = (typeof raw["id"]) === "string" ? ((raw["id"] as string)).trim() : "";
          if (rawId.length > 0) {
            out.push(raw);
          } else {
            out.push({ ...(raw), "id": `inbox-${idx}` });
          }
        }
      }
      return out;
    }
  } catch (_seedErr) {
    return [];
  }
};

/** Reads untracked runtime research inbox state (additions, status/runId/qualityScore/branchName overrides, and seed tombstones) from <git-common-dir>/lion-research-inbox.json. */
export const readRuntimeResearchInboxState = (repoRoot: string): ResearchInboxRuntimeState => {
  const runtimePath = resolveSharedResearchInboxPath(repoRoot);
  if (!(existsSync(runtimePath))) {
    return { "items": [], "removedIds": [], "version": 2 };
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(runtimePath, "utf8")) as { readonly description?: string; readonly items?: readonly Record<string, unknown>[]; readonly removedIds?: readonly unknown[]; readonly version?: number };
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      const removedIds = Array.isArray(parsed.removedIds) ? (parsed.removedIds.map(((x: unknown) => (String(x)).trim()))).filter(((s: string) => s.length > 0)) : [];
      return { "description": parsed.description, items, removedIds, "version": (parsed.version ?? 2) };
    }
  } catch (_rtErr) {
    return { "items": [], "removedIds": [], "version": 2 };
  }
};

/** Purely merges immutable git-tracked seed inbox records with untracked runtime overrides, runtime additions, and seed tombstones. */
export const mergeResearchInboxRecords = (seedItems: readonly Record<string, unknown>[], runtimeItems: readonly Record<string, unknown>[], removedIds: readonly string[]): readonly Record<string, unknown>[] => {
  const removedSet = new Set<string>(removedIds);
  const runtimeById = new Map<string, Record<string, unknown>>();
  for (const rt of runtimeItems) {
    {
      const rtId = (String((rt["id"] ?? ""))).trim();
      if (rtId.length > 0) {
        runtimeById.set(rtId, rt);
      }
    }
  }
  const emittedIds = new Set<string>();
  const out = [] as Record<string, unknown>[];
  for (const seed of seedItems) {
    {
      const seedId = (String((seed["id"] ?? ""))).trim();
      const src = resolveResearchInboxItemSource(true, runtimeById.has(seedId), removedSet.has(seedId));
      if (src === "runtime_override") {
        {
          const ov = runtimeById.get(seedId);
          if (ov !== undefined) {
            out.push(ov);
          }
        }
      }
      if (src === "seed_only") {
        out.push(seed);
      }
      if (seedId.length > 0) {
        emittedIds.add(seedId);
      }
    }
  }
  for (const rt of runtimeItems) {
    {
      const rtId = (String((rt["id"] ?? ""))).trim();
      if (!(emittedIds.has(rtId)) && (resolveResearchInboxItemSource(false, true, removedSet.has(rtId)) === "runtime_added")) {
        {
          out.push(rt);
          if (rtId.length > 0) {
            emittedIds.add(rtId);
          }
        }
      }
    }
  }
  return out;
};

/** Reads effective research inbox entries by merging immutable git-tracked research/inbox.json seed records with shared untracked runtime storage. */
export const readMergedResearchInboxRecords = (repoRoot: string): readonly Record<string, unknown>[] => {
  const seedItems = readSeedResearchInboxRecords(repoRoot);
  const runtimeState = readRuntimeResearchInboxState(repoRoot);
  return mergeResearchInboxRecords(seedItems, runtimeState.items, runtimeState.removedIds);
};

/** Atomically persists mutable research inbox entries and seed tombstones into shared untracked runtime storage under <git-common-dir>/lion-research-inbox.json without touching git-tracked research/inbox.json. */
export const writeRuntimeResearchInboxRecords = (repoRoot: string, items: readonly Record<string, unknown>[]): void => {
  const seedItems = readSeedResearchInboxRecords(repoRoot);
  const prevRt = readRuntimeResearchInboxState(repoRoot);
  const seedIds = new Set<string>();
  for (const seed of seedItems) {
    {
      const sid = (String((seed["id"] ?? ""))).trim();
      if (sid.length > 0) {
        seedIds.add(sid);
      }
    }
  }
  const keptIds = new Set<string>();
  for (const it of items) {
    {
      const kid = (String((it["id"] ?? ""))).trim();
      if (kid.length > 0) {
        keptIds.add(kid);
      }
    }
  }
  const prevRemoved = new Set<string>(prevRt.removedIds);
  const nextRemoved = new Set<string>();
  for (const sid of seedIds) {
    if (shouldTombstoneSeedInboxId(true, keptIds.has(sid), prevRemoved.has(sid))) {
      nextRemoved.add(sid);
    }
  }
  for (const rid of prevRemoved) {
    if (shouldTombstoneSeedInboxId(seedIds.has(rid), keptIds.has(rid), true)) {
      nextRemoved.add(rid);
    }
  }
  const runtimePath = resolveSharedResearchInboxPath(repoRoot);
  const payload = { "description": RESEARCH_INBOX_RUNTIME_DESCRIPTION, items, "removedIds": (Array.from(nextRemoved)).sort(), "version": 2 };
  writeFileAtomic(runtimePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return;
};
