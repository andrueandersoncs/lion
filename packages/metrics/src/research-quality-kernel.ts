// Generated from specs/metrics/research-quality-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified arXiv/URL metadata normalization, MAP-Elites domain/level classification, safe research slug derivation, 12-gate mechanical quality scorecard, and self-repair decision kernel for Lion's autonomous research executor.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] extractArxivIdFromUrl extracts unversioned IDs across abs, pdf, and html arXiv links and rejects non-arXiv URLs (proved: true, proof/valid?: true)
 * - [prove] inferDomainFromText routes autonomous discovery agent papers to ai_agents_neurosymbolic and database papers to databases_ivm (proved: true, proof/valid?: true)
 * - [prove] deriveResearchSlug derives clean kebab slugs from paper titles or arXiv URLs and never returns main or master (proved: true, proof/valid?: true)
 * - [prove] evaluateResearchQualityGates requires all 12 mechanical gates to pass before returning passedAll=true and ok tone (proved: true, proof/valid?: true)
 * - [prove] selectResearchRunDecision never commits a failing run, keeps repairing while score improves, and rotates to retrying without terminal failure (proved: true, proof/valid?: true)
 * - [prove] extractVerdictExcerpt skips **Run:** metadata headers and strips inline markdown from ## Verdict prose (proved: true, proof/valid?: true)
 * - [prove] extractGitHubRepoFromUrl and cleanSourceTitle normalize GitHub repository URLs and derive clean owner-repo slugs without github- prefixes (proved: true, proof/valid?: true)
 * - [prove] estimateResearchRunCostCents uses exact reportedCostUsd when positive, token estimates when agy reports 0, and fallback when tokens are 0 (proved: true, proof/valid?: true)
 * - [prove] isCleanHttpUrl accepts clean http/https URLs and rejects unsafe schemes or whitespace (proved: true, proof/valid?: true)
 * - [prove] shouldAutoPromoteResearchRun fails closed unless passedAll, enabled in charter, zeroUnexamined, and candidatesCount > 0 (proved: true, proof/valid?: true)
 * - [prove] evaluateResearchSelfReviewVerdict, shouldAutoPromoteAfterReview, and selectResearchSelfReviewDecision fail closed on unapproved verdicts and rotate to retrying without terminal failure (proved: true, proof/valid?: true)
 */

export interface ResearchQualityChecks {
  readonly artifactsOk: boolean;
  readonly corroboratedPublishersOk: boolean;
  readonly formalProofPresent: boolean;
  readonly hostProbePresent: boolean;
  readonly liveCapProbesPresent: boolean;
  readonly obligationsClosed: boolean;
  readonly pageBuiltOk: boolean;
  readonly policyOk: boolean;
  readonly quotesOk: boolean;
  readonly replayOk: boolean;
  readonly reportSubstantive: boolean;
  readonly zeroMisquoted: boolean;
  readonly zeroUnexamined: boolean;
  readonly zeroUnquoted: boolean;
}

export interface ResearchQualityScorecard {
  readonly badgeTone: "ok" | "warn" | "error";
  readonly failingGates: readonly string[];
  readonly passedAll: boolean;
  readonly passedCount: number;
  readonly totalCount: number;
}

/** Extracts canonical unversioned arXiv identifier (e.g. '2610.17184') from arxiv.org /abs/, /pdf/, or /html/ URLs, or empty string for non-arXiv URLs. */
export const extractArxivIdFromUrl = (rawUrl: string): string => {
  const trimmed = (rawUrl).trim();
  const lower = (trimmed).toLowerCase();
  if (!((lower).includes("arxiv.org/"))) {
    return "";
  }
  const qIdx = (trimmed).indexOf("?");
  const noQ = qIdx >= 0 ? (trimmed).slice(0, qIdx) : trimmed;
  const hIdx = (noQ).indexOf("#");
  const clean = hIdx >= 0 ? (noQ).slice(0, hIdx) : noQ;
  const cleanLower = (clean).toLowerCase();
  const absIdx = (cleanLower).indexOf("arxiv.org/abs/");
  const pdfIdx = (cleanLower).indexOf("arxiv.org/pdf/");
  const htmlIdx = (cleanLower).indexOf("arxiv.org/html/");
  const tail = absIdx >= 0 ? (clean).slice((absIdx + 14), (clean).length) : (pdfIdx >= 0 ? (clean).slice((pdfIdx + 14), (clean).length) : (htmlIdx >= 0 ? (clean).slice((htmlIdx + 15), (clean).length) : ""));
  const noPdf = ((tail).toLowerCase()).endsWith(".pdf") ? (tail).slice(0, ((tail).length - 4)) : tail;
  const noTrail = (noPdf).endsWith("/") ? (noPdf).slice(0, ((noPdf).length - 1)) : noPdf;
  const vIdx = (noTrail).indexOf("v");
  const base = vIdx > 4 ? (noTrail).slice(0, vIdx) : noTrail;
  if (((base).length >= 7) && (base).includes(".") && !((base).includes(" ")) && !((base).includes(".."))) {
    return base;
  }
  return "";
};

