// Generated from specs/metrics/research-executor.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Closed-loop autonomous deep-research executor running in isolated research/auto/* worktrees with 12-gate deterministic verification, bounded self-repair, adversarial critic refinement, WIP checkpoint fallback, live progress streaming, ledger accounting, and HITL governance.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type AgentRunnerKind, runAgentPromptAsync } from "./agent-runner.ts";
import { cleanGitEnv, gitEnvForCwd } from "./git-env.ts";
import { gitExec } from "./merge-queue-cli.ts";
import { buildAdversarialCriticPrompt, buildAutonomousResearchPrompt, buildResearchRepairPrompt, clampMaxRepairs, deriveCleanResearchSlug, deriveRunPrefix, evaluateResearchQualityGates, isSafeRunId, type ResearchQualityMetrics, type ResearchQualityScorecard, shouldContinueRepair } from "./research-executor-kernel.ts";
import { defaultResearchLedgerPath, isoWeekKeyFromDateCompact, recordResearchLedgerEntry } from "./research-ledger.ts";
import { assertBranchIsolatedSafety, formatAutoBranchName } from "./research-runner-kernel.ts";
import { REPOSITORY } from "./sources.ts";

export interface AutonomousResearchLeadInput {
  readonly channel?: string | undefined;
  readonly domain: string;
  readonly id: string;
  readonly level: string;
  readonly notes?: string | undefined;
  readonly title: string;
  readonly url: string;
}

export interface ResearchWorktreeVerification {
  readonly diagnostics: string;
  readonly explorerHtml: string | undefined;
  readonly metrics: ResearchQualityMetrics;
  readonly reportMarkdown: string;
  readonly scorecard: ResearchQualityScorecard;
}

export interface AutonomousResearchOptions {
  readonly allowAutoMergeToMain?: boolean | undefined;
  readonly critic?: boolean | undefined;
  readonly dateCompact?: string | undefined;
  readonly executeAgent?: AutonomousResearchAgentHook | undefined;
  readonly lead: AutonomousResearchLeadInput;
  readonly ledgerPath?: string | undefined;
  readonly maxRepairs?: number | undefined;
  readonly mergeCommand?: string | undefined;
  readonly model?: string | undefined;
  readonly printTimeout?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly runner?: AgentRunnerKind | undefined;
  readonly runnerBin?: string | undefined;
  readonly verifyWorktree?: ((wtDir: string, slug: string, prefix: string) => ResearchWorktreeVerification) | undefined;
}

export interface AutonomousResearchRunReport {
  readonly branchName: string;
  readonly changedFiles: readonly string[];
  readonly costUsd: number;
  readonly criticApplied: boolean;
  readonly domain: string;
  readonly durationSec: number;
  readonly error?: string | undefined;
  readonly explorerAvailable: boolean;
  readonly finishedAt: string;
  readonly id: string;
  readonly leadId: string;
  readonly level: string;
  readonly mergeCommand: string;
  readonly metrics: ResearchQualityMetrics;
  readonly model: string;
  readonly ok: boolean;
  readonly phase: string;
  readonly prefix: string;
  readonly repairAttempts: number;
  readonly reportMarkdown: string;
  readonly reportRelPath: string;
  readonly runner: string;
  readonly scorecard: ResearchQualityScorecard;
  readonly slug: string;
  readonly startedAt: string;
  readonly status: "failed" | "passed" | "running";
  readonly title: string;
  readonly tokens: number;
  readonly turns: number;
  readonly url: string;
  readonly wipSaved: boolean;
}

export type AutonomousResearchAgentHook = (ctx: { readonly attempt: number; readonly kind: "critic" | "primary" | "repair"; readonly prompt: string; readonly worktreeDir: string }) => Promise<{ readonly costUsd?: number | undefined; readonly error?: string | undefined; readonly ok: boolean; readonly tokens?: number | undefined; readonly turns?: number | undefined }>;

export const DEFAULT_RESEARCH_MODEL: string = "gemini-4-neon-high";

export const DEFAULT_RESEARCH_TIMEOUT: string = "0s";

const compactUtcNow = (): { readonly dateCompact: string; readonly stepStamp: string } => {
  const iso = (new Date()).toISOString();
  const dateCompact = (iso.slice(0, 10)).replaceAll("-", "");
  const timePart = (iso.slice(11, 19)).replaceAll(":", "");
  return { dateCompact, "stepStamp": `${dateCompact}-${timePart}` };
};

