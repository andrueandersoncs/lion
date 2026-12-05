// Generated from specs/metrics/research-executor-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified autonomous deep-research quality-gate, slug/prefix normalization, repair-loop termination, and safe run-ID kernel for Lion's closed-loop researcher.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampMaxRepairs always returns an integer inside [0, 3] (proved: true, proof/valid?: true)
 * - [prove] shouldContinueRepair halts whenever passed is true or attempt reaches bound (proved: true, proof/valid?: true)
 * - [prove] isSafeRunId accepts clean slugs and blocks traversal, slashes, spaces, and main/master (proved: true, proof/valid?: true)
 * - [prove] researchGatePassedCore never passes when any critical gate fails or score < 85 (proved: true, proof/valid?: true)
 */

export interface ResearchQualityMetrics {
  readonly caveatCount: number;
  readonly candidateCount: number;
  readonly closedObligations: number;
  readonly distinctPublishers: number;
  readonly explorerOk: boolean;
  readonly invertedConcerns: number;
  readonly liveProbeCount: number;
  readonly openObligations: number;
  readonly policyPassed: boolean;
  readonly probeContradictions: number;
  readonly probeProgramCount: number;
  readonly quotesOk: boolean;
  readonly readmeUpdated: boolean;
  readonly replayOk: boolean;
  readonly reportBytes: number;
  readonly reportProseOk: boolean;
  readonly siteArtifactsOk: boolean;
  readonly sourceCount: number;
  readonly taxonomyUpdated: boolean;
  readonly unansweredClaims: number;
  readonly unexaminedAdoptions: number;
  readonly unjudgedCandidates: number;
  readonly unquoted: number;
}

export interface ResearchQualityGate {
  readonly critical: boolean;
  readonly detail: string;
  readonly id: string;
  readonly label: string;
  readonly passed: boolean;
  readonly weight: number;
}

export interface ResearchQualityScorecard {
  readonly blockers: readonly string[];
  readonly gates: readonly ResearchQualityGate[];
  readonly maxScore: number;
  readonly passed: boolean;
  readonly passedCount: number;
  readonly score: number;
  readonly totalGates: number;
}

/** Clamps bounded autonomous self-repair attempts into [0, 3]. */
export const clampMaxRepairs = (requested: number): number => {
  if (requested < 0) {
    return 0;
  }
  if (requested > 3) {
    return 3;
  }
  return Math.floor(requested);
};

/** Returns true iff the run has not yet passed quality gates and attempt is strictly below clampMaxRepairs(maxRepairs). */
export const shouldContinueRepair = (attempt: number, maxRepairs: number, passed: boolean): boolean =>
  !(passed) && (attempt >= 0) && (attempt < clampMaxRepairs(maxRepairs));

/** Fail-closed validation for research run identifiers used in .cache/research-runs and HTTP routes (non-empty, <= 64 chars, no path traversal or whitespace). */
export const isSafeRunId = (rawId: string): boolean => {
  const s = (rawId).trim();
  return ((s).length > 0) && ((s).length <= 64) && !((s).includes("..")) && !((s).includes("/")) && !((s).includes("\\")) && !((s).includes(" ")) && (s !== "main") && (s !== "master");
};

/** Pure integer gate verdict used for universal formal verification: returns 1 iff allCriticalOk === 1 and score >= 85 (otherwise 0). */
export const researchGatePassedCore = (allCriticalOk: number, score: number): number =>
  (allCriticalOk === 1) && (score >= 85) ? 1 : 0;

/** Derives a clean lowercase hyphenated research slug (<= 36 chars, never main/master/empty) from title, falling back to URL path tail or fallbackId. */
export const deriveCleanResearchSlug = (title: string, url: string, fallbackId: string): string => {
  const cleanOne = (raw: string) => {
  const lower = (raw.trim()).toLowerCase();
  const norm = (lower.replace(new RegExp("[^a-z0-9]+", "g"), "-")).replace(new RegExp("^-+|-+$", "g"), "");
  const trimmed = norm.slice(0, 36);
  return trimmed.replace(new RegExp("-+$", "g"), "");
};
  const fromTitle = cleanOne(title);
  const isUrlLike = (title.trim()).startsWith("http://") || (title.trim()).startsWith("https://");
  if (!(isUrlLike) && (fromTitle.length >= 3) && (fromTitle !== "main") && (fromTitle !== "master")) {
    return fromTitle;
  }
  let urlTail: string = "";
  try {
    {
      const u = new URL(url);
      const parts = (u.pathname.split("/")).filter(((p: string) => p.length > 0));
      const hostHead = (u.hostname.split("."))[0] || "";
      const tailParts = parts.slice(-2);
      urlTail = cleanOne((tailParts.length > 0 ? `${hostHead}-${tailParts.join("-")}` : hostHead));
    }
  } catch (urlErr) {
    urlErr;
  }
  if ((urlTail.length >= 3) && (urlTail !== "main") && (urlTail !== "master")) {
    return urlTail;
  }
  const fromFallback = cleanOne(fallbackId);
  if ((fromFallback.length > 0) && (fromFallback !== "main") && (fromFallback !== "master")) {
    return fromFallback;
  }
  return "research-lead";
};

