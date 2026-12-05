// Generated from specs/metrics/research-runner.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Branch-isolated scheduled nonstop research runner and ranked digest generator combining research/charter.json, MAP-Elites frontier, demand-pull health queries, and per-level isolated yield calibration with explicit bun run merge-main HITL governance.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type AgentRunnerKind, resolveRunnerKind } from "./agent-runner.ts";
import { gitEnvForCwd } from "./git-env.ts";
import { assertKnownFlags, readArguments, table } from "./report.ts";
import { DEFAULT_RESEARCH_MODEL, DEFAULT_RESEARCH_TIMEOUT, deriveSemanticLeadId, executeAutonomousResearchRun, parseRelatedUrlsText, type ResearchExecuteTarget } from "./research-execute.ts";
import { computeExploreQuota, computeFrontierPriority, isExplorationCandidate, nicheKey, selectFrontierBatch } from "./research-frontier-kernel.ts";
import { defaultResearchLedgerPath, isoWeekKeyFromDateCompact, loadResearchLedger, readResearchLedgerSnapshot, recordResearchLedgerEntry } from "./research-ledger.ts";
import { loadResearchRoadmap, promoteRoadmapCandidatesToQueue } from "./research-promote.ts";
import { collectDemandPullSignals, type DemandPullReport } from "./research-pull.ts";
import { assertBranchIsolatedSafety, clampDailyDeepDiveCap, evaluateRunnerCycleAllowance, formatAutoBranchName } from "./research-runner-kernel.ts";
import { harvestDiscoveryChannels, loadFrontierLocalData, type ScoutLead } from "./research-scout.ts";
import { classifyTriageOutcome } from "./research-triage-kernel.ts";
import { computeLevelIsolatedScore } from "./research-yield-kernel.ts";
import { collectResearchYieldReport, type ResearchYieldReport } from "./research-yield.ts";
import { REPOSITORY } from "./sources.ts";

export interface ResearchCharterBudget {
  readonly circuitBreakerMinPromotions: number;
  readonly circuitBreakerWindow: number;
  readonly dailyMaxCents: number;
  readonly perRunMaxCents: number;
  readonly tier1TriageCostCents: number;
  readonly tier2DeepDiveCostCents: number;
  readonly weeklyMaxCents: number;
}

export interface ResearchCharterSchedule {
  readonly branchPrefix: string;
  readonly dailyDeepDiveCap: number;
  readonly digestDir: string;
  readonly mergeCommand: string;
  readonly minExplorePct: number;
  readonly weeklyDeepDiveCap: number;
}

export interface ResearchCharterLevelPool {
  readonly isolatedPool: boolean;
  readonly minWeeklySharePct: number;
}

export interface ResearchCharter {
  readonly allowAutoMergeToMain: boolean;
  readonly autoPromoteToQueue?: boolean | undefined;
  readonly budget: ResearchCharterBudget;
  readonly channels: {
    readonly demandPullEnabled: boolean;
    readonly enabled: readonly string[];
    readonly limitPerChannel: number;
  };
  readonly domainWeights: Readonly<Record<string, number>>;
  readonly inboxPolicy: {
    readonly alwaysScreenFirst: boolean;
    readonly inboxPath: string;
    readonly overrideScoreBonus: number;
  };
  readonly levelPools: Readonly<Record<string, ResearchCharterLevelPool>>;
  readonly mode: string;
  readonly schedule: ResearchCharterSchedule;
  readonly version: number;
}

export interface PlannedResearchRun {
  readonly branchName: string;
  readonly calibratedPriority: number;
  readonly channel: string;
  readonly domain: string;
  readonly id: string;
  readonly isExploration: boolean;
  readonly level: string;
  readonly notes?: string | undefined;
  readonly outcome: string;
  readonly relatedUrls?: readonly string[] | undefined;
  readonly title: string;
  readonly url: string;
}

export interface ScheduledCycleOptions {
  readonly cadence?: "daily" | "weekly";
  readonly channels?: readonly string[];
  readonly checkGitStaleness?: boolean;
  readonly dateCompact?: string;
  readonly dryRun?: boolean;
  readonly includeLiveHarvest?: boolean;
  readonly ledgerPath?: string | undefined;
  readonly limitPerChannel?: number;
  readonly recentPromotions?: readonly number[] | undefined;
  readonly repoRoot?: string;
  readonly requestedSlots?: number;
  readonly spentTodayCents?: number | undefined;
  readonly spentWeekCents?: number | undefined;
}

