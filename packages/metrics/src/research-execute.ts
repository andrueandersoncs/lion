/**
 * End-to-end autonomous branch-isolated deep research executor with arXiv/URL metadata hydration, SSRF-safe primary source prefetch, headless agy/lion execution, 12-gate mechanical quality auditing, automatic self-repair, and structured run reporting.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { CoordSessionPhaseSample } from "@lionlang/cli/runtime";
import {
  type AgentRunnerKind,
  DEFAULT_WORKER_MODEL,
  runAgentPromptAsync,
} from "./agent-runner.ts";
import { cleanGitEnv, gitEnvForCwd } from "./git-env.ts";
import {
  classifyResearchReviewWaveAction,
  classifyResearchWaveAction,
  DEFAULT_STALL_WAVE_LIMIT,
} from "./infinite-retry-kernel.ts";
import { recordIterationTimingSafe } from "./iteration-speed-telemetry.ts";
import { gitExec, resolveGitSha } from "./merge-queue-cli.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import {
  DEFAULT_RESEARCH_MAX_TURNS,
  DEFAULT_RESEARCH_REPAIR_MAX_TURNS,
  DEFAULT_RESEARCH_REVIEW_MAX_TURNS,
  formatProcessDiagnosticOutput,
  inboxStatusFromTerminalPhase,
} from "./research-autonomy-kernel.ts";
import {
  buildAutonomousResearchPrompt,
  buildExistingOntologySummary,
  findUnrelatedModifiedResearchFiles,
  type HydratedLeadMetadata,
  hydrateResearchLeadMetadata,
  prepareResearchWorktreeForRun,
  type ResearchExecutionCharter,
  updateInboxLeadStatus,
} from "./research-execute-helpers.ts";
import {
  autoLandVerifiedResearchBranch,
  type ResearchLandHook,
  resolveResearchTargetBranch,
} from "./research-land.ts";
import {
  defaultResearchLedgerPath,
  isoWeekKeyFromDateCompact,
  readResearchLedgerSnapshot,
  recordResearchLedgerEntry,
  recordResearchLedgerEntrySqlite,
} from "./research-ledger.ts";
import { promoteRoadmapCandidatesToQueue } from "./research-promote.ts";
import {
  deriveShortPrefixFromSlug,
  estimateResearchRunCostCents,
  evaluateResearchQualityGates,
  evaluateResearchSelfReviewVerdict,
  extractArxivIdFromUrl,
  extractGitHubRepoFromUrl,
  extractVerdictExcerpt,
  isCleanHttpUrl,
  type ResearchQualityChecks,
  type ResearchQualityScorecard,
  selectResearchRunDecision,
  selectResearchSelfReviewDecision,
  shouldAutoPromoteAfterReview,
} from "./research-quality-kernel.ts";
import {
  assertBranchIsolatedSafety,
  canAutoLandResearchBranch,
  computeCharterYieldCooldownMs,
  evaluateRunnerCycleAllowance,
  formatAutoBranchName,
  resolveEffectiveResearchAllowance,
  selectResearchLandingPhase,
} from "./research-runner-kernel.ts";
import {
  buildAdversarialReviewPrompt,
  parseResearchSelfReviewFile,
  type ResearchSelfReviewReport,
  resolveSharedResearchRunsDir,
  summarizeQueueForSelfReview,
} from "./research-self-review.ts";
import { finalizeAndQueueSessionSlowestAspect } from "./session-bottleneck.ts";
import { REPOSITORY } from "./sources.ts";
import { ensureWorktreeDepsInstalled } from "./worktree-lifecycle.ts";

export {
  buildAdversarialCriticPrompt,
  buildAutonomousResearchPrompt,
  findUnrelatedModifiedResearchFiles,
  type HydratedLeadMetadata,
  hydrateResearchLeadMetadata,
  parseRelatedUrlsText,
  pickNextEligibleInboxLead,
  prepareResearchWorktreeForRun,
  type ResearchExecutionCharter,
  sortEligibleInboxLeads,
} from "./research-execute-helpers.ts";
export { buildAdversarialReviewPrompt } from "./research-self-review.ts";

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
  readonly executeAgent?:
    | ((ctx: {
        readonly branchName: string;
        readonly isRepair: boolean;
        readonly prefix: string;
        readonly prompt: string;
        readonly slug: string;
        readonly worktreeDir: string;
      }) => Promise<AutonomousResearchAgentOutcome>)
    | undefined;
  readonly existingBranchName?: string | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly landResearchBranch?: ResearchLandHook | undefined;
  readonly leadId: string;
  readonly ledgerPath?: string | undefined;
  readonly level?: string | undefined;
  readonly maxNonImprovingPasses?: number | undefined;
  readonly mergeValidateCmd?: string | undefined;
  readonly model?: string | undefined;
  readonly noDefaultMergeValidate?: boolean | undefined;
  readonly notes?: string | undefined;
  readonly printTimeout?: string | undefined;
  readonly relatedUrls?: readonly string[] | undefined;
  readonly repoRoot?: string | undefined;
  readonly retryCount?: number | undefined;
  readonly reviewerModel?: string | undefined;
  readonly runner?: AgentRunnerKind | undefined;
  readonly runnerBin?: string | undefined;
  readonly storePath?: string | undefined;
  readonly targetBranch?: string | undefined;
  readonly title?: string | undefined;
  readonly url: string;
}

export interface AutonomousResearchRunReport {
  readonly audit: ResearchAuditMetrics;
  readonly autoPromotedCount?: number | undefined;
  readonly branchDeleted?: boolean | undefined;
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
  readonly ledgerRecorded?: boolean | undefined;
  readonly level: string;
  readonly mergeCommand: string;
  readonly merged?: boolean | undefined;
  readonly mergedSha?: string | undefined;
  readonly mergeQueued?: boolean | undefined;
  readonly ok: boolean;
  readonly phase?:
    | "agent"
    | "landed"
    | "merged"
    | "prefetch"
    | "queued"
    | "queued_merge"
    | "repair"
    | "retrying"
    | "review"
    | "staged"
    | "verify"
    | undefined;
  readonly pid?: number | undefined;
  readonly prefix: string;
  readonly promotedTaskIds?: readonly string[] | undefined;
  readonly relatedUrls?: readonly string[] | undefined;
  readonly repairAttempted: boolean;
  readonly repairPasses?: number | undefined;
  readonly reportMarkdown: string;
  readonly reportPath: string;
  readonly resumedFromBranch?: string | undefined;
  readonly retryCount?: number | undefined;
  readonly selfReview?: ResearchSelfReviewReport | undefined;
  readonly selfReviewApproved?: boolean | undefined;
  readonly selfReviewDepthScore?: number | undefined;
  readonly selfReviewSummary?: string | undefined;
  readonly selfReviewVerdict?: string | undefined;
  readonly slug: string;
  readonly startedAt?: string | undefined;
  readonly title: string;
  readonly tokens: number;
  readonly turns: number;
  readonly updatedAt?: string | undefined;
  readonly url: string;
  readonly verdictSummary: string;
  readonly wipSaved: boolean;
}

const DIST_PACKAGES: readonly string[] = [
  "core",
  "cli",
  "ui",
  "rex",
  "typesafe-ai",
  "agent",
  "examples",
  "history",
  "site-runtime",
];

const prefetchPrimarySources = async (
  worktreeDir: string,
  prefix: string,
  meta: HydratedLeadMetadata,
  relatedUrls: readonly string[] = [],
  fetchFn: typeof fetch | undefined = undefined
): Promise<readonly string[]> => {
  const saved = [] as string[];
  const fn = fetchFn ?? fetch;
  const pageTextScript = join(
    worktreeDir,
    "skills/lion-research/scripts/page-text.mjs"
  );
  const sourcesDir = join(worktreeDir, "research/sources");
  mkdirSync(sourcesDir, { recursive: true });
  const recordSavedText = (sourceId: string, rawText: string) => {
    const txt = rawText.trim();
    if (txt.length > 80) {
      const relPath = `research/sources/${sourceId}.txt`;
      writeFileSync(join(worktreeDir, relPath), `${txt}\n`, "utf8");
      const sha = createHash("sha256").update(txt).digest("hex").slice(0, 12);
      saved.push(`${relPath} (${txt.length} chars, sha256=${sha})`);
      process.stderr.write(
        `[research] prefetched ${relPath} (${txt.length} chars)\n`
      );
    }
    return;
  };
  const fetchAndSave = (targetUrl: string, sourceId: string) => {
    const res = spawnSync(
      "node",
      [pageTextScript, targetUrl, "--max-bytes", "4194304"],
      {
        cwd: worktreeDir,
        encoding: "utf8",
        env: cleanGitEnv(),
        maxBuffer: 16_777_216,
      }
    );
    const txt = (res.stdout ?? "").trim();
    if (res.status === 0 && txt.length > 200) {
      recordSavedText(sourceId, txt);
    }
    return;
  };
  const ghRepo = meta.githubRepo ?? extractGitHubRepoFromUrl(meta.url) ?? "";
  if (meta.arxivId.length > 0) {
    fetchAndSave(meta.url, `${prefix}-paper-abs`);
    if (meta.htmlUrl.length > 0) {
      fetchAndSave(meta.htmlUrl, `${prefix}-paper-full`);
    }
  } else if (ghRepo.length > 0) {
    const branch = meta.defaultBranch ?? "main";
    try {
      const readmeUrl = `https://raw.githubusercontent.com/${ghRepo}/${branch}/README.md`;
      const rmResp = await fn(readmeUrl, {
        headers: { "user-agent": "lion-research-scout/1.0" },
        signal: AbortSignal.timeout(10_000),
      });
      if (rmResp.ok) {
        recordSavedText(`${prefix}-repo-readme`, await rmResp.text());
      }
    } catch (rmErr) {
      undefined;
    }
    try {
      const treeUrl = `https://api.github.com/repos/${ghRepo}/git/trees/${branch}?recursive=1`;
      const trResp = await fn(treeUrl, {
        headers: {
          accept: "application/vnd.github+json",
          "user-agent": "lion-research-scout/1.0",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (trResp.ok) {
        const trJson = (await trResp.json()) as {
          readonly tree?: readonly {
            readonly path?: string;
            readonly size?: number;
            readonly type?: string;
          }[];
          readonly truncated?: boolean;
        };
        const entries = trJson.tree ?? [];
        const blobs = entries.filter(
          (e: { readonly type?: string }) => e.type === "blob"
        );
        const lines = [
          `GitHub Repository Tree: ${ghRepo} (branch: ${branch})`,
          `URL: ${meta.url}`,
          `Title: ${meta.title}`,
          `Total entries: ${entries.length} | Total blob files: ${blobs.length} | Truncated: ${String(trJson.truncated === true)}`,
          "",
        ];
        for (const e of entries.slice(0, 500)) {
          lines.push(`${e.type ?? "blob"} ${e.size ?? 0} ${e.path ?? ""}`);
        }
        recordSavedText(`${prefix}-repo-tree`, lines.join("\n"));
      }
    } catch (trErr) {
      undefined;
    }
    if (saved.length === 0) {
      fetchAndSave(meta.url, `${prefix}-repo-page`);
    }
  } else {
    fetchAndSave(meta.url, `${prefix}-primary-source`);
  }
  let relIdx = 0;
  for (const relUrl of relatedUrls) {
    if (!isCleanHttpUrl(relUrl) || relUrl === meta.url) {
      continue;
    }
    relIdx += 1;
    fetchAndSave(relUrl, `${prefix}-rel-${relIdx}`);
    const relArxiv = extractArxivIdFromUrl(relUrl);
    if (relArxiv.length > 0) {
      fetchAndSave(
        `https://arxiv.org/html/${relArxiv}`,
        `${prefix}-rel-${relIdx}-full`
      );
    }
  }
  return saved;
};

/** Independently audits an autonomous research worktree against all 12 mechanical quality gates (replay, quotes, Datalog hygiene, closed obligations, substantive report + check-report.mjs --facts, explorer build, multi-publisher corroboration, host/formal/live capability probes, policy + ultracite probe lint, and site artifacts). */
export const auditAutonomousResearchWorktree = (
  worktreeDir: string,
  slug: string,
  prefix: string
): ResearchAuditMetrics => {
  const absWorktreeDir = resolve(worktreeDir);
  const detailLog = [] as string[];
  const researchDir = join(absWorktreeDir, "research");
  const cliBin = join(absWorktreeDir, "packages/cli/dist/bin.mjs");
  const lionEnv = {
    ...gitEnvForCwd(absWorktreeDir),
    LION_CLI: `bun ${cliBin}`,
  };
  const replayRes = spawnSync(
    "node",
    [
      join(absWorktreeDir, "skills/lion-research/scripts/replay.mjs"),
      "--no-cache",
    ],
    { cwd: researchDir, encoding: "utf8", env: lionEnv, maxBuffer: 33_554_432 }
  );
  const replayOk = replayRes.status === 0;
  if (!replayOk) {
    detailLog.push(
      `replay.mjs failed: ${formatProcessDiagnosticOutput(replayRes.stderr ?? "", replayRes.stdout ?? "", "error", 400)}`
    );
  }
  const quotesRes = spawnSync(
    "node",
    [join(absWorktreeDir, "skills/lion-research/scripts/check-quotes.mjs")],
    { cwd: researchDir, encoding: "utf8", env: lionEnv, maxBuffer: 16_777_216 }
  );
  const quotesOk = quotesRes.status === 0;
  if (!quotesOk) {
    detailLog.push(
      `check-quotes.mjs failed: ${formatProcessDiagnosticOutput(quotesRes.stderr ?? "", quotesRes.stdout ?? "", "error", 400)}`
    );
  }
  let zeroUnquoted = false;
  let zeroMisquoted = false;
  let zeroUnexamined = false;
  let obligationsClosed = false;
  let corroboratedPublishersOk = false;
  let candidatesCount = 0;
  let closedObligationsCount = 0;
  let externalPublishersCount = 0;
  const modelPath = join(researchDir, "model.json");
  if (replayOk && existsSync(modelPath)) {
    const prefDash = `${prefix}-`;
    const auditProg = JSON.stringify({
      candidates: ["find", "?c", ["weighed_in", "?c", ["quote", slug]]],
      closedObs: [
        "find",
        "?o",
        [
          "and",
          ["closed_obligation", "?o", "?_s", "?_d"],
          ["string/startsWith", "?o", ["quote", prefDash]],
        ],
      ],
      extPubs: [
        "aggregate/unique",
        [
          "find",
          "?p",
          [
            "and",
            ["source", "?s", "?_u", "?_t", "?p", "?_k", "?_d"],
            ["string/startsWith", "?s", ["quote", prefDash]],
            ["!=", "?p", ["quote", "Lion probes"]],
          ],
        ],
      ],
      inverted: ["find", "?c", ["inverted_concern_claim", "?c", "?_f", "?_t"]],
      misquoted: [
        "find",
        "?c",
        ["misquoted", "?c", "?_to", "?_q", "?_r", "?_s"],
      ],
      openObs: [
        "find",
        "?o",
        [
          "and",
          ["open_obligation", "?o"],
          ["string/startsWith", "?o", ["quote", prefDash]],
        ],
      ],
      probeContra: ["find", "?f", ["probe_contradiction", "?f"]],
      unexamined: [
        "find",
        "?c",
        [
          "and",
          ["weighed_in", "?c", ["quote", slug]],
          ["unexamined_adoption", "?c"],
        ],
      ],
      unjudged: [
        "find",
        "?c",
        ["and", ["weighed_in", "?c", ["quote", slug]], ["unjudged", "?c"]],
      ],
      unquoted: [
        "find",
        "?c",
        [
          "and",
          ["unquoted", "?c", "?_f", "?_v"],
          ["string/startsWith", "?c", ["quote", prefDash]],
        ],
      ],
      unreadClaims: [
        "find",
        "?c",
        [
          "and",
          ["claim", "?c", "?_s", "?_q", "?_y"],
          ["string/startsWith", "?c", ["quote", prefDash]],
          ["not", ["answer", "?_a", "?_v", "?c"]],
        ],
      ],
    });
    const qRes = spawnSync(
      "bun",
      [cliBin, "-e", auditProg, "--database", modelPath],
      {
        cwd: absWorktreeDir,
        encoding: "utf8",
        env: lionEnv,
        maxBuffer: 33_554_432,
      }
    );
    if (qRes.status === 0) {
      try {
        const data = JSON.parse(qRes.stdout) as Record<
          string,
          readonly unknown[]
        >;
        const uq = (data["unquoted"] ?? []).length;
        const mq = (data["misquoted"] ?? []).length;
        const unex = (data["unexamined"] ?? []).length;
        const unj = (data["unjudged"] ?? []).length;
        const inv = (data["inverted"] ?? []).length;
        const pc = (data["probeContra"] ?? []).length;
        const uc = (data["unreadClaims"] ?? []).length;
        const oo = (data["openObs"] ?? []).length;
        closedObligationsCount = (data["closedObs"] ?? []).length;
        candidatesCount = (data["candidates"] ?? []).length;
        externalPublishersCount = (data["extPubs"] ?? []).length;
        zeroUnquoted = uq === 0 && uc === 0;
        zeroMisquoted = mq === 0;
        zeroUnexamined =
          unex === 0 &&
          unj === 0 &&
          inv === 0 &&
          pc === 0 &&
          candidatesCount >= 3;
        obligationsClosed = oo === 0 && closedObligationsCount >= 2;
        corroboratedPublishersOk = externalPublishersCount >= 3;
        if (!zeroUnquoted) {
          detailLog.push(`Datalog unquoted=${uq}, unreadClaims=${uc}`);
        }
        if (!zeroMisquoted) {
          detailLog.push(`Datalog misquoted=${mq}`);
        }
        if (!zeroUnexamined) {
          detailLog.push(
            `Datalog unexamined=${unex}, unjudged=${unj}, inverted=${inv}, probeContra=${pc}, candidates=${candidatesCount}`
          );
        }
        if (!obligationsClosed) {
          detailLog.push(
            `Obligations open=${oo}, closed=${closedObligationsCount} (need >= 2 closed, 0 open)`
          );
        }
        if (!corroboratedPublishersOk) {
          detailLog.push(
            `External publishers=${externalPublishersCount} (need >= 3 distinct external publishers with prefix ${prefDash})`
          );
        }
      } catch (qParseErr) {
        detailLog.push(`Audit query JSON parse failed: ${String(qParseErr)}`);
      }
    } else {
      detailLog.push(
        `Audit query failed: ${formatProcessDiagnosticOutput(qRes.stderr ?? "", qRes.stdout ?? "", "error", 300)}`
      );
    }
  }
  const reportFile = join(researchDir, "runs", slug, "report.md");
  let reportBytes = 0;
  let reportSubstantive = false;
  if (existsSync(reportFile)) {
    const repTxt = readFileSync(reportFile, "utf8");
    reportBytes = statSync(reportFile).size;
    const repLower = repTxt.toLowerCase();
    let proseOk = true;
    if (
      replayOk &&
      existsSync(modelPath) &&
      existsSync(
        join(absWorktreeDir, "skills/lion-research/scripts/check-report.mjs")
      )
    ) {
      const crRes = spawnSync(
        "node",
        [
          join(absWorktreeDir, "skills/lion-research/scripts/check-report.mjs"),
          "--report",
          reportFile,
          "--facts",
          modelPath,
        ],
        { cwd: absWorktreeDir, encoding: "utf8", env: lionEnv }
      );
      proseOk = crRes.status === 0;
      if (!proseOk) {
        detailLog.push(
          `check-report.mjs --facts failed: ${formatProcessDiagnosticOutput(crRes.stderr ?? "", crRes.stdout ?? "", "error", 350)}`
        );
      }
    }
    reportSubstantive =
      proseOk &&
      reportBytes >= 3500 &&
      repLower.includes("verdict") &&
      repLower.includes("caveat") &&
      repLower.includes("obligation") &&
      repLower.includes("assumption") &&
      repLower.includes("sources");
    if (!reportSubstantive) {
      detailLog.push(
        `report.md too thin, failed check-report.mjs --facts, or missing required sections (${reportBytes} bytes)`
      );
    }
  } else {
    detailLog.push(`Missing research/runs/${slug}/report.md`);
  }
  const pageFile = join(researchDir, "runs", slug, "page.json");
  const expOut = join(researchDir, "runs", slug, "explorer.html");
  let pageBuiltOk = false;
  if (replayOk && existsSync(pageFile) && existsSync(modelPath)) {
    const expRes = spawnSync(
      "node",
      [
        join(absWorktreeDir, "skills/lion-research/scripts/build-explorer.mjs"),
        "model.json",
        "--page",
        `runs/${slug}/page.json`,
        "--out",
        `runs/${slug}/explorer.html`,
      ],
      {
        cwd: researchDir,
        encoding: "utf8",
        env: lionEnv,
        maxBuffer: 33_554_432,
      }
    );
    pageBuiltOk = expRes.status === 0 && existsSync(expOut);
    if (!pageBuiltOk) {
      detailLog.push(
        `build-explorer.mjs failed: ${formatProcessDiagnosticOutput(expRes.stderr ?? "", expRes.stdout ?? "", "error", 350)}`
      );
    }
  } else {
    detailLog.push(
      `Missing page.json or model.json for explorer build: ${pageFile}`
    );
  }
  const hostProbeDir = join(researchDir, "probes", slug);
  const hostProbePresent =
    existsSync(hostProbeDir) && readdirSync(hostProbeDir).length > 0;
  if (!hostProbePresent) {
    detailLog.push(
      `Missing host audit probe directory research/probes/${slug}/`
    );
  }
  const probesDir = join(researchDir, "probes");
  const probeFiles = existsSync(probesDir) ? readdirSync(probesDir) : [];
  const formalProbeName = probeFiles.find(
    (f: string) => f.startsWith(`${prefix}-`) && f.endsWith(".json")
  );
  const formalProofPresent =
    formalProbeName !== undefined &&
    readFileSync(join(probesDir, formalProbeName), "utf8").includes("proof/");
  if (!formalProofPresent) {
    detailLog.push(
      `Missing formal Lion proof probe research/probes/${prefix}-*.json using proof/*`
    );
  }
  const capPath = join(researchDir, "probes/capabilities", `${slug}.json`);
  let liveCapProbesCount = 0;
  if (existsSync(capPath)) {
    try {
      const parsedCaps = JSON.parse(readFileSync(capPath, "utf8"));
      if (Array.isArray(parsedCaps)) {
        liveCapProbesCount = parsedCaps.length;
      }
    } catch (capErr) {
      undefined;
    }
  }
  const liveCapProbesPresent = liveCapProbesCount >= 3;
  if (!liveCapProbesPresent) {
    detailLog.push(
      `Need >= 3 live capability probes in research/probes/capabilities/${slug}.json (found ${liveCapProbesCount})`
    );
  }
  const polRes = spawnSync("bun", ["run", "policy"], {
    cwd: absWorktreeDir,
    encoding: "utf8",
    env: cleanGitEnv(),
    maxBuffer: 33_554_432,
  });
  let probeLintOk = true;
  if (hostProbePresent) {
    const lintRes = spawnSync(
      "bunx",
      ["ultracite", "check", `research/probes/${slug}`],
      {
        cwd: absWorktreeDir,
        encoding: "utf8",
        env: cleanGitEnv(),
        maxBuffer: 16_777_216,
      }
    );
    probeLintOk = lintRes.status === 0;
    if (!probeLintOk) {
      detailLog.push(
        `ultracite check on research/probes/${slug} failed (hoist top-level regexes and format cleanly): ${formatProcessDiagnosticOutput(lintRes.stderr ?? "", lintRes.stdout ?? "", "lint error", 350)}`
      );
    }
  }
  const unrelatedDiffRes = gitExec(worktreeDir, [
    "diff",
    "--name-only",
    "HEAD",
  ]);
  const unrelatedFiles = findUnrelatedModifiedResearchFiles(
    unrelatedDiffRes.ok ? unrelatedDiffRes.stdout.split("\n") : [],
    slug,
    prefix
  );
  const isolationOk = unrelatedFiles.length === 0;
  if (!isolationOk) {
    detailLog.push(
      `Unrelated prior-run research files modified (restore via \`git checkout HEAD -- <file>\`): ${unrelatedFiles.join(", ")}`
    );
  }
  const policyOk = polRes.status === 0 && probeLintOk && isolationOk;
  if (polRes.status !== 0) {
    detailLog.push(
      `bun run policy failed: ${formatProcessDiagnosticOutput(polRes.stderr ?? "", polRes.stdout ?? "", "error", 400)}`
    );
  }
  const artRes = spawnSync(
    "bun",
    ["run", "--cwd", "packages/site-runtime", "artifacts"],
    {
      cwd: absWorktreeDir,
      encoding: "utf8",
      env: cleanGitEnv(),
      maxBuffer: 33_554_432,
    }
  );
  const artifactsOk = artRes.status === 0;
  if (!artifactsOk) {
    detailLog.push(
      `site-runtime artifacts failed: ${formatProcessDiagnosticOutput(artRes.stderr ?? "", artRes.stdout ?? "", "error", 350)}`
    );
  }
  const checks = {
    artifactsOk,
    corroboratedPublishersOk,
    formalProofPresent,
    hostProbePresent,
    liveCapProbesPresent,
    obligationsClosed,
    pageBuiltOk,
    policyOk,
    quotesOk,
    replayOk,
    reportSubstantive,
    zeroMisquoted,
    zeroUnexamined,
    zeroUnquoted,
  };
  const scorecard = evaluateResearchQualityGates(checks);
  return {
    candidatesCount,
    checks,
    closedObligationsCount,
    detailLog,
    externalPublishersCount,
    liveCapProbesCount,
    reportBytes,
    scorecard,
  };
};