/** Extracts canonical 'owner/repo' from https://github.com/<owner>/<repo> URLs (stripping .git, query, hash, and subpaths), or empty string for non-repo URLs. */
export const extractGitHubRepoFromUrl = (rawUrl: string): string => {
  const trimmed = (rawUrl).trim();
  const lower = (trimmed).toLowerCase();
  if (!((lower).includes("github.com/"))) {
    return "";
  }
  const qIdx = (trimmed).indexOf("?");
  const noQ = qIdx >= 0 ? (trimmed).slice(0, qIdx) : trimmed;
  const hIdx = (noQ).indexOf("#");
  const clean = hIdx >= 0 ? (noQ).slice(0, hIdx) : noQ;
  const ghIdx = ((clean).toLowerCase()).indexOf("github.com/");
  const tail = (clean).slice((ghIdx + 11), (clean).length);
  const slash1 = (tail).indexOf("/");
  if (slash1 <= 0) {
    return "";
  }
  const owner = (tail).slice(0, slash1);
  const rest = (tail).slice((slash1 + 1), (tail).length);
  const slash2 = (rest).indexOf("/");
  const rawRepo = slash2 >= 0 ? (rest).slice(0, slash2) : rest;
  const repo = ((rawRepo).toLowerCase()).endsWith(".git") ? (rawRepo).slice(0, ((rawRepo).length - 4)) : rawRepo;
  const ownerLow = (owner).toLowerCase();
  if (((owner).length === 0) || ((repo).length === 0) || (ownerLow === "topics") || (ownerLow === "explore") || (ownerLow === "trending") || (ownerLow === "orgs") || (ownerLow === "settings") || (ownerLow === "marketplace") || (owner).includes(" ") || (repo).includes(" ")) {
    return "";
  }
  return `${owner}${"/"}${repo}`;
};

/** Strips noisy GitHub HTML <title> wrappers ('GitHub - ...' prefix and '· GitHub' / '- GitHub' suffix) while preserving concise human-readable titles. */
export const cleanSourceTitle = (rawTitle: string, githubRepo: string): string => {
  const t0 = (rawTitle).trim();
  const t1 = ((t0).toLowerCase()).startsWith("github - ") ? ((t0).slice(9, (t0).length)).trim() : t0;
  const t2 = ((t1).toLowerCase()).endsWith(" · github") ? ((t1).slice(0, ((t1).length - 9))).trim() : (((t1).toLowerCase()).endsWith(" - github") ? ((t1).slice(0, ((t1).length - 9))).trim() : t1);
  if (((t2).length === 0) && (((githubRepo).trim()).length > 0)) {
    return (githubRepo).trim();
  }
  return t2;
};

/** Deterministically classifies title/abstract/category text into one of Lion's 9 canonical MAP-Elites research domains. */
export const inferDomainFromText = (text: string, fallback: string): string => {
  const s = (text).toLowerCase();
  if ((s).includes("agent") || (s).includes("autonomous discovery") || (s).includes("llm") || (s).includes("neurosymbolic") || (s).includes("evaluation bottleneck") || (s).includes("cs.ai") || (s).includes("cs.cl") || (s).includes("cs.lg")) {
    return "ai_agents_neurosymbolic";
  }
  if ((s).includes("formal verification") || (s).includes("theorem prov") || (s).includes("smt") || (s).includes("tla+") || (s).includes("model check") || (s).includes("cs.lo")) {
    return "formal_methods";
  }
  if ((s).includes("datalog") || (s).includes("database") || (s).includes("incremental view") || (s).includes("query optim") || (s).includes("sqlite") || (s).includes("cs.db")) {
    return "databases_ivm";
  }
  if ((s).includes("local-first") || (s).includes("crdt") || (s).includes("consensus") || (s).includes("distributed") || (s).includes("cs.dc")) {
    return "distributed_local_first";
  }
  if ((s).includes("user interface") || (s).includes("interaction") || (s).includes("moldable") || (s).includes("end-user") || (s).includes("design system") || (s).includes("accessibility") || (s).includes("wcag") || (s).includes("component canvas") || (s).includes("design.md") || (s).includes("cs.hc")) {
    return "hci_ux_end_user";
  }
  if ((s).includes("capability") || (s).includes("sandbox") || (s).includes("prompt injection") || (s).includes("security") || (s).includes("cs.cr")) {
    return "security_capabilities";
  }
  if ((s).includes("incremental build") || (s).includes("build system") || (s).includes("salsa") || (s).includes("memoiz")) {
    return "incremental_build_systems";
  }
  if ((s).includes("compiler") || (s).includes("programming language") || (s).includes("type system") || (s).includes("e-graph") || (s).includes("cs.pl")) {
    return "pl_compilers";
  }
  if (((fallback).trim()).length > 0) {
    return (fallback).trim();
  }
  return "pl_compilers";
};