export interface ScheduledCycleResult {
  readonly allowance: string;
  readonly cadence: "daily" | "weekly";
  readonly charter: ResearchCharter;
  readonly dateCompact: string;
  readonly exploreQuota: number;
  readonly ledgerPath: string;
  readonly plannedRuns: readonly PlannedResearchRun[];
  readonly pullReport: DemandPullReport;
  readonly slotsCap: number;
  readonly spentTodayCents: number;
  readonly spentWeekCents: number;
  readonly yieldReport: ResearchYieldReport;
}

export interface StageBranchResult {
  readonly branchName: string;
  readonly digestPath: string;
  readonly dryRun: boolean;
  readonly mergeCommand: string;
  readonly staged: boolean;
  readonly worktreePath: string;
}

export interface RunnerCliOptions {
  readonly allStage1: boolean;
  readonly branchName: string | undefined;
  readonly cadence: "daily" | "weekly";
  readonly candidateIds: readonly string[];
  readonly channel: string | undefined;
  readonly channels: readonly string[];
  readonly checkGitStaleness: boolean;
  readonly command: "digest" | "execute" | "ledger" | "plan" | "promote" | "pull" | "record" | "roadmap" | "stage" | "yield";
  readonly costCents: number;
  readonly customCmd: string | undefined;
  readonly domain: string | undefined;
  readonly dryRun: boolean;
  readonly id: string | undefined;
  readonly json: boolean;
  readonly leadId: string | undefined;
  readonly ledgerPath: string | undefined;
  readonly level: string | undefined;
  readonly limit: number;
  readonly maxRepairs: number;
  readonly model: string | undefined;
  readonly notes: string | undefined;
  readonly outcome: string | undefined;
  readonly printTimeout: string | undefined;
  readonly promoted: boolean;
  readonly relatedUrls: readonly string[];
  readonly runId: string | undefined;
  readonly runner: AgentRunnerKind;
  readonly slots: number;
  readonly spentTodayCents: number | undefined;
  readonly spentWeekCents: number | undefined;
  readonly storePath: string | undefined;
  readonly title: string | undefined;
  readonly url: string | undefined;
  readonly writeDigest: string | undefined;
}

export const RUNNER_VALUE_OPTIONS: readonly string[] = ["branch", "cadence", "candidate", "channel", "channels", "cmd", "cost-cents", "domain", "id", "lead", "ledger", "level", "limit", "max-repairs", "model", "notes", "outcome", "print-timeout", "related", "run", "runner", "slots", "spent-today-cents", "spent-week-cents", "store", "title", "url", "write-digest"];

export const RUNNER_KNOWN_FLAGS: readonly string[] = ["all-stage1", "branch", "cadence", "candidate", "channel", "channels", "cmd", "cost-cents", "domain", "dry-run", "id", "json", "lead", "ledger", "level", "limit", "max-repairs", "model", "no-git-stale", "notes", "outcome", "print-timeout", "promoted", "related", "run", "runner", "slots", "spent-today-cents", "spent-week-cents", "store", "title", "url", "write-digest"];

export const SLUG_SANITIZE_RE: RegExp = new RegExp("[^a-z0-9-]+", "g");

export const EDGE_DASH_RE: RegExp = new RegExp("^-+|-+$", "g");

/** Normalizes a candidate id into a lowercase hyphenated branch slug. */
export const sanitizeSlug = (raw: string): string => {
  const s = ((raw.toLowerCase()).replace(SLUG_SANITIZE_RE, "-")).replace(EDGE_DASH_RE, "");
  return s.length === 0 ? "lead" : s.slice(0, 48);
};

/** Returns the current UTC date formatted as YYYYMMDD. */
export const todayCompactUtc = (): string => {
  const iso = (new Date()).toISOString();
  return (iso.slice(0, 10)).replaceAll("-", "");
};