/** Derives a deterministic 2-to-4-character lowercase research claim/source prefix from a clean slug. */
export const deriveRunPrefix = (slug: string): string => {
  const parts = ((slug.toLowerCase()).split("-")).filter(((p: string) => p.length > 0));
  if (parts.length === 0) {
    return "ar";
  }
  if (parts.length === 1) {
    return ((parts[0] || "ar")).slice(0, 3);
  }
  const initials = ((parts.slice(0, 4)).map(((p: string) => p.slice(0, 1)))).join("");
  if (initials.length < 2) {
    return `${initials}r`;
  }
  return initials;
};

/** Evaluates all 12 deterministic autonomous research quality gates (100-point rubric) and fails closed whenever any critical epistemic, quote, obligation, explorer, or policy gate fails. */
export const evaluateResearchQualityGates = (m: ResearchQualityMetrics): ResearchQualityScorecard => {
  const epistemicIssues = m.unquoted + (m.unexaminedAdoptions + (m.probeContradictions + (m.invertedConcerns + (m.unansweredClaims + m.unjudgedCandidates))));
  const epistemicClean = m.replayOk && (epistemicIssues === 0);
  const obligationsClosed = (m.closedObligations >= 2) && (m.openObligations === 0);
  const reportOk = m.reportProseOk && (m.reportBytes >= 4000);
  const liveProbesOk = m.liveProbeCount >= 3;
  const multiPubOk = (m.sourceCount >= 3) && (m.distinctPublishers >= 2);
  const execProbesOk = m.probeProgramCount >= 1;
  const candsOk = (m.candidateCount >= 3) && (m.caveatCount >= 1);
  const repoOk = m.readmeUpdated && m.taxonomyUpdated && m.siteArtifactsOk;
  const gates = [{ "critical": true, "detail": (m.replayOk ? "Cold replay.mjs --no-cache rebuilt research/model.json cleanly" : "replay.mjs --no-cache failed"), "id": "replay", "label": "Model Replay (Cold)", "passed": m.replayOk, "weight": 10 }, { "critical": true, "detail": (m.quotesOk ? "100% verbatim quotes verified against research/sources/*.txt" : "check-quotes.mjs found missing or paraphrased quotes"), "id": "quotes", "label": "Verbatim Quote Check", "passed": m.quotesOk, "weight": 10 }, { "critical": true, "detail": `unquoted=${m.unquoted} unexamined=${m.unexaminedAdoptions} probe_contradiction=${m.probeContradictions} inverted_concern=${m.invertedConcerns} unanswered=${m.unansweredClaims} unjudged=${m.unjudgedCandidates}`, "id": "epistemic", "label": "Epistemic & Caveat Hygiene", "passed": epistemicClean, "weight": 12 }, { "critical": true, "detail": `${m.closedObligations} closed formal obligation(s), ${m.openObligations} open (need >= 2 closed, 0 open)`, "id": "obligations", "label": "Formal Proof Obligations", "passed": obligationsClosed, "weight": 10 }, { "critical": true, "detail": `check-report.mjs=${m.reportProseOk}, reportBytes=${m.reportBytes} (need >= 4000)`, "id": "report", "label": "Report Prose & Depth", "passed": reportOk, "weight": 10 }, { "critical": true, "detail": (m.explorerOk ? "page.json built explorer.html and page-check.json evaluated cleanly" : "build-explorer.mjs or page-check.json failed"), "id": "explorer", "label": "Interactive Explorer & Page Check", "passed": m.explorerOk, "weight": 8 }, { "critical": true, "detail": (m.policyPassed ? "bun run policy passed with 0 repo invariant violations" : "bun run policy reported violations"), "id": "policy", "label": "Lion Repo Policy Invariants", "passed": m.policyPassed, "weight": 10 }, { "critical": true, "detail": `${m.liveProbeCount} live HEAD offline capability probe(s) in research/probes/capabilities/ (need >= 3)`, "id": "live-probes", "label": "Live HEAD Capability Probes", "passed": liveProbesOk, "weight": 8 }, { "critical": false, "detail": `${m.sourceCount} archived source(s) across ${m.distinctPublishers} independent publisher(s) (target >= 3 sources, >= 2 publishers)`, "id": "corroboration", "label": "Multi-Publisher Corroboration", "passed": multiPubOk, "weight": 8 }, { "critical": false, "detail": `${m.probeProgramCount} executable Lion probe program(s) under research/probes/`, "id": "exec-probes", "label": "Executable Lion Probes", "passed": execProbesOk, "weight": 5 }, { "critical": false, "detail": `${m.candidateCount} weighed candidate(s), ${m.caveatCount} typed caveat(s)`, "id": "candidates", "label": "Candidates & Tradeoff Coverage", "passed": candsOk, "weight": 5 }, { "critical": false, "detail": `README=${m.readmeUpdated}, taxonomy=${m.taxonomyUpdated}, docs/research.html=${m.siteArtifactsOk}`, "id": "repo-integration", "label": "README, Frontier & Site Sync", "passed": repoOk, "weight": 4 }];
  let score: number = 0;
  let passedCount: number = 0;
  let allCriticalOk: number = 1;
  const blockers = [] as string[];
  for (const g of gates) {
    if (g.passed) {
      {
        score += g.weight;
        passedCount += 1;
      }
    } else {
      {
        if (g.critical) {
          allCriticalOk = 0;
        }
        blockers.push(`${g.critical ? "[CRITICAL] " : "[QUALITY] "}${g.label}: ${g.detail}`);
      }
    }
  }
  const passed = researchGatePassedCore(allCriticalOk, score) === 1;
  return { blockers, gates, "maxScore": 100, passed, passedCount, score, "totalGates": gates.length };
};