const chooseUniquePrefix = (repoRoot: string, slug: string): string => {
  const base = deriveRunPrefix(slug);
  const sourcesDir = join(repoRoot, "research/sources");
  if (!(existsSync(sourcesDir))) {
    return base;
  }
  const existing = readdirSync(sourcesDir);
  const collides = (cand: string) => existing.some(((f: string) => f.startsWith(`${cand}-`)));
  if (!(collides(base))) {
    return base;
  }
  for (let i = 2; i < 10; i += 1) {
    {
      const alt = `${base}${i}`;
      if (!(collides(alt))) {
        return alt;
      }
    }
  }
  return `${base}x`;
};

const buildExistingResearchContext = (repoRoot: string): string => {
  const runsDir = join(repoRoot, "research/runs");
  const runs = existsSync(runsDir) ? (readdirSync(runsDir)).sort() : [];
  return `Existing research runs (${runs.length}): ${runs.join(", ")}`;
};

const prefetchTargetExcerpt = (repoRoot: string, url: string): string => {
  const scriptPath = join(repoRoot, "skills/lion-research/scripts/page-text.mjs");
  if (!(existsSync(scriptPath))) {
    return "";
  }
  const res = spawnSync("node", [scriptPath, url, "--timeout-ms", "12000"], { "cwd": repoRoot, "encoding": "utf8", "maxBuffer": 4_194_304, "timeout": 15_000 });
  if (res.status !== 0) {
    return "";
  }
  return ((res.stdout ?? "")).slice(0, 2600);
};

const emptyQualityMetrics = (): ResearchQualityMetrics =>
  ({ "candidateCount": 0, "caveatCount": 0, "closedObligations": 0, "distinctPublishers": 0, "explorerOk": false, "invertedConcerns": 0, "liveProbeCount": 0, "openObligations": 0, "policyPassed": false, "probeContradictions": 0, "probeProgramCount": 0, "quotesOk": false, "readmeUpdated": false, "replayOk": false, "reportBytes": 0, "reportProseOk": false, "siteArtifactsOk": false, "sourceCount": 0, "taxonomyUpdated": false, "unansweredClaims": 0, "unexaminedAdoptions": 0, "unjudgedCandidates": 0, "unquoted": 0 });