/** Loads and validates research/charter.json, failing closed if allowAutoMergeToMain is enabled. */
export const loadResearchCharter = (repoRoot: string = REPOSITORY): ResearchCharter => {
  const charterPath = join(repoRoot, "research/charter.json");
  if (!(existsSync(charterPath))) {
    throw new Error(`Missing research charter: ${charterPath}`);
  }
  const charter = JSON.parse(readFileSync(charterPath, "utf8")) as ResearchCharter;
  if (charter.allowAutoMergeToMain !== false) {
    throw new Error("Charter violation: allowAutoMergeToMain MUST remain false (HITL branch governance).");
  }
  if (!(charter.schedule.branchPrefix.startsWith("research/auto/"))) {
    throw new Error("Charter violation: schedule.branchPrefix MUST start with research/auto/.");
  }
  return charter;
};

/** Parses CLI arguments for bun run research-runner with strict flag validation. */
export const parseRunnerArgs = (argv: readonly string[]): RunnerCliOptions => {
  const args = readArguments(argv, RUNNER_VALUE_OPTIONS);
  assertKnownFlags("research-runner", args, RUNNER_KNOWN_FLAGS);
  const rawCmd = args.rest[0] || "digest";
  if ((rawCmd !== "plan") && (rawCmd !== "digest") && (rawCmd !== "execute") && (rawCmd !== "pull") && (rawCmd !== "yield") && (rawCmd !== "stage") && (rawCmd !== "ledger") && (rawCmd !== "record") && (rawCmd !== "roadmap") && (rawCmd !== "promote")) {
    throw new Error(`Unknown research-runner command "${rawCmd}". Expected: plan | digest | execute | pull | yield | stage | ledger | record | roadmap | promote`);
  }
  const rawCadence = args.option("cadence") || "daily";
  if ((rawCadence !== "daily") && (rawCadence !== "weekly")) {
    throw new Error(`Invalid --cadence "${rawCadence}". Expected: daily | weekly`);
  }
  const chOpt = args.option("channels");
  const channels = chOpt ? ((chOpt.split(",")).map(((s: string) => s.trim()))).filter(((s: string) => s.length > 0)) : [];
  const candOpt = args.option("candidate");
  const candidateIds = candOpt ? ((candOpt.split(",")).map(((s: string) => s.trim()))).filter(((s: string) => s.length > 0)) : [];
  const slotsOpt = args.option("slots");
  const limitOpt = args.option("limit");
  const costOpt = args.option("cost-cents");
  const spentTodayOpt = args.option("spent-today-cents");
  const spentWeekOpt = args.option("spent-week-cents");
  const repairsOpt = args.option("max-repairs");
  const relatedOpt = args.option("related");
  return { "allStage1": args.flag("all-stage1"), "branchName": args.option("branch"), "cadence": (rawCadence as "daily" | "weekly"), candidateIds, "channel": args.option("channel"), channels, "checkGitStaleness": !(args.flag("no-git-stale")), "command": (rawCmd as "digest" | "execute" | "ledger" | "plan" | "promote" | "pull" | "record" | "roadmap" | "stage" | "yield"), "costCents": (costOpt ? Number(costOpt) : 0), "customCmd": args.option("cmd"), "domain": args.option("domain"), "dryRun": args.flag("dry-run"), "id": args.option("id"), "json": args.flag("json"), "leadId": args.option("lead"), "ledgerPath": args.option("ledger"), "level": args.option("level"), "limit": (limitOpt ? Number(limitOpt) : 10), "maxRepairs": (repairsOpt ? Number(repairsOpt) : 2), "model": args.option("model"), "notes": args.option("notes"), "outcome": args.option("outcome"), "printTimeout": args.option("print-timeout"), "promoted": args.flag("promoted"), "relatedUrls": (relatedOpt ? parseRelatedUrlsText(relatedOpt) : []), "runId": args.option("run"), "runner": resolveRunnerKind(args.option("runner")), "slots": (slotsOpt ? Number(slotsOpt) : 3), "spentTodayCents": (spentTodayOpt ? Number(spentTodayOpt) : undefined), "spentWeekCents": (spentWeekOpt ? Number(spentWeekOpt) : undefined), "storePath": args.option("store"), "title": args.option("title"), "url": args.option("url"), "writeDigest": args.option("write-digest") };
};