/** Executes a complete branch-isolated autonomous deep research run for a target lead/URL: hydrates metadata, enforces charter safety & budget gates, prefetches primary sources, runs headless agent + 12-gate audit + optional self-repair, commits on research/auto/<date>-<slug>, records ledger & structured run report, and updates inbox status. */
export const executeAutonomousResearchLead = async (
  options: AutonomousResearchRunOptions
): Promise<AutonomousResearchRunReport> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const charter = options.charter;
  const dateCompact = options.dateCompact;
  const ledgerPath = options.ledgerPath ?? defaultResearchLedgerPath(repoRoot);
  const ledgerSnap = readResearchLedgerSnapshot(
    ledgerPath,
    dateCompact,
    charter.budget.circuitBreakerWindow
  );
  const rawAllowance = evaluateRunnerCycleAllowance(
    charter.budget.tier2DeepDiveCostCents ?? 0,
    charter.budget.perRunMaxCents ?? 0,
    ledgerSnap.spentTodayCents,
    charter.budget.dailyMaxCents ?? 0,
    ledgerSnap.spentWeekCents,
    charter.budget.weeklyMaxCents ?? 0,
    ledgerSnap.recentPromotions,
    charter.budget.circuitBreakerWindow,
    charter.budget.circuitBreakerMinPromotions
  );
  const yieldCooldownMs = computeCharterYieldCooldownMs(
    charter.budget.circuitBreakerCooldownMin ?? -1
  );
  const allowance = resolveEffectiveResearchAllowance(
    rawAllowance,
    ledgerSnap.lastEntryAtMs,
    Date.now(),
    yieldCooldownMs
  );
  if (allowance !== "allow") {
    throw new Error(
      `Research cycle blocked by charter budget/circuit-breaker gate: ${allowance}`
    );
  }
  process.stderr.write(`[research] hydrating metadata for ${options.url}...\n`);
  const meta = await hydrateResearchLeadMetadata(
    options.url,
    options.title ?? "",
    options.domain ?? "",
    options.level ?? "",
    options.fetchFn
  );
  const slug = meta.slug;
  const prefix = deriveShortPrefixFromSlug(slug);
  const branchName = formatAutoBranchName(dateCompact, slug);
  if (!assertBranchIsolatedSafety(branchName, charter.allowAutoMergeToMain)) {
    throw new Error(`Refused unsafe research branch: ${branchName}`);
  }
  const runId = `${dateCompact}-${slug}`;
  const digestRel = join(charter.schedule.digestDir, `${runId}.md`);
  const reportDir = resolveSharedResearchRunsDir(repoRoot, options.storePath);
  const reportPath = join(reportDir, `${runId}.json`);
  const emptyChecks = {
    artifactsOk: false,
    corroboratedPublishersOk: false,
    formalProofPresent: false,
    hostProbePresent: false,
    liveCapProbesPresent: false,
    obligationsClosed: false,
    pageBuiltOk: false,
    policyOk: false,
    quotesOk: false,
    replayOk: false,
    reportSubstantive: false,
    zeroMisquoted: false,
    zeroUnexamined: false,
    zeroUnquoted: false,
  };
  if (options.dryRun === true) {
    return {
      audit: {
        candidatesCount: 0,
        checks: emptyChecks,
        closedObligationsCount: 0,
        detailLog: ["dry-run"],
        externalPublishersCount: 0,
        liveCapProbesCount: 0,
        reportBytes: 0,
        scorecard: evaluateResearchQualityGates(emptyChecks),
      },
      branchName,
      changedFiles: [],
      commitSha: "",
      completedAt: new Date().toISOString(),
      costCents: 0,
      costUsd: 0,
      digestPath: join(repoRoot, digestRel),
      domain: meta.domain,
      dryRun: true,
      error: undefined,
      id: runId,
      leadId: options.leadId,
      level: meta.level,
      mergeCommand: charter.schedule.mergeCommand,
      ok: true,
      prefix,
      repairAttempted: false,
      reportMarkdown: "",
      reportPath,
      slug,
      title: meta.title,
      tokens: 0,
      turns: 0,
      url: meta.url,
      verdictSummary: `Dry-run planned for ${meta.title} on ${branchName}`,
      wipSaved: false,
    };
  }
  const wtDir = join(repoRoot, ".cache/research-worktrees", runId);
  if (existsSync(wtDir)) {
    gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
    rmSync(wtDir, { force: true, recursive: true });
  }
  mkdirSync(dirname(wtDir), { recursive: true });
  const targetBranch = resolveResearchTargetBranch(
    repoRoot,
    options.targetBranch
  );
  const baseSha = resolveGitSha(repoRoot, targetBranch);
  let wtPrep: {
    readonly branchName: string;
    readonly mergedBaseCleanly: boolean;
    readonly resumed: boolean;
  } = undefined as unknown as {
    readonly branchName: string;
    readonly mergedBaseCleanly: boolean;
    readonly resumed: boolean;
  };
  try {
    wtPrep = prepareResearchWorktreeForRun(
      repoRoot,
      wtDir,
      baseSha,
      branchName,
      slug,
      options.existingBranchName ?? ""
    );
  } catch (wtPrepErr) {
    const wtPrepMsg =
      wtPrepErr instanceof Error ? wtPrepErr.message : String(wtPrepErr);
    updateInboxLeadStatus(
      repoRoot,
      options.leadId,
      options.url,
      meta,
      "retrying",
      branchName,
      "0/12",
      wtPrepMsg
    );
    throw wtPrepErr;
  }
  const activeBranchName = wtPrep.branchName;
  const resumedFromBranch = wtPrep.resumed ? wtPrep.branchName : undefined;
  process.stderr.write(
    `[research] ${wtPrep.resumed ? "resumed WIP worktree on " : "created isolated worktree on "}${activeBranchName} (${meta.domain} / ${meta.level})\n`
  );
  const stallLimit =
    options.maxNonImprovingPasses !== undefined &&
    options.maxNonImprovingPasses > 0
      ? options.maxNonImprovingPasses
      : DEFAULT_STALL_WAVE_LIMIT;
  let repairPasses = 0;
  const priorRetryCount = options.retryCount ?? 0;
  const relatedUrls = options.relatedUrls ?? [];
  let totalTurns = 0;
  let totalTokens = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalCostUsd = 0;
  let repairAttempted = false;
  let criticApplied = false;
  let deepReviewApplied = false;
  let explorerAvailable = false;
  let errMsg: string | undefined;
  let audit: ResearchAuditMetrics = {
    candidatesCount: 0,
    checks: emptyChecks,
    closedObligationsCount: 0,
    detailLog: [],
    externalPublishersCount: 0,
    liveCapProbesCount: 0,
    reportBytes: 0,
    scorecard: evaluateResearchQualityGates(emptyChecks),
  };
  let ok = false;
  let wipSaved = false;
  let commitSha = "";
  let changedFiles: readonly string[] = [] as readonly string[];
  let reportMarkdown = "";
  let autoPromotedCount = 0;
  let promotedTaskIds: readonly string[] = [] as readonly string[];
  let selfReview: ResearchSelfReviewReport | undefined;
  let selfReviewApproved = false;
  const startedAt = new Date().toISOString();
  let ledgerRecorded = false;
  const researchStartMs = Date.now();
  const researchPhaseTotals = new Map<string, number>();
  let activeResearchPhase = "";
  let activeResearchPhaseStartMs: number = researchStartMs;
  const flushResearchPhaseTiming = (nextPhase: string) => {
    const nowPhaseMs = Date.now();
    if (activeResearchPhase.length > 0) {
      const deltaPhaseMs = Math.max(0, nowPhaseMs - activeResearchPhaseStartMs);
      researchPhaseTotals.set(
        activeResearchPhase,
        (researchPhaseTotals.get(activeResearchPhase) ?? 0) + deltaPhaseMs
      );
      recordIterationTimingSafe(
        {
          branch: activeBranchName,
          detail: slug,
          durationMs: deltaPhaseMs,
          loopKind: "research_session",
          ok: true,
          phase: activeResearchPhase,
          source: runId,
        },
        { branch: activeBranchName, storePath: options.storePath }
      );
    }
    activeResearchPhase = nextPhase;
    activeResearchPhaseStartMs = nowPhaseMs;
  };
  const persistPhase = (
    phaseName:
      | "agent"
      | "landed"
      | "merged"
      | "prefetch"
      | "queued"
      | "queued_merge"
      | "repair"
      | "retrying"
      | "review"
      | "staged"
      | "verify"
  ) => {
    flushResearchPhaseTiming(phaseName);
    try {
      mkdirSync(reportDir, { recursive: true });
      const prog = {
        audit,
        autoPromotedCount,
        branchName: activeBranchName,
        changedFiles,
        commitSha,
        completedAt: "",
        costCents: totalCostUsd > 0 ? Math.round(totalCostUsd * 100) : 0,
        costUsd: totalCostUsd,
        digestPath: digestRel,
        domain: meta.domain,
        dryRun: false,
        error: errMsg,
        id: runId,
        leadId: options.leadId,
        ledgerRecorded,
        level: meta.level,
        mergeCommand: charter.schedule.mergeCommand,
        ok,
        phase: phaseName,
        pid: process.pid,
        prefix,
        promotedTaskIds,
        relatedUrls,
        repairAttempted,
        repairPasses,
        reportMarkdown,
        reportPath,
        resumedFromBranch,
        retryCount: priorRetryCount,
        slug,
        startedAt,
        title: meta.title,
        tokens: totalTokens,
        turns: totalTurns,
        updatedAt: new Date().toISOString(),
        url: meta.url,
        verdictSummary: `Running phase: ${phaseName}`,
        wipSaved,
      };
      writeFileSync(reportPath, `${JSON.stringify(prog, null, 2)}\n`, "utf8");
    } catch (progErr) {
      undefined;
    }
  };
  const onTermSignal = () => {
    try {
      errMsg = "interrupted-by-signal";
      if (existsSync(wtDir)) {
        const sigSt = gitExec(wtDir, ["status", "--porcelain", "-uall"]);
        if (sigSt.ok && sigSt.stdout.trim().length > 0) {
          gitExec(wtDir, ["add", "-A"]);
          const sigCom = gitExec(wtDir, [
            "commit",
            "-m",
            `wip(research): signal-checkpoint for ${slug}`,
          ]);
          if (sigCom.ok) {
            wipSaved = true;
          }
        }
        gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
        rmSync(wtDir, { force: true, recursive: true });
      }
      const sigCents = estimateResearchRunCostCents(
        totalCostUsd,
        totalInputTokens,
        totalOutputTokens,
        totalCacheReadTokens,
        totalTokens,
        charter.budget.tier2DeepDiveCostCents ?? 0
      );
      if (!ledgerRecorded) {
        recordResearchLedgerEntry(
          ledgerPath,
          {
            branchName: activeBranchName,
            channel: "autonomous-execute",
            costCents: sigCents,
            dateCompact,
            domain: meta.domain,
            id: runId,
            level: meta.level,
            outcome: "wip_checkpoint",
            promoted: false,
            tokens: totalTokens,
            weekKey: isoWeekKeyFromDateCompact(dateCompact),
          },
          500
        );
        ledgerRecorded = true;
      }
      persistPhase("retrying");
      updateInboxLeadStatus(
        repoRoot,
        options.leadId,
        options.url,
        meta,
        "retrying",
        activeBranchName,
        `${audit.scorecard.passedCount}/${audit.scorecard.totalCount}`,
        "interrupted-by-signal"
      );
    } catch (_sigErr) {
      undefined;
    }
  };
  process.once("SIGTERM", onTermSignal);
  process.once("SIGINT", onTermSignal);
  updateInboxLeadStatus(
    repoRoot,
    options.leadId,
    options.url,
    meta,
    "running",
    activeBranchName,
    "0/12"
  );
  try {
    persistPhase("prefetch");
    if (
      existsSync(join(wtDir, "bun.lock")) &&
      !existsSync(join(wtDir, "node_modules"))
    ) {
      process.stderr.write(
        "[research] installing workspace dependencies in isolated worktree...\n"
      );
      ensureWorktreeDepsInstalled(wtDir, { skipIfNodeModulesExists: true });
    }
    for (const pkg of DIST_PACKAGES) {
      const srcDist = join(repoRoot, "packages", pkg, "dist");
      const dstDist = join(wtDir, "packages", pkg, "dist");
      if (existsSync(srcDist) && !existsSync(dstDist)) {
        try {
          cpSync(srcDist, dstDist, { recursive: true });
        } catch (cpErr) {
          undefined;
        }
      }
    }
    const prefetched = await prefetchPrimarySources(
      wtDir,
      prefix,
      meta,
      relatedUrls,
      options.fetchFn
    );
    const ontSummary = buildExistingOntologySummary(repoRoot);
    const resumeBanner = wtPrep.resumed
      ? `Resuming existing WIP research branch \`${activeBranchName}\` (wave #${priorRetryCount + 1}).`
      : "";
    const initialPrompt = buildAutonomousResearchPrompt(
      meta,
      prefix,
      dateCompact,
      ontSummary,
      prefetched,
      options.notes ?? "",
      "",
      relatedUrls,
      resumeBanner
    );
    const addOutcomeStats = (res: AutonomousResearchAgentOutcome) => {
      totalTurns += res.turns;
      totalTokens += res.tokens;
      totalInputTokens += res.inputTokens ?? 0;
      totalOutputTokens += res.outputTokens ?? 0;
      totalCacheReadTokens += res.cacheReadTokens ?? 0;
      totalCostUsd += res.costUsd;
    };
    const logAudit = (label: string) => {
      process.stderr.write(
        `[research] ${label} quality scorecard: ${audit.scorecard.passedCount}/${audit.scorecard.totalCount} gates passed\n`
      );
      if (!audit.scorecard.passedAll) {
        process.stderr.write(
          `[research] failing gates: ${audit.scorecard.failingGates.join(", ")}\n`
        );
        for (const dLine of audit.detailLog) {
          process.stderr.write(`[research]   - ${dLine}\n`);
        }
      }
    };
    const invokeResearcher = async (
      prompt: string,
      isRepair: boolean,
      modelOverride: string | undefined = undefined,
      maxTurnsOverride: number | undefined = undefined
    ) => {
      if (options.executeAgent !== undefined) {
        return await options.executeAgent({
          branchName: activeBranchName,
          isRepair,
          prefix,
          prompt,
          slug,
          worktreeDir: wtDir,
        });
      }
      const runnerKind = options.runner ?? "lion";
      const modelId = modelOverride ?? options.model ?? DEFAULT_WORKER_MODEL;
      const passMaxTurns =
        maxTurnsOverride ??
        (isRepair
          ? DEFAULT_RESEARCH_REPAIR_MAX_TURNS
          : DEFAULT_RESEARCH_MAX_TURNS);
      process.stderr.write(
        `[research] launching ${runnerKind} (${modelId}, maxTurns=${passMaxTurns}) ${isRepair ? "self-repair pass" : "deep research pass"}...\n`
      );
      const res = await runAgentPromptAsync({
        cwd: wtDir,
        extraEnv: {
          LION_RESEARCH_BRANCH: activeBranchName,
          LION_RESEARCH_RUN: slug,
          LION_RESEARCH_URL: meta.url,
        },
        maxTurns: passMaxTurns,
        model: modelId,
        onProgress: (pLine: string) =>
          process.stderr.write(`[research] ${pLine}\n`),
        printTimeout: options.printTimeout ?? "0s",
        prompt,
        rolloutId: `research-${runId}${isRepair ? `-repair-${repairPasses}` : ""}`,
        runner: runnerKind,
        runnerBin: options.runnerBin,
      });
      return {
        cacheReadTokens: res.parsed.cacheReadTokens,
        costUsd: res.parsed.costUsd,
        error:
          res.exitCode === 0
            ? undefined
            : `agent-exit-${res.exitCode}:${res.rawStderr.slice(0, 200)}`,
        finalText: res.parsed.finalText,
        inputTokens: res.parsed.inputTokens,
        ok: res.exitCode === 0,
        outputTokens: res.parsed.outputTokens,
        tokens: res.parsed.totalTokens,
        turns: res.parsed.turns,
      };
    };
    let bestScore = -1;
    let nonImprovingPasses = 0;
    if (wtPrep.resumed) {
      persistPhase("verify");
      audit = auditAutonomousResearchWorktree(wtDir, slug, prefix);
      bestScore = audit.scorecard.passedCount;
      logAudit("resumed WIP baseline");
    }
    if (!audit.scorecard.passedAll && bestScore <= 0) {
      persistPhase("agent");
      const pass1 = await invokeResearcher(initialPrompt, false);
      addOutcomeStats(pass1);
      if (!pass1.ok && pass1.error !== undefined) {
        errMsg = pass1.error;
      }
      persistPhase("verify");
      audit = auditAutonomousResearchWorktree(wtDir, slug, prefix);
      bestScore = audit.scorecard.passedCount;
      logAudit("pass 1");
    }
    while (
      selectResearchRunDecision(
        audit.scorecard.passedAll,
        audit.scorecard.passedCount,
        bestScore,
        nonImprovingPasses,
        stallLimit
      ) === "run_repair"
    ) {
      repairAttempted = true;
      repairPasses += 1;
      persistPhase("repair");
      const diagText = `Failing gates (repair pass #${repairPasses}, best=${bestScore}/${audit.scorecard.totalCount}): ${audit.scorecard.failingGates.join(", ")}\nDetails:\n- ${audit.detailLog.join("\n- ")}`;
      const escNote =
        nonImprovingPasses > 0
          ? `${resumeBanner} Prior repair pass did not raise the gate count; read the exact failing checker script/files and solve the structural root cause.`
          : resumeBanner;
      const repairPrompt = buildAutonomousResearchPrompt(
        meta,
        prefix,
        dateCompact,
        ontSummary,
        prefetched,
        options.notes ?? "",
        diagText,
        relatedUrls,
        escNote
      );
      const repOut = await invokeResearcher(repairPrompt, true);
      addOutcomeStats(repOut);
      persistPhase("verify");
      audit = auditAutonomousResearchWorktree(wtDir, slug, prefix);
      const nextScore = audit.scorecard.passedCount;
      logAudit(`repair #${repairPasses}`);
      if (nextScore > bestScore) {
        bestScore = nextScore;
        nonImprovingPasses = 0;
      } else {
        nonImprovingPasses += 1;
      }
      if (
        classifyResearchWaveAction(
          audit.scorecard.passedAll,
          nextScore,
          bestScore,
          nonImprovingPasses,
          stallLimit
        ) !== "continue_repair"
      ) {
        break;
      }
    }
    const shouldDeepReview =
      options.deepReview === true ||
      options.critic === true ||
      (options.critic !== false &&
        options.deepReview !== false &&
        options.executeAgent === undefined);
    if (shouldDeepReview && audit.scorecard.passedAll) {
      deepReviewApplied = true;
      criticApplied = true;
      persistPhase("review");
      const reviewerModel =
        options.reviewerModel ?? options.model ?? DEFAULT_WORKER_MODEL;
      const queueSummary = await summarizeQueueForSelfReview(
        repoRoot,
        options.storePath
      );
      const revPass = await invokeResearcher(
        buildAdversarialReviewPrompt(meta, prefix, queueSummary),
        false,
        reviewerModel,
        DEFAULT_RESEARCH_REVIEW_MAX_TURNS
      );
      addOutcomeStats(revPass);
      audit = auditAutonomousResearchWorktree(wtDir, slug, prefix);
      selfReview = parseResearchSelfReviewFile(
        wtDir,
        slug,
        audit.scorecard.passedAll,
        reviewerModel
      );
      let revBestBlockers: number = selfReview.blockingFindings.length;
      let revBestDepth: number = selfReview.depthScore;
      let revStalls = 0;
      while (
        selectResearchSelfReviewDecision(
          audit.scorecard.passedAll,
          selfReview.approved,
          false,
          revStalls,
          stallLimit
        ) === "run_revision"
      ) {
        repairAttempted = true;
        repairPasses += 1;
        persistPhase("repair");
        const allBlockers = [
          ...(audit.scorecard.passedAll
            ? []
            : [
                `Failing 12-gate checks: ${audit.scorecard.failingGates.join(", ")}`,
              ]),
          ...selfReview.blockingFindings,
        ];
        const postRev = await invokeResearcher(
          buildAdversarialReviewPrompt(meta, prefix, queueSummary, allBlockers),
          true,
          reviewerModel,
          DEFAULT_RESEARCH_REVIEW_MAX_TURNS
        );
        addOutcomeStats(postRev);
        audit = auditAutonomousResearchWorktree(wtDir, slug, prefix);
        selfReview = parseResearchSelfReviewFile(
          wtDir,
          slug,
          audit.scorecard.passedAll,
          reviewerModel
        );
        const revProgressed =
          selfReview.blockingFindings.length < revBestBlockers ||
          selfReview.depthScore > revBestDepth;
        if (revProgressed) {
          revBestBlockers = selfReview.blockingFindings.length;
          revBestDepth = selfReview.depthScore;
          revStalls = 0;
        } else {
          revStalls += 1;
        }
        if (
          classifyResearchReviewWaveAction(
            audit.scorecard.passedAll,
            selfReview.approved,
            revProgressed,
            revStalls,
            stallLimit
          ) !== "continue_revision"
        ) {
          break;
        }
      }
      selfReviewApproved = evaluateResearchSelfReviewVerdict(
        selfReview.verdict,
        selfReview.blockingFindings.length,
        audit.scorecard.passedAll,
        selfReview.depthScore
      );
    } else if (!shouldDeepReview) {
      selfReviewApproved = true;
    }
    const finalDec = selectResearchSelfReviewDecision(
      audit.scorecard.passedAll,
      selfReviewApproved,
      false,
      stallLimit,
      stallLimit
    );
    ok = finalDec === "auto_land_and_queue";
    if (!ok) {
      if (audit.scorecard.passedAll) {
        errMsg = `self-review-blocked (${selfReview === undefined ? "missing" : selfReview.verdict}, depth=${selfReview === undefined ? 0 : selfReview.depthScore}): ${selfReview === undefined ? "review not approved" : selfReview.blockingFindings.join("; ")}`;
      } else {
        errMsg = `quality-gates-failed (${audit.scorecard.passedCount}/${audit.scorecard.totalCount}): ${audit.scorecard.failingGates.join(", ")}`;
      }
    }
    if (
      shouldAutoPromoteAfterReview(
        ok,
        charter.autoPromoteToQueue === true,
        selfReviewApproved,
        audit.checks.zeroUnexamined,
        audit.candidatesCount
      )
    ) {
      try {
        const targetStore =
          options.storePath ?? resolveSharedProjectDbPath(repoRoot);
        const promoRes = await promoteRoadmapCandidatesToQueue({
          repoRoot: wtDir,
          runId: slug,
          storePath: targetStore,
        });
        autoPromotedCount = promoRes.enqueuedCount;
        promotedTaskIds = promoRes.results
          .filter(
            (r: (typeof promoRes.results)[number]) => r.status === "enqueued"
          )
          .map((r: (typeof promoRes.results)[number]) => r.taskId);
        process.stderr.write(
          `[research] auto-promoted ${autoPromotedCount} candidate(s) into CALM work queue: ${promotedTaskIds.join(", ")}\n`
        );
      } catch (promoErr) {
        process.stderr.write(
          `[research] auto-promote warning: ${promoErr instanceof Error ? promoErr.message : String(promoErr)}\n`
        );
      }
    }
    const wtExpPath = join(wtDir, "research/runs", slug, "explorer.html");
    if (existsSync(wtExpPath)) {
      try {
        mkdirSync(reportDir, { recursive: true });
        cpSync(wtExpPath, join(reportDir, `${runId}.explorer.html`));
        explorerAvailable = true;
      } catch (expCopyErr) {
        undefined;
      }
    }
    rmSync(join(wtDir, "research/model.json"), { force: true });
    rmSync(join(wtDir, "research/.cache"), { force: true, recursive: true });
    rmSync(wtExpPath, { force: true });
    rmSync(join(wtDir, "research/runs", slug, "page-check.json"), {
      force: true,
    });
    const repFile = join(wtDir, "research/runs", slug, "report.md");
    if (existsSync(repFile)) {
      reportMarkdown = readFileSync(repFile, "utf8");
    }
    const digestFull = join(wtDir, digestRel);
    mkdirSync(dirname(digestFull), { recursive: true });
    writeFileSync(
      digestFull,
      `# Autonomous Research Run: ${meta.title}\n\n- **Run Slug:** \`${slug}\` | **Branch:** \`${activeBranchName}\`\n- **Source:** ${meta.url}\n- **MAP-Elites Niche:** \`${meta.domain}\` / \`${meta.level}\`\n- **12-Gate Quality Scorecard:** **${audit.scorecard.passedCount} / ${audit.scorecard.totalCount}** (${ok ? (options.autoLand !== false && canAutoLandResearchBranch(charter.allowAutoMergeToMain, ok, activeBranchName) ? "PASSED — 12/12 gates verified, auto-integrating onto main" : "PASSED — 12/12 gates verified, ready to land") : `RETRYING (WIP checkpointed for automatic resume): ${audit.scorecard.failingGates.join(", ")}`})\n- **Evidence Depth:** ${audit.externalPublishersCount} external publishers · ${audit.candidatesCount} candidates · ${audit.closedObligationsCount} closed obligations · ${audit.liveCapProbesCount} live capability probes\n- **Landing:** report in \`research/runs/${slug}/report.md\`; ${(options.autoLand !== false) && canAutoLandResearchBranch(charter.allowAutoMergeToMain, ok, activeBranchName) ? `12/12 gates passed — automatically integrated onto \`main\` via \`${charter.schedule.mergeCommand}\`.\n` : `run \`${charter.schedule.mergeCommand}\` after verification.\n`}`,
      "utf8"
    );
    const stRes = gitExec(wtDir, ["status", "--porcelain", "-uall"]);
    if (stRes.ok && stRes.stdout.trim().length > 0) {
      gitExec(wtDir, ["add", "-A"]);
      const commitMsg = ok
        ? `docs(research): autonomous deep dive on ${slug} (${audit.scorecard.passedCount}/${audit.scorecard.totalCount} gates)`
        : `wip(research): partial autonomous run on ${slug}`;
      const cRes = gitExec(wtDir, ["commit", "-m", commitMsg]);
      if (!ok && cRes.ok) {
        wipSaved = true;
      }
      if (ok && !cRes.ok) {
        ok = false;
        errMsg = `git-commit-failed:${cRes.stderr.slice(0, 180)}`;
      }
    }
    try {
      commitSha = resolveGitSha(wtDir, "HEAD");
    } catch (shaErr) {
      undefined;
    }
    const diffRes = gitExec(wtDir, [
      "diff-tree",
      "--no-commit-id",
      "--name-only",
      "-r",
      "HEAD",
    ]);
    if (diffRes.ok) {
      changedFiles = diffRes.stdout
        .split("\n")
        .map((l: string) => l.trim())
        .filter((l: string) => l.length > 0);
    }
  } catch (runErr) {
    ok = false;
    errMsg = String(runErr);
  }
  gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
  rmSync(wtDir, { force: true, recursive: true });
  const costCents = estimateResearchRunCostCents(
    totalCostUsd,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadTokens,
    totalTokens,
    charter.budget.tier2DeepDiveCostCents ?? 0
  );
  const verdictSummary =
    reportMarkdown.length > 0
      ? extractVerdictExcerpt(reportMarkdown)
      : (errMsg ?? "(no report produced)");
  const landRes = await autoLandVerifiedResearchBranch({
    allowAutoMergeToMain: charter.allowAutoMergeToMain,
    autoLand: options.autoLand,
    baseSha,
    branchName: activeBranchName,
    commitSha,
    landResearchBranch: options.landResearchBranch,
    mergeValidateCmd: options.mergeValidateCmd,
    noDefaultMergeValidate: options.noDefaultMergeValidate,
    ok,
    onQueued: () => persistPhase("queued"),
    repoRoot,
    runId,
    storePath: options.storePath,
    targetBranch,
  });
  const terminalPhase = selectResearchLandingPhase(
    ok,
    landRes.merged,
    landRes.mergeQueued
  );
  process.off("SIGTERM", onTermSignal);
  process.off("SIGINT", onTermSignal);
  if (!ledgerRecorded) {
    try {
      await recordResearchLedgerEntrySqlite(
        ledgerPath,
        {
          branchName: activeBranchName,
          channel: "autonomous-execute",
          costCents,
          dateCompact,
          domain: meta.domain,
          id: runId,
          level: meta.level,
          outcome: ok ? "promote_to_deep_dive" : "wip_checkpoint",
          promoted: ok,
          tokens: totalTokens,
          weekKey: isoWeekKeyFromDateCompact(dateCompact),
        },
        500
      );
      ledgerRecorded = true;
    } catch (ledErr) {
      undefined;
    }
  }
  const finalReport = {
    audit,
    autoPromotedCount,
    branchDeleted: landRes.branchDeleted,
    branchName: activeBranchName,
    changedFiles,
    commitSha,
    completedAt: new Date().toISOString(),
    costCents,
    costUsd: totalCostUsd,
    criticApplied,
    deepReviewApplied,
    digestPath: digestRel,
    domain: meta.domain,
    dryRun: false,
    error: errMsg,
    explorerAvailable,
    id: runId,
    landedOnMain: landRes.merged,
    leadId: options.leadId,
    ledgerRecorded,
    level: meta.level,
    mergeCommand: charter.schedule.mergeCommand,
    merged: landRes.merged,
    mergedSha: landRes.mergedSha,
    mergeQueued: landRes.mergeQueued,
    ok,
    phase: terminalPhase,
    pid: process.pid,
    prefix,
    promotedTaskIds,
    relatedUrls,
    repairAttempted,
    repairPasses,
    reportMarkdown,
    reportPath,
    resumedFromBranch,
    retryCount: ok ? priorRetryCount : priorRetryCount + 1,
    selfReview,
    selfReviewApproved,
    selfReviewDepthScore:
      selfReview === undefined ? undefined : selfReview.depthScore,
    selfReviewSummary:
      selfReview === undefined ? undefined : selfReview.summary,
    selfReviewVerdict:
      selfReview === undefined ? undefined : selfReview.verdict,
    slug,
    startedAt,
    title: meta.title,
    tokens: totalTokens,
    turns: totalTurns,
    updatedAt: new Date().toISOString(),
    url: meta.url,
    verdictSummary,
    wipSaved,
  };
  try {
    mkdirSync(reportDir, { recursive: true });
    writeFileSync(
      reportPath,
      `${JSON.stringify(finalReport, null, 2)}\n`,
      "utf8"
    );
  } catch (repWriteErr) {
    undefined;
  }
  updateInboxLeadStatus(
    repoRoot,
    options.leadId,
    options.url,
    meta,
    inboxStatusFromTerminalPhase(terminalPhase),
    activeBranchName,
    `${audit.scorecard.passedCount}/${audit.scorecard.totalCount}`,
    ok ? "" : (errMsg ?? "")
  );
  process.stderr.write(
    `[research] finished ${slug}: ok=${ok} phase=${terminalPhase} score=${audit.scorecard.passedCount}/${audit.scorecard.totalCount} branch=${activeBranchName}\n`
  );
  try {
    flushResearchPhaseTiming("");
    const phaseSamples = [] as CoordSessionPhaseSample[];
    for (const entry of researchPhaseTotals.entries()) {
      if (entry[1] > 0) {
        phaseSamples.push({
          durationMs: entry[1],
          loopKind: "research_session",
          phase: entry[0],
        });
      }
    }
    await finalizeAndQueueSessionSlowestAspect(repoRoot, options.storePath, {
      branch: activeBranchName,
      completedAtMs: Date.now(),
      explicitPhases: phaseSamples,
      sessionId: runId,
      sessionKind: "research_session",
      startedAtMs: researchStartMs,
    });
  } catch (_resSlowErr) {
    undefined;
  }
  return finalReport;
};