/** Builds the primary autonomous deep-research prompt enforcing full Lion proof-building methodology, live codebase auditing, multi-publisher corroboration, live HEAD capability probes, and all 12 quality gates. */
export const buildAutonomousResearchPrompt = (params: {
  readonly branchName: string;
  readonly dateCompact: string;
  readonly domain: string;
  readonly existingRunsPreview: string;
  readonly level: string;
  readonly notes: string;
  readonly prefetchedExcerpt: string;
  readonly prefix: string;
  readonly slug: string;
  readonly stepStamp: string;
  readonly title: string;
  readonly url: string;
}): string => {
  const p = params;
  const notesLine = (p.notes.trim()).length > 0 ? `\nFocus / Operator Notes: ${p.notes}` : "";
  const excerptBlock = p.prefetchedExcerpt.length > 0 ? `\n\nPrefetched Target Excerpt (verify & archive full text with page-text.mjs):\n---\n${p.prefetchedExcerpt}\n---` : "";
  return `You are Lion's Autonomous Deep Research Agent running on isolated HITL branch \`${p.branchName}\`.\nYour goal is to produce a gold-standard Lion proof-building research run (matching or surpassing \`research/runs/duckdb/report.md\` and \`research/runs/nonstop-research/report.md\`) evaluating:\n- Target URL: ${p.url}\n- Title: ${p.title}\n- MAP-Elites Niche: domain=\`${p.domain}\`, level=\`${p.level}\`${notesLine}\n- Assigned Run Slug: \`${p.slug}\` | Unique Claim/ID Prefix: \`${p.prefix}-\` | Step Filename Prefix: \`${p.stepStamp}-${p.prefix}-*.json\`\n\nExisting Research Context:\n${p.existingRunsPreview}${excerptBlock}\n\nMANDATORY PROTOCOL (Read \`skills/lion-research/SKILL.md\`, \`guidelines/researching.md\`, and \`research/steps/01-frame.src.json\` first; reference \`research/steps/20261205-083000-dk-frame.json\` and \`research/runs/duckdb/report.md\` as structural exemplars):\n1. GROUND IN LION'S MODEL & CODEBASE FIRST:\n   - Query \`research/model.json\` (run \`(cd research && LION_CLI="bun ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/replay.mjs)\`) to reuse existing candidate/feature/technique/guarantee vocabulary and see prior findings on related areas.\n   - Audit Lion's ACTUAL codebase (\`packages/core\`, \`packages/metrics\`, \`packages/agent\`, \`packages/cli\`, \`skills/\`) for everything the target discusses so you accurately identify where Lion ALREADY matches or surpasses the target vs genuine gaps.\n2. MULTI-SOURCE ARCHIVING & INDEPENDENT CORROBORATION (>= 3 sources, >= 2 independent publishers):\n   - Archive the target URL AND any directly linked sub-pages/reference docs via \`node skills/lion-research/scripts/page-text.mjs "<url>" > research/sources/${p.prefix}-<name>.txt\`.\n   - Also discover and archive at least 2 INDEPENDENT external primary/secondary sources (papers, peer systems, specifications, or authoritative documentation from distinct publishers) that corroborate or contrast key mechanisms, avoiding single-origin reliance.\n   - Record claims in \`research/notes/\` and generate \`research/steps/${p.stepStamp}-${p.prefix}-sources.json\` via \`node skills/lion-research/scripts/record.mjs\` so 100% of quotes are verbatim.\n3. FORMAL PROOFS, LIVE CAPABILITY PROBES & EXECUTABLE LION PROBES:\n   - Write \`research/steps/${p.stepStamp}-${p.prefix}-frame.json\` with:\n     * >= 3 substantive \`obligation\`s (\`${p.prefix}-ob-...\`) and live \`closed_obligation\` rules driven by Lion's real proof engines (\`proof/prove\`, \`proof/bounds\`, \`proof/smt\`, \`proof/valid?\`, \`proof/sensitivity\`, \`graph/cycles\`, \`graph/dominators\`, \`assuming\`) — NEVER hand-type \`closed_obligation\` facts.\n     * >= 3 falsifiable \`assumption\`s (\`expects\` / \`expects_cover\` / \`violated\`) tested honestly (report both confirmed and overturned assumptions).\n     * >= 4 \`weighed_in\` candidates covering: (a) where Lion already matches/beats target, (b) concrete gated adoptions (\`worth adopting\` / \`worth adopting in part\`) with explicit \`concern\`, \`concern_meta\`, \`mitigation\`, and \`{"covers": concern, "by": tech, "is": false}\` claims so \`unexamined_adoption == 0\`, and (c) deferred/rejected anti-patterns that conflict with Lion guarantees, Goal #1 composability, or Goal #2 complexity.\n     * Enforce \`["invariant", ["and", ["weighed_in", "?c", ["quote", "${p.slug}"]], ["unexamined_adoption", "?c"]], {"assert": "none"}]\`.\n   - Write an executable Lion formal/empirical probe program under \`research/probes/${p.slug}/\` and archive its output via \`research/probes/run.mjs\` (use full-second \`YYYYMMDDHHMMSS\` published timestamp for \`Lion probes\`!).\n   - Write >= 4 deterministic offline boolean capability probes in \`research/probes/capabilities/${p.slug}.json\` using pure \`@lionlang/core\` + read-only \`repo/*\` builtins (no \`repo/run\` or network calls) backing EVERY present-tense \`{"lion": feature, "has": bool}\` claim.\n4. DELIVERABLES, SITE SYNC & SELF-VERIFICATION:\n   - Write \`research/runs/${p.slug}/report.md\` (>= 6 KB, crisp executive verdict, Where Lion Already Matches/Beats Target, Formal Proof Obligations table, Ranked Adoptions with package placement & concrete caveats/gates, Deferred/Rejected patterns, Assumptions Tested, Epistemic Integrity/Limits/Fragility).\n   - Write \`research/runs/${p.slug}/page.json\` querying ONLY this run's \`weighed_in\` candidates and \`${p.prefix}-\` prefixed ids.\n   - Update \`research/README.md\` with a table row for \`${p.slug}\` AND add an \`explored_run\` fact to \`research/frontier/taxonomy.json\` for \`("${p.slug}", "${p.domain}", "${p.level}")\`.\n   - Run ALL checks and confirm 100% green before finishing:\n     * \`(cd research && LION_CLI="bun ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/replay.mjs --no-cache)\`\n     * \`(cd research && node ../skills/lion-research/scripts/check-quotes.mjs)\`\n     * \`(cd research && LION_CLI="bun ../packages/cli/dist/bin.mjs" node ../skills/lion-research/scripts/build-explorer.mjs model.json --page runs/${p.slug}/page.json --out /tmp/${p.slug}-explorer.html)\` and verify \`/tmp/page-check.json\` runs cleanly with \`bun packages/cli/dist/bin.mjs /tmp/page-check.json --database research/model.json\`\n     * \`node skills/lion-research/scripts/check-report.mjs --report research/runs/${p.slug}/report.md --facts research/model.json\`\n     * \`bun run --cwd packages/site-runtime artifacts\`\n     * \`bun run policy\`\n   - Do NOT commit (\`git commit\`) and do NOT leave untracked \`research/model.json\`, \`research/explorer.html\`, or \`research/page-check.json\` in \`research/\` (keep generated artifacts out of git; the executor verifies and commits your isolated \`research/auto/*\` branch).`;
};