/** Plans a branch-isolated nonstop research cycle combining charter constraints, MAP-Elites frontier leads, Lion demand-pull health signals, and per-level isolated yield calibration. */
export const planScheduledResearchCycle = async (options: ScheduledCycleOptions = {}): Promise<ScheduledCycleResult> => {
  const repoRoot = options.repoRoot || REPOSITORY;
  const cadence = options.cadence || "daily";
  const dateCompact = options.dateCompact || todayCompactUtc();
  const charter = loadResearchCharter(repoRoot);
  const local = loadFrontierLocalData(repoRoot);
  const explored = local.status.exploredNicheKeys;
  const pullReport = collectDemandPullSignals({ "checkGitStaleness": (options.checkGitStaleness !== false), "exploredNicheKeys": explored, repoRoot });
  const yieldReport = collectResearchYieldReport(repoRoot);
  const ledgerPath = options.ledgerPath || defaultResearchLedgerPath(repoRoot);
  const ledgerSnap = readResearchLedgerSnapshot(ledgerPath, dateCompact, charter.budget.circuitBreakerWindow);
  const spentToday = options.spentTodayCents !== undefined ? options.spentTodayCents : ledgerSnap.spentTodayCents;
  const spentWeek = options.spentWeekCents !== undefined ? options.spentWeekCents : ledgerSnap.spentWeekCents;
  const recentPromotions = options.recentPromotions !== undefined ? options.recentPromotions : ledgerSnap.recentPromotions;
  const allowance = evaluateRunnerCycleAllowance(charter.budget.tier2DeepDiveCostCents, charter.budget.perRunMaxCents, spentToday, charter.budget.dailyMaxCents, spentWeek, charter.budget.weeklyMaxCents, recentPromotions, charter.budget.circuitBreakerWindow, charter.budget.circuitBreakerMinPromotions);
  const budgetOk = allowance === "allow";
  const requestedSlots = options.requestedSlots || (cadence === "weekly" ? charter.schedule.weeklyDeepDiveCap : charter.schedule.dailyDeepDiveCap);
  const slotsCap = !(budgetOk) ? 0 : (cadence === "daily" ? clampDailyDeepDiveCap(requestedSlots, charter.schedule.dailyDeepDiveCap, budgetOk) : Math.max(0, Math.min(Math.floor(requestedSlots), charter.schedule.weeklyDeepDiveCap)));
  const combined = local.leads.slice() as ScoutLead[];
  if (charter.channels.demandPullEnabled) {
    {
      for (const p of pullReport.leads) {
        combined.push({ "channel": p.channel, "domain": p.domain, "id": p.id, "isInbox": false, "level": p.level, "leverageScore": p.leverageScore, "noveltyScore": p.noveltyScore, "outOfModelMass": p.outOfModelMass, "published": dateCompact, "summary": p.detail, "title": p.title, "url": p.url });
      }
    }
  }
  if (options.includeLiveHarvest) {
    {
      const harvest = await harvestDiscoveryChannels({ "channels": (options.channels && (options.channels.length > 0) ? options.channels : charter.channels.enabled), "dryRun": (options.dryRun === true), "limitPerChannel": (options.limitPerChannel || charter.channels.limitPerChannel), repoRoot });
      for (const h of harvest.leads) {
        combined.push(h);
      }
    }
  }
  const seenIds = new Set<string>();
  const uniqueLeads = [] as ScoutLead[];
  for (const lead of combined) {
    {
      if (seenIds.has(lead.id)) {
        continue;
      }
      seenIds.add(lead.id);
      uniqueLeads.push(lead);
    }
  }
  const exploreQuota = computeExploreQuota(slotsCap, charter.schedule.minExplorePct);
  const selectedIds = selectFrontierBatch(uniqueLeads, explored, slotsCap, charter.schedule.minExplorePct);
  const byId = new Map<string, ScoutLead>();
  for (const l of uniqueLeads) {
    byId.set(l.id, l);
  }
  const plannedRuns = [] as PlannedResearchRun[];
  for (const sid of selectedIds) {
    {
      const lead = byId.get(sid);
      if (lead === undefined) {
        continue;
      }
      const uncovered = !(explored.includes(nicheKey(lead.domain, lead.level)));
      const isExplore = isExplorationCandidate(lead, explored);
      const basePriority = computeFrontierPriority(lead.isInbox, uncovered, lead.noveltyScore, lead.leverageScore, lead.outOfModelMass);
      const domWeight = charter.domainWeights[lead.domain] || 1;
      const weightedBase = Math.round((basePriority * domWeight));
      const lvlYield = yieldReport.levelYieldMap[lead.level] || 5000;
      const calibrated = computeLevelIsolatedScore(weightedBase, lvlYield, uncovered);
      const branch = formatAutoBranchName(dateCompact, sanitizeSlug(lead.id));
      if (!(assertBranchIsolatedSafety(branch, charter.allowAutoMergeToMain))) {
        throw new Error(`Unsafe target branch rejected: ${branch}`);
      }
      plannedRuns.push({ "branchName": branch, "calibratedPriority": calibrated, "channel": lead.channel, "domain": lead.domain, "id": lead.id, "isExploration": isExplore, "level": lead.level, "notes": lead.summary, "outcome": classifyTriageOutcome("pass_to_tier1", lead.noveltyScore, lead.leverageScore, uncovered, lead.outOfModelMass, lead.isInbox), "relatedUrls": (lead.relatedUrls ?? []), "title": lead.title, "url": lead.url });
    }
  }
  plannedRuns.sort(((a: PlannedResearchRun, b: PlannedResearchRun) => {
  if (a.calibratedPriority !== b.calibratedPriority) {
    return b.calibratedPriority - a.calibratedPriority;
  }
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}));
  return { allowance, cadence, charter, dateCompact, exploreQuota, ledgerPath, plannedRuns, pullReport, slotsCap, "spentTodayCents": spentToday, "spentWeekCents": spentWeek, yieldReport };
};