/** Deterministically classifies title/abstract text into one of Lion's 6 abstraction levels (field, subfield, paradigm, system, feature, ux_pattern). */
export const inferLevelFromText = (text: string, fallback: string): string => {
  const s = (text).toLowerCase();
  if ((s).includes("ux") || (s).includes("interaction pattern") || (s).includes("inspector") || (s).includes("direct manipulation")) {
    return "ux_pattern";
  }
  if ((s).includes("survey") || (s).includes("taxonomy") || (s).includes("literature review")) {
    return "field";
  }
  if ((s).includes("paradigm") || (s).includes("algebra") || (s).includes("calculus") || (s).includes("semantics")) {
    return "paradigm";
  }
  if (((fallback).trim()).length > 0) {
    return (fallback).trim();
  }
  return "system";
};

/** Normalizes arbitrary text into a safe lowercase kebab-case slug containing only [a-z0-9-], bounded to [1, 36] chars and never main/master. */
export const sanitizeSlugAscii = (raw: string): string => {
  const lower = ((raw).trim()).toLowerCase();
  const chars = (lower).split("");
  const allowed = "abcdefghijklmnopqrstuvwxyz0123456789";
  const mapped = (chars).map(((ch) => (allowed).includes(ch) ? ch : "-"));
  const joined = (mapped).join("");
  const parts = ((joined).split("-")).filter(((p) => (p).length > 0));
  const clean = ((parts).join("-")).slice(0, 36);
  const trimmed = (clean).endsWith("-") ? (clean).slice(0, ((clean).length - 1)) : clean;
  if (((trimmed).length === 0) || (trimmed === "main") || (trimmed === "master")) {
    return "research-lead";
  }
  return trimmed;
};

/** Derives a human-readable, branch-safe kebab-case research run slug from GitHub owner/repo, cleaned paper/article title (preferring the short name before ':'), arXiv ID, or fallback ID. */
export const deriveResearchSlug = (title: string, url: string, fallbackId: string): string => {
  const ghRepo = extractGitHubRepoFromUrl(url);
  const rawT = (title).trim();
  const t = cleanSourceTitle(rawT, ghRepo);
  const tLower = (t).toLowerCase();
  const ghLower = (ghRepo).toLowerCase();
  const titleIsUrl = ((t).length === 0) || (tLower).startsWith("http://") || (tLower).startsWith("https://");
  if (((ghRepo).length > 0) && (titleIsUrl || (tLower).startsWith(ghLower) || ((rawT).toLowerCase()).startsWith("github - "))) {
    return sanitizeSlugAscii(ghRepo);
  }
  if (!(titleIsUrl)) {
    const colonIdx = (t).indexOf(":");
    const head = (colonIdx > 1) && (colonIdx <= 32) ? (t).slice(0, colonIdx) : t;
    return sanitizeSlugAscii(head);
  }
  if ((extractArxivIdFromUrl(url)).length > 0) {
    return sanitizeSlugAscii(`${"arxiv-"}${extractArxivIdFromUrl(url)}`);
  }
  return sanitizeSlugAscii(fallbackId);
};

/** Derives a deterministic 2-4 letter lowercase claim/obligation ID prefix from a kebab-case research slug. */
export const deriveShortPrefixFromSlug = (slug: string): string => {
  const clean = sanitizeSlugAscii(slug);
  const parts = (clean).split("-");
  if ((parts).length >= 2) {
    return (((parts).map(((p) => (p).slice(0, 1)))).join("")).slice(0, 4);
  }
  if ((clean).length >= 3) {
    return (clean).slice(0, 3);
  }
  return "ar";
};