/** Atomically persists an AutonomousResearchRunReport JSON (and optional explorer.html copy) under .cache/research-runs/. */
export const persistResearchRunReport = (repoRoot: string, report: AutonomousResearchRunReport, explorerHtml: string | undefined = undefined): string => {
  if (!(isSafeRunId(report.id))) {
    throw new Error(`Unsafe research run id: ${report.id}`);
  }
  const dir = join(repoRoot, ".cache/research-runs");
  mkdirSync(dir, { "recursive": true });
  const reportPath = join(dir, `${report.id}.json`);
  const tmpPath = `${reportPath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  renameSync(tmpPath, reportPath);
  if ((explorerHtml !== undefined) && (explorerHtml.length > 0)) {
    {
      const expPath = join(dir, `${report.id}.explorer.html`);
      const expTmp = `${expPath}.${process.pid}.tmp`;
      writeFileSync(expTmp, explorerHtml, "utf8");
      renameSync(expTmp, expPath);
    }
  }
  return reportPath;
};

const updateInboxLeadStatus = (repoRoot: string, leadId: string, status: string, branchName: string, runId: string, score: number): void => {
  const inboxPath = join(repoRoot, "research/inbox.json");
  if (!(existsSync(inboxPath))) {
    return;
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(inboxPath, "utf8")) as { readonly description?: string; readonly items?: readonly Record<string, unknown>[]; readonly version?: number };
      const items = parsed.items ?? [];
      let matched: boolean = false;
      const nextItems = [] as Record<string, unknown>[];
      for (const it of items) {
        if (String((it["id"] ?? "")) === leadId) {
          {
            matched = true;
            nextItems.push({ ...(it), "lastBranch": branchName, "lastRunId": runId, "lastScore": score, status, "updatedAt": (new Date()).toISOString() });
          }
        } else {
          nextItems.push(it);
        }
      }
      if (matched) {
        {
          const tmp = `${inboxPath}.${process.pid}.tmp`;
          writeFileSync(tmp, `${JSON.stringify({ "description": (parsed.description ?? "Manual human drop-box for ad-hoc links, X threads, papers, repos, or UX ideas. Entries are harvested at top human priority by `bun run research-scout`."), "items": nextItems, "version": (parsed.version ?? 1) }, null, 2)}\n`, "utf8");
          renameSync(tmp, inboxPath);
        }
      }
    }
  } catch (inbErr) {
    inbErr;
  }
};

/** Runs Lion's deterministic 12-gate research verification harness (cold replay, verbatim quotes, Datalog epistemic & obligation queries, check-report prose check, explorer build & page-check, live capability probes, executable probes, README/taxonomy/site artifacts, and bun run policy). */
export const verifyResearchWorktree = (wtDir: string, slug: string, prefix: string): ResearchWorktreeVerification => {
  const absWtDir = resolve(wtDir);
  const diag = [] as string[];
  const researchDir = join(absWtDir, "research");
  const localCli = join(absWtDir, "packages/cli/dist/bin.mjs");
  const cliBin = existsSync(localCli) ? localCli : join(REPOSITORY, "packages/cli/dist/bin.mjs");
  const lionEnv = { ...(gitEnvForCwd(absWtDir)), "LION_CLI": `bun ${cliBin}` };
  let replayOk: boolean = false;
  let quotesOk: boolean = false;
  let unquoted: number = 0;
  let unexaminedAdoptions: number = 0;
  let probeContradictions: number = 0;
  let invertedConcerns: number = 0;
  let unansweredClaims: number = 0;
  let unjudgedCandidates: number = 0;
  let closedObligations: number = 0;
  let openObligations: number = 0;
  let candidateCount: number = 0;
  let caveatCount: number = 0;
  let sourceCount: number = 0;
  let distinctPublishers: number = 0;
  let reportBytes: number = 0;
  let reportProseOk: boolean = false;
  let reportMarkdown: string = "";
  let explorerOk: boolean = false;
  let explorerHtml: string | undefined = undefined;
  let liveProbeCount: number = 0;
  let probeProgramCount: number = 0;
  let readmeUpdated: boolean = false;
  let taxonomyUpdated: boolean = false;
  let siteArtifactsOk: boolean = false;
  let policyPassed: boolean = false;
  if (existsSync(researchDir)) {
    {
      const repRes = spawnSync("node", [join(absWtDir, "skills/lion-research/scripts/replay.mjs"), "--no-cache"], { "cwd": researchDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 33_554_432 });
      replayOk = repRes.status === 0;
      if (!(replayOk)) {
        diag.push(`[replay] ${((repRes.stderr ?? (repRes.stdout ?? "failed"))).slice(0, 800)}`);
      }
      const qRes = spawnSync("node", [join(absWtDir, "skills/lion-research/scripts/check-quotes.mjs")], { "cwd": researchDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 16_777_216 });
      quotesOk = qRes.status === 0;
      if (!(quotesOk)) {
        diag.push(`[check-quotes] ${((qRes.stderr ?? (qRes.stdout ?? "failed"))).slice(0, 800)}`);
      }
      const modelPath = join(researchDir, "model.json");
      if (replayOk && existsSync(modelPath)) {
        {
          const queryObj = { "candidates": ["find", "?c", ["weighed_in", "?c", ["quote", slug]]], "caveats": ["find", { "c": "?c", "f": "?f" }, ["and", ["weighed_in", "?c", ["quote", slug]], ["typed_caveat", "?c", "?f", "?_", "?_", "?_"]]], "cited": ["find", { "claim": "?c", "pub": "?p", "src": "?s" }, ["and", ["claim", "?c", "?s", "?_", "?_"], ["source", "?s", "?_", "?_", "?p", "?_", "?_"]]], "closedObs": ["find", "?o", ["closed_obligation", "?o", "?_", "?_"]], "inverted": ["find", "?c", ["inverted_concern_claim", "?c", "?_", "?_"]], "openObs": ["find", "?o", ["open_obligation", "?o"]], "probeContra": ["find", "?f", ["probe_contradiction", "?f"]], "unanswered": ["find", "?c", ["and", ["claim", "?c", "?_", "?_", "?_"], ["not", ["answer", "?_", "?_", "?c"]]]], "unexamined": ["find", "?c", ["and", ["weighed_in", "?c", ["quote", slug]], ["unexamined_adoption", "?c"]]], "unjudged": ["find", "?c", ["and", ["weighed_in", "?c", ["quote", slug]], ["unjudged", "?c"]]], "unquoted": ["find", "?c", ["unquoted", "?c", "?_", "?_"]] };
          const mRes = spawnSync("bun", [cliBin, "-e", JSON.stringify(queryObj), "--database", modelPath], { "cwd": absWtDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 67_108_864 });
          if (mRes.status === 0) {
            try {
              {
                const qData = JSON.parse(mRes.stdout) as Record<string, unknown>;
                const pfx = `${prefix}-`;
                const asStrArr = (k: string) => Array.isArray(qData[k]) ? ((qData[k] as unknown[])).map(((x: unknown) => String(x))) : [];
                unquoted = (asStrArr("unquoted")).length;
                unexaminedAdoptions = (asStrArr("unexamined")).length;
                probeContradictions = (asStrArr("probeContra")).length;
                invertedConcerns = (asStrArr("inverted")).length;
                unansweredClaims = (asStrArr("unanswered")).length;
                unjudgedCandidates = (asStrArr("unjudged")).length;
                closedObligations = ((asStrArr("closedObs")).filter(((o: string) => o.startsWith(pfx)))).length;
                openObligations = ((asStrArr("openObs")).filter(((o: string) => o.startsWith(pfx)))).length;
                candidateCount = (asStrArr("candidates")).length;
                const cavRaw = qData["caveats"];
                caveatCount = Array.isArray(cavRaw) ? cavRaw.length : 0;
                const citedRaw = qData["cited"];
                const srcSet = new Set<string>();
                const pubSet = new Set<string>();
                if (Array.isArray(citedRaw)) {
                  for (const row of citedRaw as readonly Record<string, unknown>[]) {
                    {
                      const cid = String((row["claim"] ?? ""));
                      if (cid.startsWith(pfx)) {
                        {
                          const sid = String((row["src"] ?? ""));
                          const pub = String((row["pub"] ?? ""));
                          if (sid.length > 0) {
                            srcSet.add(sid);
                          }
                          if ((pub.length > 0) && (pub !== "Lion probes") && (pub !== "Lion host")) {
                            pubSet.add(pub);
                          }
                        }
                      }
                    }
                  }
                }
                sourceCount = srcSet.size;
                distinctPublishers = pubSet.size;
              }
            } catch (parseQErr) {
              diag.push(`[model-query-parse] ${String(parseQErr)}`);
            }
          } else {
            diag.push(`[model-query] ${((mRes.stderr ?? "failed")).slice(0, 500)}`);
          }
        }
      }
      const reportPath = join(researchDir, "runs", slug, "report.md");
      if (existsSync(reportPath)) {
        {
          reportMarkdown = readFileSync(reportPath, "utf8");
          reportBytes = (statSync(reportPath)).size;
          if (replayOk && existsSync(modelPath)) {
            {
              const crRes = spawnSync("node", [join(absWtDir, "skills/lion-research/scripts/check-report.mjs"), "--report", reportPath, "--facts", modelPath], { "cwd": absWtDir, "encoding": "utf8", "env": lionEnv });
              reportProseOk = crRes.status === 0;
              if (!(reportProseOk)) {
                diag.push(`[check-report] ${((crRes.stderr ?? (crRes.stdout ?? "failed"))).slice(0, 600)}`);
              }
            }
          } else {
            diag.push("[check-report] skipped: research/model.json unavailable");
          }
        }
      } else {
        diag.push(`[report] missing ${reportPath}`);
      }
      const pagePath = join(researchDir, "runs", slug, "page.json");
      if (replayOk && existsSync(modelPath) && existsSync(pagePath)) {
        {
          const tmpExpDir = mkdtempSync(join(tmpdir(), `lion-exp-${slug}-`));
          const tmpExp = join(tmpExpDir, "explorer.html");
          try {
            {
              const beRes = spawnSync("node", [join(absWtDir, "skills/lion-research/scripts/build-explorer.mjs"), "model.json", "--page", join("runs", slug, "page.json"), "--out", tmpExp], { "cwd": researchDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 33_554_432 });
              const pcTmp = join(tmpExpDir, "page-check.json");
              const pcFallback = join(researchDir, "page-check.json");
              const pcPath = existsSync(pcTmp) ? pcTmp : pcFallback;
              if ((beRes.status === 0) && existsSync(tmpExp)) {
                {
                  explorerHtml = readFileSync(tmpExp, "utf8");
                  if (existsSync(pcPath)) {
                    {
                      const pcRes = spawnSync("bun", [cliBin, pcPath, "--database", modelPath], { "cwd": absWtDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 33_554_432 });
                      explorerOk = pcRes.status === 0;
                      if (!(explorerOk)) {
                        diag.push(`[page-check] ${((pcRes.stderr ?? "failed")).slice(0, 500)}`);
                      }
                    }
                  } else {
                    diag.push("[page-check] page-check.json was not generated by build-explorer.mjs");
                  }
                }
              } else {
                diag.push(`[build-explorer] ${((beRes.stderr ?? (beRes.stdout ?? "failed"))).slice(0, 600)}`);
              }
            }
          } catch (expErr) {
            diag.push(`[build-explorer-exc] ${String(expErr)}`);
          }
          rmSync(tmpExpDir, { "force": true, "recursive": true });
        }
      } else if (!(existsSync(pagePath))) {
        diag.push(`[page] missing ${pagePath}`);
      }
      const capPath = join(researchDir, "probes/capabilities", `${slug}.json`);
      if (existsSync(capPath)) {
        try {
          {
            const capArr = JSON.parse(readFileSync(capPath, "utf8")) as unknown;
            if (Array.isArray(capArr)) {
              liveProbeCount = capArr.length;
            }
          }
        } catch (capErr) {
          diag.push(`[capabilities] ${String(capErr)}`);
        }
      } else {
        diag.push(`[capabilities] missing ${capPath}`);
      }
      const probeDir = join(researchDir, "probes", slug);
      if (existsSync(probeDir)) {
        probeProgramCount = ((readdirSync(probeDir)).filter(((f: string) => f.endsWith(".json") || f.endsWith(".mjs")))).length;
      }
      if (probeProgramCount === 0) {
        {
          const probesRoot = join(researchDir, "probes");
          if (existsSync(probesRoot)) {
            probeProgramCount = ((readdirSync(probesRoot)).filter(((f: string) => f.startsWith(`${prefix}-`) && f.endsWith(".json")))).length;
          }
        }
      }
      const readmePath = join(researchDir, "README.md");
      if (existsSync(readmePath)) {
        readmeUpdated = (readFileSync(readmePath, "utf8")).includes(slug);
      }
      const taxPath = join(researchDir, "frontier/taxonomy.json");
      if (existsSync(taxPath)) {
        taxonomyUpdated = (readFileSync(taxPath, "utf8")).includes(slug);
      }
      const artRes = spawnSync("bun", ["run", "--cwd", "packages/site-runtime", "artifacts"], { "cwd": absWtDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 33_554_432 });
      siteArtifactsOk = artRes.status === 0;
      if (!(siteArtifactsOk)) {
        diag.push(`[site-artifacts] ${((artRes.stderr ?? (artRes.stdout ?? "failed"))).slice(0, 500)}`);
      }
      const polRes = spawnSync("bun", ["run", "policy"], { "cwd": absWtDir, "encoding": "utf8", "env": lionEnv, "maxBuffer": 33_554_432 });
      policyPassed = polRes.status === 0;
      if (!(policyPassed)) {
        diag.push(`[policy] ${((polRes.stderr ?? (polRes.stdout ?? "failed"))).slice(0, 700)}`);
      }
      const biomeBin = join(absWtDir, "node_modules/.bin/biome");
      if (policyPassed && existsSync(biomeBin) && existsSync(probeDir)) {
        {
          const mjsFiles = (readdirSync(probeDir)).filter(((f: string) => f.endsWith(".mjs") || f.endsWith(".ts")));
          if (mjsFiles.length > 0) {
            {
              const lintRes = spawnSync(biomeBin, ["check", probeDir], { "cwd": absWtDir, "encoding": "utf8", "env": lionEnv });
              if (lintRes.status !== 0) {
                {
                  policyPassed = false;
                  diag.push(`[probe-lint] ${((lintRes.stdout ?? (lintRes.stderr ?? "biome check failed"))).slice(0, 600)}`);
                }
              }
            }
          }
        }
      }
    }
  } else {
    diag.push("[research] research/ directory missing in worktree");
  }
  const metrics = { candidateCount, caveatCount, closedObligations, distinctPublishers, explorerOk, invertedConcerns, liveProbeCount, openObligations, policyPassed, probeContradictions, probeProgramCount, quotesOk, readmeUpdated, replayOk, reportBytes, reportProseOk, siteArtifactsOk, sourceCount, taxonomyUpdated, unansweredClaims, unexaminedAdoptions, unjudgedCandidates, unquoted };
  const scorecard = evaluateResearchQualityGates(metrics);
  return { "diagnostics": diag.join("\n"), explorerHtml, metrics, reportMarkdown, scorecard };
};

/** Executes an end-to-end autonomous deep-research run inside an isolated research/auto/<YYYYMMDD>-<slug> worktree with live streaming, 12-gate deterministic verification, bounded self-repair, adversarial critic refinement, WIP checkpoint fallback, ledger accounting, and HITL branch governance. */
export const executeAutonomousResearch = async (options: AutonomousResearchOptions): Promise<AutonomousResearchRunReport> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const allowAutoMerge = options.allowAutoMergeToMain === true;
  const nowMeta = compactUtcNow();
  const dateCompact = options.dateCompact ?? nowMeta.dateCompact;
  const stepStamp = nowMeta.stepStamp;
  const lead = options.lead;
  const slug = deriveCleanResearchSlug(lead.title, lead.url, lead.id);
  const branchName = formatAutoBranchName(dateCompact, slug);
  if (!(assertBranchIsolatedSafety(branchName, allowAutoMerge))) {
    throw new Error(`HITL safety violation: refused branch ${branchName}`);
  }
  const runId = `${dateCompact}-${slug}`;
  const prefix = chooseUniquePrefix(repoRoot, slug);
  const runner = options.runner ?? "agy";
  const model = options.model ?? DEFAULT_RESEARCH_MODEL;
  const printTimeout = options.printTimeout ?? DEFAULT_RESEARCH_TIMEOUT;
  const maxRepairs = clampMaxRepairs((options.maxRepairs ?? 2));
  const criticEnabled = options.critic !== false;
  const mergeCommand = options.mergeCommand ?? "bun run merge-main";
  const startedAt = (new Date()).toISOString();
  const tStart = Date.now();
  const wtDir = join(repoRoot, ".cache/research-worktrees", runId);
  const reportRelPath = `research/runs/${slug}/report.md`;
  const logLine = (msg: string) => process.stderr.write(`[researcher:${slug}] ${msg}\n`);
  logLine(`Starting autonomous research on ${lead.url} -> branch ${branchName} (runner=${runner}, model=${model}, critic=${criticEnabled})`);
  let totalTokens: number = 0;
  let totalTurns: number = 0;
  let totalCostUsd: number = 0;
  let repairAttempts: number = 0;
  let criticApplied: boolean = false;
  let wipSaved: boolean = false;
  let errMsg: string | undefined = undefined;
  let lastVerif: ResearchWorktreeVerification = { "diagnostics": "", "explorerHtml": undefined, "metrics": emptyQualityMetrics(), "reportMarkdown": "", "scorecard": evaluateResearchQualityGates(emptyQualityMetrics()) };
  const saveProgress = (status: "failed" | "passed" | "running", phase: string, changed: readonly string[]) => {
  const nowIso = (new Date()).toISOString();
  const durSec = Math.max(0, Math.round(((Date.now() - tStart) / 1000)));
  const rep = { branchName, "changedFiles": changed, "costUsd": totalCostUsd, criticApplied, "domain": lead.domain, "durationSec": durSec, "error": errMsg, "explorerAvailable": ((lastVerif.explorerHtml !== undefined) && (lastVerif.explorerHtml.length > 0)), "finishedAt": nowIso, "id": runId, "leadId": lead.id, "level": lead.level, mergeCommand, "metrics": lastVerif.metrics, model, "ok": (status === "passed"), phase, prefix, repairAttempts, "reportMarkdown": lastVerif.reportMarkdown, reportRelPath, runner, "scorecard": lastVerif.scorecard, slug, startedAt, status, "title": lead.title, "tokens": totalTokens, "turns": totalTurns, "url": lead.url, wipSaved };
  persistResearchRunReport(repoRoot, rep, lastVerif.explorerHtml);
  return rep;
};
  saveProgress("running", "preparing-worktree", []);
  updateInboxLeadStatus(repoRoot, lead.id, "running", branchName, runId, 0);
  if (existsSync(wtDir)) {
    {
      gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
      rmSync(wtDir, { "force": true, "recursive": true });
    }
  }
  mkdirSync(dirname(wtDir), { "recursive": true });
  const addRes = gitExec(repoRoot, ["worktree", "add", "-B", branchName, wtDir, "HEAD"]);
  if (!(addRes.ok)) {
    {
      errMsg = `git worktree add failed: ${addRes.stderr}`;
      const failRep = saveProgress("failed", "worktree-failed", []);
      updateInboxLeadStatus(repoRoot, lead.id, "failed", branchName, runId, 0);
      return failRep;
    }
  }
  const runVerifier = () => options.verifyWorktree !== undefined ? options.verifyWorktree(wtDir, slug, prefix) : verifyResearchWorktree(wtDir, slug, prefix);
  const invokeStage = async (kind: "critic" | "primary" | "repair", attempt: number, prompt: string) => {
  if (options.executeAgent !== undefined) {
    {
      const hRes = await options.executeAgent({ attempt, kind, prompt, "worktreeDir": wtDir });
      totalTurns += hRes.turns ?? 1;
      totalTokens += hRes.tokens ?? 0;
      totalCostUsd += hRes.costUsd ?? 0;
      if (!(hRes.ok) && (hRes.error !== undefined)) {
        errMsg = hRes.error;
      }
      return hRes.ok;
    }
  }
  const aRes = await runAgentPromptAsync({ "cwd": wtDir, "extraEnv": { "LION_RESEARCH_BRANCH": branchName, "LION_RESEARCH_RUN": runId, "LION_RESEARCH_SLUG": slug }, model, "onOutputLine": ((ln: string) => logLine(`[${kind}] ${ln}`)), printTimeout, prompt, "rolloutId": `${runId}#${kind}-${attempt}`, runner, "runnerBin": options.runnerBin });
  totalTurns += aRes.parsed.turns;
  totalTokens += aRes.parsed.totalTokens;
  totalCostUsd += aRes.parsed.costUsd;
  logLine(`Stage ${kind} exited=${aRes.exitCode} turns=${aRes.parsed.turns} tokens=${aRes.parsed.totalTokens}`);
  if (aRes.exitCode !== 0) {
    errMsg = `agent-${kind}-exit-${aRes.exitCode}:${aRes.rawStderr.slice(0, 200)}`;
  }
  return aRes.exitCode === 0;
};
  let changedFiles: readonly string[] = [] as readonly string[];
  try {
    {
      if ((options.executeAgent === undefined) && existsSync(join(wtDir, "bun.lock"))) {
        {
          logLine("Installing dependencies and syncing build artifacts in isolated worktree...");
          const inst = spawnSync("bun", ["install", "--frozen-lockfile", "--offline"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
          if (inst.status !== 0) {
            spawnSync("bun", ["install", "--frozen-lockfile"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
          }
          if (!(existsSync(join(wtDir, "packages/cli/dist/bin.mjs")))) {
            spawnSync("bun", ["run", "build"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
          }
        }
      }
      const existingCtx = buildExistingResearchContext(repoRoot);
      const excerpt = options.executeAgent === undefined ? prefetchTargetExcerpt(repoRoot, lead.url) : "";
      const primaryPrompt = buildAutonomousResearchPrompt({ branchName, dateCompact, "domain": lead.domain, "existingRunsPreview": existingCtx, "level": lead.level, "notes": (lead.notes ?? ""), "prefetchedExcerpt": excerpt, prefix, slug, stepStamp, "title": lead.title, "url": lead.url });
      saveProgress("running", "primary-research", []);
      logLine("Phase 1/3: Running primary deep-research agent...");
      await invokeStage("primary", 0, primaryPrompt);
      saveProgress("running", "verifying-gates", []);
      logLine("Phase 2/3: Running deterministic 12-gate verification harness...");
      lastVerif = runVerifier();
      logLine(`Scorecard: ${lastVerif.scorecard.score}/100 (${lastVerif.scorecard.passedCount}/${lastVerif.scorecard.totalGates} gates, passed=${lastVerif.scorecard.passed})`);
      while (shouldContinueRepair(repairAttempts, maxRepairs, lastVerif.scorecard.passed)) {
        {
          repairAttempts += 1;
          saveProgress("running", `repair-pass-${repairAttempts}`, []);
          logLine(`Repair pass #${repairAttempts} fixing ${lastVerif.scorecard.blockers.length} blocker(s)...`);
          const repPrompt = buildResearchRepairPrompt(slug, prefix, repairAttempts, lastVerif.scorecard.blockers, lastVerif.diagnostics);
          await invokeStage("repair", repairAttempts, repPrompt);
          lastVerif = runVerifier();
          logLine(`Post-repair #${repairAttempts} scorecard: ${lastVerif.scorecard.score}/100 (passed=${lastVerif.scorecard.passed})`);
        }
      }
      if (lastVerif.scorecard.passed && criticEnabled) {
        {
          saveProgress("running", "adversarial-critic", []);
          logLine("Phase 3/3: Running adversarial critic & depth refinement pass...");
          const m = lastVerif.metrics;
          const mSummary = `sources=${m.sourceCount}, publishers=${m.distinctPublishers}, closedObs=${m.closedObligations}, liveProbes=${m.liveProbeCount}, candidates=${m.candidateCount}, caveats=${m.caveatCount}`;
          const criticPrompt = buildAdversarialCriticPrompt(slug, prefix, lead.url, lastVerif.scorecard.score, mSummary);
          await invokeStage("critic", 1, criticPrompt);
          criticApplied = true;
          lastVerif = runVerifier();
          logLine(`Post-critic scorecard: ${lastVerif.scorecard.score}/100 (passed=${lastVerif.scorecard.passed})`);
          if (!(lastVerif.scorecard.passed)) {
            {
              repairAttempts += 1;
              logLine("Running post-critic repair pass to restore 100% gate pass...");
              const postCritPrompt = buildResearchRepairPrompt(slug, prefix, repairAttempts, lastVerif.scorecard.blockers, lastVerif.diagnostics);
              await invokeStage("repair", repairAttempts, postCritPrompt);
              lastVerif = runVerifier();
            }
          }
        }
      }
    }
  } catch (execErr) {
    errMsg = String(execErr);
  }
  for (const genFile of ["research/model.json", "research/explorer.html", "research/page-check.json"]) {
    if (existsSync(join(wtDir, genFile))) {
      rmSync(join(wtDir, genFile), { "force": true });
    }
  }
  const passed = lastVerif.scorecard.passed;
  try {
    {
      const stRes = gitExec(wtDir, ["status", "--porcelain", "-uall"]);
      if (stRes.ok && ((stRes.stdout.trim()).length > 0)) {
        {
          gitExec(wtDir, ["add", "-A"]);
          const cMsg = passed ? `docs(research): autonomous deep research for ${slug} (${lastVerif.scorecard.score}/100)` : `wip(research): partial autonomous research for ${slug} (${lastVerif.scorecard.score}/100)`;
          const cRes = gitExec(wtDir, ["commit", "--no-verify", "-m", cMsg]);
          if (!(passed) && cRes.ok) {
            wipSaved = true;
          }
        }
      }
      const diffRes = gitExec(wtDir, ["diff", "--name-only", "HEAD~1..HEAD"]);
      if (diffRes.ok) {
        changedFiles = ((diffRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0));
      }
    }
  } catch (commitErr) {
    commitErr;
  }
  gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
  rmSync(wtDir, { "force": true, "recursive": true });
  const ledgerPath = options.ledgerPath ?? defaultResearchLedgerPath(repoRoot);
  const costCents = Math.max(0, Math.round((totalCostUsd * 100)));
  try {
    recordResearchLedgerEntry(ledgerPath, { branchName, "channel": (lead.channel ?? "inbox"), costCents, dateCompact, "domain": lead.domain, "id": runId, "level": lead.level, "outcome": (passed ? "promote_to_deep_dive" : "discard_branch"), "promoted": passed, "tokens": totalTokens, "weekKey": isoWeekKeyFromDateCompact(dateCompact) });
  } catch (ledgErr) {
    ledgErr;
  }
  if (!(passed) && (errMsg === undefined)) {
    errMsg = lastVerif.scorecard.blockers.join("; ");
  }
  const finalRep = saveProgress((passed ? "passed" : "failed"), (passed ? "staged-for-hitl-review" : "gates-failed"), changedFiles);
  updateInboxLeadStatus(repoRoot, lead.id, (passed ? "staged" : "failed"), branchName, runId, lastVerif.scorecard.score);
  logLine(`Finished ${runId}: status=${finalRep.status} score=${finalRep.scorecard.score}/100 branch=${branchName}`);
  return finalRep;
};