/** Stages a research digest artifact inside an isolated research/auto/* worktree/branch (or dry-run plan) while mechanically refusing any auto-merge to main. */
export const stageIsolatedResearchBranch = (repoRoot: string, branchName: string, digestMarkdown: string, charter: ResearchCharter, dryRun: boolean = true): StageBranchResult => {
  if (!(assertBranchIsolatedSafety(branchName, charter.allowAutoMergeToMain))) {
    throw new Error(`Refused to stage unsafe branch: ${branchName}`);
  }
  const slug = sanitizeSlug(branchName.slice(("research/auto/").length));
  const worktreePath = join(repoRoot, ".cache/research-worktrees", slug);
  const digestRel = join(charter.schedule.digestDir, `${slug}.md`);
  const digestPath = join(worktreePath, digestRel);
  if (dryRun) {
    return { branchName, digestPath, "dryRun": true, "mergeCommand": charter.schedule.mergeCommand, "staged": false, worktreePath };
  }
  mkdirSync(dirname(worktreePath), { "recursive": true });
  const addRes = spawnSync("git", ["worktree", "add", "-B", branchName, worktreePath, "HEAD"], { "cwd": repoRoot, "encoding": "utf8", "env": gitEnvForCwd(repoRoot) });
  if (addRes.status !== 0) {
    throw new Error(`git worktree add failed: ${addRes.stderr || addRes.stdout || "unknown error"}`);
  }
  mkdirSync(dirname(digestPath), { "recursive": true });
  writeFileSync(digestPath, digestMarkdown, "utf8");
  return { branchName, digestPath, "dryRun": false, "mergeCommand": charter.schedule.mergeCommand, "staged": true, worktreePath };
};