/** Evaluates all 12 mechanical quality gates for an autonomous Lion research run, returning pass count, failing gate names, overall pass boolean, and UI tone. */
export const evaluateResearchQualityGates = (checks: ResearchQualityChecks): ResearchQualityScorecard => {
  const gateList = [{ "name": "quotes-verbatim", "ok": (checks).quotesOk }, { "name": "model-replay", "ok": (checks).replayOk }, { "name": "zero-unquoted-numbers", "ok": (checks).zeroUnquoted }, { "name": "zero-misquoted-claims", "ok": (checks).zeroMisquoted }, { "name": "zero-unexamined-adoptions", "ok": (checks).zeroUnexamined }, { "name": "obligations-closed", "ok": (checks).obligationsClosed }, { "name": "report-substantive", "ok": (checks).reportSubstantive }, { "name": "page-explorer-valid", "ok": (checks).pageBuiltOk }, { "name": "corroborated-multi-publisher", "ok": (checks).corroboratedPublishersOk }, { "name": "host-and-formal-probes", "ok": ((checks).hostProbePresent && (checks).formalProofPresent) }, { "name": "live-capability-probes", "ok": (checks).liveCapProbesPresent }, { "name": "policy-and-artifacts-sync", "ok": ((checks).policyOk && (checks).artifactsOk) }];
  const failing = ((gateList).filter(((g) => !((g).ok)))).map(((g) => (g).name));
  const total = (gateList).length;
  const passed = total - (failing).length;
  const passedAll = (failing).length === 0;
  const tone = passedAll ? "ok" : (passed >= 9 ? "warn" : "error");
  return { "badgeTone": tone, "failingGates": failing, passedAll, "passedCount": passed, "totalCount": total };
};

/** Progress-aware autonomous research state transition: commits staged run iff passedAll, keeps running targeted self-repair whenever gate score improves or nonImprovingPasses < max(1, maxNonImprovingPasses), and checkpoints WIP into retrying (never failed) when a wave stalls. */
export const selectResearchRunDecision = (passedAll: boolean, currentScore: number, bestScore: number, nonImprovingPasses: number, maxNonImprovingPasses: number): "commit_staged" | "run_repair" | "rotate_retrying" => {
  const cap = maxNonImprovingPasses > 0 ? maxNonImprovingPasses : 1;
  if (passedAll) {
    return "commit_staged";
  }
  if (currentScore > bestScore) {
    return "run_repair";
  }
  if (nonImprovingPasses < cap) {
    return "run_repair";
  }
  return "rotate_retrying";
};

/** Removes bold (**) and inline-code (`) markdown delimiters for clean UI alert excerpts. */
export const stripInlineMarkdown = (text: string): string => {
  const noBold = ((text).split("**")).join("");
  const noCode = ((noBold).split("`")).join("");
  return (noCode).trim();
};

/** Extracts the concise plain-text verdict sentence under `## Verdict` (falling back to the first non-metadata body paragraph and never returning `**Run:**` headers). */
export const extractVerdictExcerpt = (reportMd: string): string => {
  const lines = (reportMd).split("\n");
  const scanned = (lines).reduce(((acc, raw) => {
  const picked = (acc).picked;
  const fb = (acc).fallback;
  const inV = (acc).inVerdict;
  const line = (raw).trim();
  const low = (line).toLowerCase();
  const isVHead = (low).startsWith("## verdict") || (low).startsWith("# verdict");
  const isHead = (line).startsWith("#");
  const isMeta = (low).startsWith("**run:**") || (low).startsWith("**primary") || (low).startsWith("**independent") || (low).startsWith("**live");
  const isBody = ((line).length > 40) && !(isHead) && !((line).startsWith("|")) && !((line).startsWith("---")) && !(isMeta);
  if ((picked).length > 0) {
    return acc;
  }
  if (isVHead) {
    return { "fallback": fb, "inVerdict": true, "picked": "" };
  }
  if (inV && isHead) {
    return { "fallback": fb, "inVerdict": false, "picked": "" };
  }
  if (inV && isBody) {
    return { "fallback": fb, "inVerdict": true, "picked": line };
  }
  if (!(inV) && ((fb).length === 0) && isBody) {
    return { "fallback": line, "inVerdict": false, "picked": "" };
  }
  return acc;
}), { "fallback": "", "inVerdict": false, "picked": "" });
  const picked = (scanned).picked;
  const fb = (scanned).fallback;
  const chosen = (picked).length > 0 ? picked : ((fb).length > 0 ? fb : (reportMd).trim());
  const cleaned = stripInlineMarkdown(chosen);
  if ((cleaned).length > 315) {
    const head = (cleaned).slice(0, 315);
    const words = (head).split(" ");
    const safe = (words).length > 1 ? ((words).slice(0, ((words).length - 1))).join(" ") : head;
    return `${(safe).trim()}${"…"}`;
  }
  return cleaned;
};