/** Builds a targeted repair prompt listing the exact machine-verified quality-gate blockers and diagnostic stderr from the prior verification attempt. */
export const buildResearchRepairPrompt = (slug: string, prefix: string, attempt: number, blockers: readonly string[], diagnosticOutput: string): string => {
  return `Autonomous Research Repair Pass #${attempt} for run \`${slug}\` (prefix \`${prefix}-\`).\nThe deterministic 12-gate verification harness rejected the current worktree with the following blockers:\n- ${blockers.join("\n- ")}\n\nExact Verifier Diagnostics:\n---\n${diagnosticOutput.slice(0, 4000)}\n---\n\nFix EVERY blocker at its root (never delete assumptions, never weaken invariants, never leave unquoted numbers or unexamined adoptions, never hand-type closed_obligation facts). Re-run \`replay.mjs --no-cache\`, \`check-quotes.mjs\`, \`build-explorer.mjs model.json --page runs/${slug}/page.json --out /tmp/${slug}-explorer.html\`, \`check-report.mjs --report research/runs/${slug}/report.md --facts research/model.json\`, \`bun run --cwd packages/site-runtime artifacts\`, and \`bun run policy\` until all 12 gates pass cleanly. Do NOT run git commit.`;
};

/** Builds an adversarial senior-maintainer critic-and-refiner prompt auditing a passing research run against Lion's manual gold-standard bar to elevate depth, corroboration, codebase accuracy, formal rigor, and caveats. */
export const buildAdversarialCriticPrompt = (slug: string, prefix: string, url: string, score: number, summaryMetrics: string): string => {
  return `Adversarial Critic & Depth Refinement Pass for autonomous research run \`${slug}\` (prefix \`${prefix}-\`, target: ${url}).\nCurrent deterministic scorecard: ${score}/100 (${summaryMetrics}).\nAct as a demanding senior Lion systems researcher comparing \`research/runs/${slug}/report.md\` and its Lion steps/probes directly against our gold-standard manual run \`research/runs/duckdb/report.md\`.\nAudit and UPGRADE all 5 dimensions directly in the worktree:\n1. SOURCE COMPLETENESS: Did the run miss important subpages, architecture mechanics, protocol details, or linked references on \`${url}\`? Did every \`worth adopting\` candidate gain corroboration from >= 2 independent external publishers (or explicitly disclose single-origin reliance and search for an independent primary source)?\n2. LION CODEBASE PRECISION: Verify every claim about what Lion currently has or lacks against the real files in \`packages/core\`, \`packages/metrics\`, \`packages/agent\`, \`packages/cli\`, \`skills/\`. Catch any false-negative where Lion already ships an equivalent feature (e.g. \`bun run worker\`, CALM WAL queue, \`ops\`, \`invoke_subagent\`, \`policy_blocked_tool\`, ATIF replay, etc.) and back it with a live offline capability probe in \`research/probes/capabilities/${slug}.json\`.\n3. FORMAL PROOF & PROBE RIGOR: Ensure obligations use genuine executable Lion solver proofs (\`proof/prove\`, \`proof/bounds\`, \`proof/smt\`, \`proof/valid?\`, \`proof/sensitivity\`, \`graph/cycles\`/\`dominators\`, \`assuming\`) rather than trivial tautologies, and that \`research/probes/${slug}/\` runs concrete Lion verification/measurements.\n4. CAVEATS, COMPLEXITY & ANTI-PATTERNS: Ensure every recommended adoption states concrete Lion-specific tradeoffs (Goal #1 composability, Goal #2 \`@lionlang/core\` spec budget, determinism, memory/latency, sandboxing, package placement) and required gates, and that anti-patterns conflicting with Lion's invariants are explicitly modeled as deferred/rejected candidates.\n5. REPORT CLARITY & PROSE CHECK: Tighten \`research/runs/${slug}/report.md\` and \`research/runs/${slug}/page.json\` so a human reader gets an immediately actionable, rigorously backed engineering verdict with zero hype or uncalibrated adjectives.\n\nAfter applying refinements, re-run \`replay.mjs --no-cache\`, \`check-quotes.mjs\`, \`build-explorer.mjs model.json --page runs/${slug}/page.json --out /tmp/${slug}-explorer.html\`, \`check-report.mjs --report research/runs/${slug}/report.md --facts research/model.json\`, \`bun run --cwd packages/site-runtime artifacts\`, and \`bun run policy\` to guarantee all 12 gates remain 100% green. Do NOT run git commit.`;
};