/** Renders a concise ranked Markdown morning/weekly digest with demand-pull signals, level-isolated yield tables, staged branch names, and explicit bun run merge-main approval instructions. */
export const renderRankedDigestMarkdown = (result: ScheduledCycleResult): string => {
  const lines = [] as string[];
  lines.push(`# Lion Nonstop Research Digest (${result.cadence} — ${result.dateCompact})`);
  lines.push("");
  lines.push(`- **Governance:** \`${result.charter.mode}\` (\`allowAutoMergeToMain = false\`; human review + \`${result.charter.schedule.mergeCommand}\` required)`);
  lines.push(`- **Budget & Circuit Breaker:** \`${result.allowance}\` (today: ${result.spentTodayCents} / ${result.charter.budget.dailyMaxCents} cents; week: ${result.spentWeekCents} / ${result.charter.budget.weeklyMaxCents} cents)`);
  lines.push(`- **Scheduled Deep Dives:** ${result.plannedRuns.length} planned (cap: ${result.slotsCap}, explore quota >= ${result.exploreQuota})`);
  lines.push("");
  lines.push("## Ranked Deep-Dive Queue (Branch-Isolated)");
  lines.push("");
  lines.push("| ID | Domain | Level | Mode | Score | Target Branch | Title |");
  lines.push("|---|---|---|---|---:|---|---|");
  for (const run of result.plannedRuns) {
    lines.push(`| \`${run.id}\` | \`${run.domain}\` | \`${run.level}\` | ${run.isExploration ? "explore" : "exploit"} | ${run.calibratedPriority} | \`${run.branchName}\` | ${run.title} |`);
  }
  lines.push("");
  lines.push("## Demand-Pull Health Signals (Lion Self-Feedback)");
  lines.push("");
  const ps = result.pullReport.summary;
  lines.push(`- Capability gaps: **${ps.capabilityGaps}** | Open friction lessons: **${ps.openFrictionLessons}** | High-friction areas: **${ps.frictionAreas}** | Stale probe sources: **${ps.staleProbeSources}** | Improvement signals: **${ps.improvementSignals}**`);
  for (const pl of result.pullReport.leads.slice(0, 5)) {
    lines.push(`  - \`[${pl.domain} / ${pl.level}]\` (priority ${pl.priority}): ${pl.title}`);
  }
  lines.push("");
  lines.push("## Per-Level Isolated Yield Calibration");
  lines.push("");
  lines.push("| Abstraction Level | Evaluated | Adopted | Shipped | Laplace Yield (bps) |");
  lines.push("|---|---:|---:|---:|---:|");
  for (const lvl of result.yieldReport.byLevel) {
    lines.push(`| \`${lvl.level}\` | ${lvl.totalEvaluated} | ${lvl.totalAdopted} | ${lvl.totalShipped} | ${lvl.laplaceYieldBps} |`);
  }
  lines.push("");
  lines.push("## Human Approval & Merge");
  lines.push("");
  lines.push(`Inspect any staged \`research/auto/*\` branch (\`report.md\`, \`explorer.html\`, caveats, and probes) and merge only after approval with \`${result.charter.schedule.mergeCommand}\`.`);
  return `${lines.join("\n")}${"\n"}`;
};