/** Computes exact integer cents for a research run: uses reportedCostUsd when > 0, else estimates from token counts (input $1.25/M, output $10.00/M, cache-read $0.31/M, or blended $2.50/M totalTokens) clamped to [1, fallbackCents * 4], else fallbackCents. */
export const estimateResearchRunCostCents = (reportedCostUsd: number, inputTokens: number, outputTokens: number, cacheReadTokens: number, totalTokens: number, fallbackCents: number): number => {
  const fb = fallbackCents > 0 ? Math.round(fallbackCents) : 400;
  const maxCents = fb * 4;
  const splitToks = inputTokens + (outputTokens + cacheReadTokens);
  if (reportedCostUsd > 0) {
    const rawRep = Math.round((reportedCostUsd * 100));
    if (rawRep < 1) {
      return 1;
    }
    return rawRep;
  }
  if (splitToks > 0) {
    const weighted = (inputTokens * 125) + ((outputTokens * 1000) + (cacheReadTokens * 31));
    const est = Math.round((weighted / 1_000_000));
    if (est < 1) {
      return 1;
    }
    if (est > maxCents) {
      return maxCents;
    }
    return est;
  }
  if (totalTokens > 0) {
    const est = Math.round(((totalTokens * 250) / 1_000_000));
    if (est < 1) {
      return 1;
    }
    if (est > maxCents) {
      return maxCents;
    }
    return est;
  }
  return fb;
};

/** Returns true iff rawUrl trims to a valid http:// or https:// URL with a dotted host and zero embedded spaces, tabs, or newlines. */
export const isCleanHttpUrl = (rawUrl: string): boolean => {
  const s = (rawUrl).trim();
  return ((s).startsWith("https://") || (s).startsWith("http://")) && ((s).length > 10) && (s).includes(".") && !((s).includes(" ")) && !((s).includes("\n")) && !((s).includes("\t"));
};

/** Fail-closed auto-promotion gate: permits enqueueing verified to_build research candidates into Lion's CALM work queue iff all 12 mechanical quality gates passed, charter autoPromoteToQueue is enabled, zero unexamined adoptions remain, and at least one weighed candidate exists. */
export const shouldAutoPromoteResearchRun = (passedAll: boolean, autoPromoteToQueue: boolean, zeroUnexamined: boolean, candidatesCount: number): boolean =>
  passedAll && autoPromoteToQueue && zeroUnexamined && (candidatesCount > 0);

/** Fail-closed self-review verdict gate: approves an autonomous research run for automatic landing and work-queue promotion iff all 12 mechanical gates passed, review.json verdict is exactly approved, blockingFindingsCount is 0, and depthScore >= 70. */
export const evaluateResearchSelfReviewVerdict = (verdict: string, blockingFindingsCount: number, gatesPassedAll: boolean, depthScore: number): boolean =>
  gatesPassedAll && (verdict === "approved") && (blockingFindingsCount === 0) && (depthScore >= 70);

/** Fail-closed post-self-review auto-promotion gate: permits automatic work/task creation iff 12 mechanical gates passed, charter autoPromoteToQueue is true, self-review verdict is approved, zero unexamined adoptions remain, and candidatesCount > 0. */
export const shouldAutoPromoteAfterReview = (passedAll: boolean, autoPromoteToQueue: boolean, selfReviewApproved: boolean, zeroUnexamined: boolean, candidatesCount: number): boolean =>
  shouldAutoPromoteResearchRun(passedAll, autoPromoteToQueue, zeroUnexamined, candidatesCount) && selfReviewApproved;

/** Progress-aware autonomous self-review state transition: auto-lands and queues tasks iff both 12 gates and self-review verdict pass, keeps revising whenever progress is made or nonImprovingPasses < max(1, maxNonImprovingPasses), and rotates WIP to retrying (never failed) on stall. */
export const selectResearchSelfReviewDecision = (gatesPassedAll: boolean, selfReviewApproved: boolean, madeProgress: boolean, nonImprovingPasses: number, maxNonImprovingPasses: number): "auto_land_and_queue" | "run_revision" | "rotate_retrying" => {
  const cap = maxNonImprovingPasses > 0 ? maxNonImprovingPasses : 1;
  if (gatesPassedAll && selfReviewApproved) {
    return "auto_land_and_queue";
  }
  if (madeProgress) {
    return "run_revision";
  }
  if (nonImprovingPasses < cap) {
    return "run_revision";
  }
  return "rotate_retrying";
};