/** Executes bun run research-runner (plan | digest | pull | yield | stage). */
export const runResearchRunnerCli = async (options: RunnerCliOptions): Promise<void> => {
  if (options.command === "pull") {
    {
      const pull = collectDemandPullSignals({ "checkGitStaleness": options.checkGitStaleness, "repoRoot": REPOSITORY });
      if (options.json) {
        {
          console.log(JSON.stringify(pull, null, 2));
          return;
        }
      }
      console.log(`Lion Demand-Pull Health Signals (${pull.leads.length} leads):`);
      console.log(table([["ID", "Kind", "Domain", "Level", "Priority", "Title"], ...(pull.leads.map(((r: typeof pull.leads[number]) => [r.id, r.signalKind, r.domain, r.level, String(r.priority), r.title])))]));
      return;
    }
  }
  if (options.command === "yield") {
    {
      const y = collectResearchYieldReport(REPOSITORY);
      if (options.json) {
        {
          console.log(JSON.stringify(y, null, 2));
          return;
        }
      }
      console.log(`Per-Level Isolated Yield Calibration (${y.totalRunsTracked} tracked runs):`);
      console.log(table([["Level", "Evaluated", "Adopted", "Shipped", "Laplace Yield (bps)"], ...(y.byLevel.map(((r: typeof y.byLevel[number]) => [r.level, String(r.totalEvaluated), String(r.totalAdopted), String(r.totalShipped), String(r.laplaceYieldBps)])))]));
      return;
    }
  }
  if (options.command === "roadmap") {
    {
      const rm = loadResearchRoadmap(REPOSITORY, options.runId);
      if (options.json) {
        {
          console.log(JSON.stringify(rm, null, 2));
          return;
        }
      }
      console.log(`Lion Research Adoption Roadmap (${rm.totalOpen} open to_build candidates):`);
      console.log(table([["Stage", "Run", "Candidate", "Mag", "Caveats", "Probes", "Task ID"], ...(rm.items.map(((r: typeof rm.items[number]) => [String(r.stage), r.runId, r.candidateId, r.magnitude, String(r.caveats.length), String(r.liveProbeIds.length), r.taskId])))]));
      return;
    }
  }
  if (options.command === "promote") {
    {
      const pr = await promoteRoadmapCandidatesToQueue({ "allStage1": options.allStage1, "candidateIds": options.candidateIds, "dryRun": options.dryRun, "repoRoot": REPOSITORY, "runId": options.runId, "storePath": options.storePath });
      if (options.json) {
        {
          console.log(JSON.stringify(pr, null, 2));
          return;
        }
      }
      console.log(`Promoted ${pr.enqueuedCount} research candidate(s) into CALM work queue (skipped ${pr.skippedCount}, dryRun=${pr.dryRun}) at ${pr.storePath}`);
      console.log(table([["Task ID", "Run", "Mag", "Blocked By", "Status"], ...(pr.results.map(((r: typeof pr.results[number]) => [r.taskId, r.runId, r.magnitude, r.blockedBy.join(","), r.status])))]));
      return;
    }
  }
  if (options.command === "ledger") {
    {
      const lp = options.ledgerPath || defaultResearchLedgerPath(REPOSITORY);
      const entries = loadResearchLedger(lp);
      const snap = readResearchLedgerSnapshot(lp, todayCompactUtc(), 3);
      if (options.json) {
        {
          console.log(JSON.stringify(snap, null, 2));
          return;
        }
      }
      console.log(`Research Ledger (${entries.length} entries) — today: ${snap.spentTodayCents}c, week (${snap.weekKey}): ${snap.spentWeekCents}c, recent promotions: [${snap.recentPromotions.join(",")}]`);
      return;
    }
  }
  if (options.command === "record") {
    {
      const lp = options.ledgerPath || defaultResearchLedgerPath(REPOSITORY);
      const dc = todayCompactUtc();
      const ridOpt = options.id;
      if ((ridOpt === undefined) || (ridOpt.length === 0)) {
        throw new Error("research-runner record requires --id <lead-id>");
      }
      const rid = ridOpt;
      const updated = recordResearchLedgerEntry(lp, { "branchName": (options.branchName || ""), "channel": (options.channel || "manual"), "costCents": options.costCents, "dateCompact": dc, "domain": (options.domain || "pl_compilers"), "id": rid, "level": (options.level || "system"), "outcome": (options.outcome || (options.promoted ? "promote_to_deep_dive" : "discard_branch")), "promoted": options.promoted, "weekKey": isoWeekKeyFromDateCompact(dc) });
      console.log(JSON.stringify({ "entries": updated.length, "ledgerPath": lp, "recordedId": rid }, null, 2));
      return;
    }
  }
  if (options.command === "execute") {
    {
      let execTarget: ResearchExecuteTarget | undefined = undefined;
      let inboxLeadId: string | undefined = options.leadId;
      if (options.leadId !== undefined) {
        {
          const inboxPath = join(REPOSITORY, "research/inbox.json");
          if (!(existsSync(inboxPath))) {
            throw new Error("Missing research/inbox.json");
          }
          const parsedInbox = JSON.parse(readFileSync(inboxPath, "utf8")) as { readonly items?: readonly Record<string, unknown>[] };
          const matched = ((parsedInbox.items ?? [])).find(((it: Record<string, unknown>) => String((it["id"] ?? "")) === options.leadId));
          if (matched === undefined) {
            throw new Error(`Inbox lead not found: ${options.leadId}`);
          }
          const mUrl = String((matched["url"] ?? ""));
          const mTitle = String((matched["title"] ?? mUrl));
          const mRel = Array.isArray(matched["relatedUrls"]) ? ((matched["relatedUrls"] as unknown[])).map(((x: unknown) => String(x))) : [];
          const mNotes = String(((matched["notes"] ?? matched["note"]) ?? ""));
          execTarget = { "channel": "inbox", "domain": String((matched["domain"] ?? "ai_agents_neurosymbolic")), "id": String((matched["id"] ?? deriveSemanticLeadId(mTitle, mUrl))), "level": String((matched["level"] ?? "paradigm")), "notes": mNotes, "relatedUrls": mRel, "title": mTitle, "url": mUrl };
        }
      }
      if ((execTarget === undefined) && (options.url !== undefined)) {
        {
          const u = options.url;
          const t = options.title ?? u;
          execTarget = { "channel": (options.channel || "manual"), "domain": (options.domain || "ai_agents_neurosymbolic"), "id": deriveSemanticLeadId(t, u), "level": (options.level || "paradigm"), "notes": (options.notes || ""), "relatedUrls": options.relatedUrls, "title": t, "url": u };
        }
      }
      if (execTarget === undefined) {
        {
          const planRes = await planScheduledResearchCycle({ "cadence": options.cadence, "channels": options.channels, "checkGitStaleness": options.checkGitStaleness, "dryRun": options.dryRun, "includeLiveHarvest": (options.channels.length > 0), "ledgerPath": options.ledgerPath, "limitPerChannel": options.limit, "repoRoot": REPOSITORY, "requestedSlots": 1, "spentTodayCents": options.spentTodayCents, "spentWeekCents": options.spentWeekCents });
          const topRun = planRes.plannedRuns[0];
          if (topRun === undefined) {
            throw new Error(`No planned research run available to execute (allowance=${planRes.allowance}).`);
          }
          inboxLeadId = topRun.channel === "inbox" ? topRun.id : undefined;
          execTarget = { "channel": topRun.channel, "domain": topRun.domain, "id": topRun.id, "level": topRun.level, "notes": (topRun.notes ?? ""), "relatedUrls": (topRun.relatedUrls ?? []), "title": topRun.title, "url": topRun.url };
        }
      }
      const execRep = await executeAutonomousResearchRun({ "customCmd": options.customCmd, "dryRun": options.dryRun, inboxLeadId, "ledgerPath": options.ledgerPath, "maxRepairs": options.maxRepairs, "model": (options.model ?? (options.runner === "claude" ? "sonnet" : DEFAULT_RESEARCH_MODEL)), "printTimeout": (options.printTimeout ?? DEFAULT_RESEARCH_TIMEOUT), "repoRoot": REPOSITORY, "runner": options.runner, "storePath": options.storePath, "target": execTarget });
      console.log(JSON.stringify({ "autoPromotedCount": (execRep.autoPromotedCount ?? 0), "branchName": execRep.branchName, "candidatesCount": execRep.candidates.length, "comprehensiveness": execRep.gate.comprehensivenessDetail, "costCents": execRep.costCents, "error": execRep.error, "gateDecision": execRep.gate.decision, "mergeCommand": execRep.mergeCommand, "ok": execRep.ok, "phase": execRep.phase, "promotedTaskIds": (execRep.promotedTaskIds ?? []), "repairAttempts": execRep.repairAttempts, "reportPath": execRep.reportPath, "runId": execRep.runId, "slug": execRep.slug, "status": execRep.status, "toBuildCount": execRep.toBuildCount, "tokens": execRep.tokens, "turns": execRep.turns }, null, 2));
      if (!(execRep.ok)) {
        process.exitCode = 1;
      }
      return;
    }
  }
  const result = await planScheduledResearchCycle({ "cadence": options.cadence, "channels": options.channels, "checkGitStaleness": options.checkGitStaleness, "dryRun": options.dryRun, "includeLiveHarvest": (options.channels.length > 0), "ledgerPath": options.ledgerPath, "limitPerChannel": options.limit, "repoRoot": REPOSITORY, "requestedSlots": options.slots, "spentTodayCents": options.spentTodayCents, "spentWeekCents": options.spentWeekCents });
  const digest = renderRankedDigestMarkdown(result);
  if (options.writeDigest) {
    {
      mkdirSync(dirname(options.writeDigest), { "recursive": true });
      writeFileSync(options.writeDigest, digest, "utf8");
    }
  }
  if (options.command === "stage") {
    {
      const first = result.plannedRuns[0];
      if (first === undefined) {
        throw new Error("No planned deep-dive runs available to stage.");
      }
      const staged = stageIsolatedResearchBranch(REPOSITORY, first.branchName, digest, result.charter, options.dryRun);
      console.log(JSON.stringify(staged, null, 2));
      return;
    }
  }
  if (options.json) {
    {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
  }
  console.log(digest);
};
