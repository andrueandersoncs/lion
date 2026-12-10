/**
 * Branch-isolated scheduled nonstop research runner and ranked digest generator combining research/charter.json, MAP-Elites frontier, demand-pull health queries, and per-level isolated yield calibration with explicit bun run merge-main HITL governance.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  assertQuarantinedToolBoundary,
  runQuarantinedAgent,
} from "@lionlang/agent/headless";
import {
  type AgentModelProvider,
  buildConstrainedLionProgramSchema,
  type ConstrainedLionProgramSchemaResult,
} from "@lionlang/agent/models";
import type { ModelAdapter } from "@lionlang/agent/runtime";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  type AgentRunnerKind,
  DEFAULT_WORKER_MODEL,
  resolveRunnerKind,
} from "./agent-runner.ts";
import { gitEnvForCwd } from "./git-env.ts";
import { shouldCollectQueryStats } from "./profiler-autofix-kernel.ts";
import {
  formatQueryStatsDiagnostics,
  type QueryStatsDiagnostic,
  runQueryWithOptionalStats,
} from "./query-stats-diagnostics.ts";
import { assertKnownFlags, readArguments, table } from "./report.ts";
import {
  executeAutonomousResearchLead,
  parseRelatedUrlsText,
  pickNextEligibleInboxLead,
  sortEligibleInboxLeads,
} from "./research-execute.ts";
import { readMergedResearchInboxRecords } from "./research-execute-helpers.ts";
import {
  computeExploreQuota,
  computeFrontierPriority,
  isExplorationCandidate,
  nicheKey,
  selectFrontierBatch,
} from "./research-frontier-kernel.ts";
import {
  defaultResearchLedgerPath,
  isoWeekKeyFromDateCompact,
  loadResearchLedger,
  readResearchLedgerSnapshot,
  recordResearchLedgerEntry,
} from "./research-ledger.ts";
import {
  loadResearchRoadmap,
  promoteRoadmapCandidatesToQueue,
} from "./research-promote.ts";
import {
  collectDemandPullSignals,
  type DemandPullReport,
} from "./research-pull.ts";
import {
  assertBranchIsolatedSafety,
  classifyEmptyResearchTick,
  computeCharterYieldCooldownMs,
  evaluateRunnerCycleAllowance,
  formatAutoBranchName,
  resolveEffectiveResearchAllowance,
  resolvePlannedResearchSlots,
} from "./research-runner-kernel.ts";
import {
  harvestDiscoveryChannels,
  loadFrontierLocalData,
  type ScoutLead,
} from "./research-scout.ts";
import {
  classifyTriageOutcome,
  evaluateAntiSlopGate,
} from "./research-triage-kernel.ts";
import {
  collectResearchYieldReport,
  type ResearchYieldReport,
} from "./research-yield.ts";
import {
  computeLevelIsolatedScore,
  computeLevelMinSlots,
} from "./research-yield-kernel.ts";
import { REPOSITORY } from "./sources.ts";

export interface ResearchCharterBudget {
  readonly circuitBreakerCooldownMin?: number | undefined;
  readonly circuitBreakerMinPromotions: number;
  readonly circuitBreakerWindow: number;
  readonly dailyMaxCents?: number | undefined;
  readonly perRunMaxCents?: number | undefined;
  readonly tier1TriageCostCents?: number | undefined;
  readonly tier2DeepDiveCostCents?: number | undefined;
  readonly weeklyMaxCents?: number | undefined;
}

export interface ResearchCharterSchedule {
  readonly branchPrefix: string;
  readonly digestDir: string;
  readonly mergeCommand: string;
  readonly minExplorePct: number;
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
  readonly outcome: string;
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

export interface QuarantinedResearchExtractOptions {
  readonly allowedTools?: readonly string[] | undefined;
  readonly constrainedLionSchema?: boolean | undefined;
  readonly modelAdapter?: ModelAdapter | undefined;
  readonly modelId?: string | undefined;
  readonly nonce?: string | undefined;
  readonly policyViolations?: number | undefined;
  readonly primarySourceCount?: number | undefined;
  readonly provider?: AgentModelProvider | undefined;
  readonly repoRoot?: string | undefined;
  readonly reportProseOk?: boolean | undefined;
  readonly sourceId: string;
  readonly sourcesDir: string;
  readonly sourceText: string;
  readonly unexaminedAdoptions?: number | undefined;
  readonly unquotedCount?: number | undefined;
  readonly url: string;
}

export interface QuarantinedResearchExtractResult {
  readonly acceptedClaims: readonly Record<string, unknown>[];
  readonly antiSlopDecision: "discard_branch" | "stage_branch";
  readonly constrainedSchema?: ConstrainedLionProgramSchemaResult | undefined;
  readonly envelopeNonce: string;
  readonly ok: boolean;
  readonly quarantined: true;
  readonly rawReply: string;
  readonly rejectedClaims: readonly {
    readonly id: string;
    readonly reason: string;
  }[];
  readonly toolCalls: readonly string[];
}

export interface RunnerCliOptions {
  readonly allStage1: boolean;
  readonly autoLand: boolean;
  readonly branchName: string | undefined;
  readonly cadence: "daily" | "weekly";
  readonly candidateIds: readonly string[];
  readonly channel: string | undefined;
  readonly channels: readonly string[];
  readonly checkGitStaleness: boolean;
  readonly command:
    | "digest"
    | "execute"
    | "ledger"
    | "plan"
    | "promote"
    | "pull"
    | "quarantined-extract"
    | "record"
    | "roadmap"
    | "stage"
    | "yield";
  readonly constrainedSchema?: boolean | undefined;
  readonly costCents: number;
  readonly deepReview: boolean;
  readonly domain: string | undefined;
  readonly dryRun: boolean;
  readonly id: string | undefined;
  readonly json: boolean;
  readonly leadId: string | undefined;
  readonly ledgerPath: string | undefined;
  readonly level: string | undefined;
  readonly limit: number;
  readonly model: string | undefined;
  readonly notes: string | undefined;
  readonly outcome: string | undefined;
  readonly printTimeout: string | undefined;
  readonly promoted: boolean;
  readonly relatedUrls: readonly string[];
  readonly reviewerModel: string | undefined;
  readonly runId: string | undefined;
  readonly runner: AgentRunnerKind | undefined;
  readonly slots: number;
  readonly slowThresholdMs?: number | undefined;
  readonly spentTodayCents: number | undefined;
  readonly spentWeekCents: number | undefined;
  readonly stats?: boolean | undefined;
  readonly storePath: string | undefined;
  readonly url: string | undefined;
  readonly writeDigest: string | undefined;
}

export const RUNNER_VALUE_OPTIONS: readonly string[] = [
  "branch",
  "cadence",
  "candidate",
  "channel",
  "channels",
  "cost-cents",
  "domain",
  "id",
  "lead-id",
  "ledger",
  "level",
  "limit",
  "model",
  "notes",
  "outcome",
  "print-timeout",
  "related",
  "reviewer-model",
  "run",
  "runner",
  "slots",
  "slow-ms",
  "spent-today-cents",
  "spent-week-cents",
  "store",
  "url",
  "write-digest",
];

export const RUNNER_KNOWN_FLAGS: readonly string[] = [
  "all-stage1",
  "branch",
  "cadence",
  "candidate",
  "channel",
  "channels",
  "constrained-schema",
  "cost-cents",
  "deep-review",
  "domain",
  "dry-run",
  "id",
  "json",
  "lead-id",
  "ledger",
  "level",
  "limit",
  "model",
  "no-auto-land",
  "no-deep-review",
  "no-git-stale",
  "notes",
  "outcome",
  "print-timeout",
  "promoted",
  "related",
  "reviewer-model",
  "run",
  "runner",
  "slots",
  "slow-ms",
  "spent-today-cents",
  "spent-week-cents",
  "stats",
  "store",
  "url",
  "write-digest",
];

export const SLUG_SANITIZE_RE: RegExp = /[^a-z0-9-]+/g;

export const EDGE_DASH_RE: RegExp = /^-+|-+$/g;

/** Normalizes a candidate id into a lowercase hyphenated branch slug. */
export const sanitizeSlug = (raw: string): string => {
  const s = raw
    .toLowerCase()
    .replace(SLUG_SANITIZE_RE, "-")
    .replace(EDGE_DASH_RE, "");
  return s.length === 0 ? "lead" : s.slice(0, 48);
};

/** Returns the current UTC date formatted as YYYYMMDD. */
export const todayCompactUtc = (): string => {
  const iso = new Date().toISOString();
  return iso.slice(0, 10).replaceAll("-", "");
};

/** Loads and validates research/charter.json, failing closed if allowAutoMergeToMain is non-boolean or schedule.branchPrefix escapes research/auto/. */
export const loadResearchCharter = (
  repoRoot: string = REPOSITORY
): ResearchCharter => {
  const charterPath = join(repoRoot, "research/charter.json");
  if (!existsSync(charterPath)) {
    throw new Error(`Missing research charter: ${charterPath}`);
  }
  const charter = JSON.parse(
    readFileSync(charterPath, "utf8")
  ) as ResearchCharter;
  if (typeof charter.allowAutoMergeToMain !== "boolean") {
    throw new Error(
      "Charter violation: allowAutoMergeToMain MUST be a boolean."
    );
  }
  if (!charter.schedule.branchPrefix.startsWith("research/auto/")) {
    throw new Error(
      "Charter violation: schedule.branchPrefix MUST start with research/auto/."
    );
  }
  return charter;
};

/** Parses CLI arguments for bun run research-runner with strict flag validation. */
export const parseRunnerArgs = (argv: readonly string[]): RunnerCliOptions => {
  const args = readArguments(argv, RUNNER_VALUE_OPTIONS);
  assertKnownFlags("research-runner", args, RUNNER_KNOWN_FLAGS);
  const rawInputCmd = args.rest[0] || "digest";
  const rawCmd = rawInputCmd === "run" ? "execute" : rawInputCmd;
  if (
    rawCmd !== "plan" &&
    rawCmd !== "digest" &&
    rawCmd !== "execute" &&
    rawCmd !== "pull" &&
    rawCmd !== "yield" &&
    rawCmd !== "stage" &&
    rawCmd !== "ledger" &&
    rawCmd !== "record" &&
    rawCmd !== "roadmap" &&
    rawCmd !== "promote" &&
    rawCmd !== "quarantined-extract"
  ) {
    throw new Error(
      `Unknown research-runner command "${rawCmd}". Expected: execute (or run) | plan | digest | pull | yield | ledger | record | roadmap | promote | quarantined-extract`
    );
  }
  const rawCadence = args.option("cadence") || "daily";
  if (rawCadence !== "daily" && rawCadence !== "weekly") {
    throw new Error(
      `Invalid --cadence "${rawCadence}". Expected: daily | weekly`
    );
  }
  const chOpt = args.option("channels");
  const channels = chOpt
    ? chOpt
        .split(",")
        .map((s: string) => s.trim())
        .filter((s: string) => s.length > 0)
    : [];
  const candOpt = args.option("candidate");
  const candidateIds = candOpt
    ? candOpt
        .split(",")
        .map((s: string) => s.trim())
        .filter((s: string) => s.length > 0)
    : [];
  const slotsOpt = args.option("slots");
  const slowMsOpt = args.option("slow-ms");
  const limitOpt = args.option("limit");
  const costOpt = args.option("cost-cents");
  const spentTodayOpt = args.option("spent-today-cents");
  const spentWeekOpt = args.option("spent-week-cents");
  const runnerOpt = args.option("runner");
  const relOpt = args.option("related");
  const relatedUrls = relOpt ? parseRelatedUrlsText(relOpt) : [];
  return {
    allStage1: args.flag("all-stage1"),
    autoLand: !args.flag("no-auto-land"),
    branchName: args.option("branch"),
    cadence: rawCadence as "daily" | "weekly",
    candidateIds,
    channel: args.option("channel"),
    channels,
    checkGitStaleness: !args.flag("no-git-stale"),
    command: rawCmd as
      | "digest"
      | "execute"
      | "ledger"
      | "plan"
      | "promote"
      | "pull"
      | "quarantined-extract"
      | "record"
      | "roadmap"
      | "stage"
      | "yield",
    constrainedSchema: args.flag("constrained-schema"),
    costCents: costOpt ? Number(costOpt) : 0,
    deepReview: !args.flag("no-deep-review"),
    domain: args.option("domain"),
    dryRun: args.flag("dry-run"),
    id: args.option("id"),
    json: args.flag("json"),
    leadId: args.option("lead-id"),
    ledgerPath: args.option("ledger"),
    level: args.option("level"),
    limit: limitOpt ? Number(limitOpt) : 10,
    model: args.option("model"),
    notes: args.option("notes"),
    outcome: args.option("outcome"),
    printTimeout: args.option("print-timeout"),
    promoted: args.flag("promoted"),
    relatedUrls,
    reviewerModel: args.option("reviewer-model"),
    runId: args.option("run"),
    runner: runnerOpt ? resolveRunnerKind(runnerOpt) : undefined,
    slots: slotsOpt ? Number(slotsOpt) : 3,
    slowThresholdMs: slowMsOpt ? Number(slowMsOpt) : undefined,
    spentTodayCents: spentTodayOpt ? Number(spentTodayOpt) : undefined,
    spentWeekCents: spentWeekOpt ? Number(spentWeekOpt) : undefined,
    stats: args.flag("stats"),
    storePath: args.option("store"),
    url: args.option("url"),
    writeDigest: args.option("write-digest"),
  };
};

/** Plans a branch-isolated nonstop research cycle combining charter constraints, MAP-Elites frontier leads, Lion demand-pull health signals, and per-level isolated yield calibration. */
export const planScheduledResearchCycle = async (
  options: ScheduledCycleOptions = {}
): Promise<ScheduledCycleResult> => {
  const repoRoot = options.repoRoot || REPOSITORY;
  const cadence = options.cadence || "daily";
  const dateCompact = options.dateCompact || todayCompactUtc();
  const charter = loadResearchCharter(repoRoot);
  const local = loadFrontierLocalData(repoRoot);
  const explored = local.status.exploredNicheKeys;
  const pullReport = collectDemandPullSignals({
    checkGitStaleness: options.checkGitStaleness !== false,
    exploredNicheKeys: explored,
    repoRoot,
  });
  const yieldReport = collectResearchYieldReport(repoRoot);
  const ledgerPath = options.ledgerPath || defaultResearchLedgerPath(repoRoot);
  const ledgerSnap = readResearchLedgerSnapshot(
    ledgerPath,
    dateCompact,
    charter.budget.circuitBreakerWindow
  );
  const spentToday =
    options.spentTodayCents === undefined
      ? ledgerSnap.spentTodayCents
      : options.spentTodayCents;
  const spentWeek =
    options.spentWeekCents === undefined
      ? ledgerSnap.spentWeekCents
      : options.spentWeekCents;
  const recentPromotions =
    options.recentPromotions === undefined
      ? ledgerSnap.recentPromotions
      : options.recentPromotions;
  const rawAllowance = evaluateRunnerCycleAllowance(
    charter.budget.tier2DeepDiveCostCents ?? 0,
    charter.budget.perRunMaxCents ?? 0,
    spentToday,
    charter.budget.dailyMaxCents ?? 0,
    spentWeek,
    charter.budget.weeklyMaxCents ?? 0,
    recentPromotions,
    charter.budget.circuitBreakerWindow,
    charter.budget.circuitBreakerMinPromotions
  );
  const yieldCooldownMs = computeCharterYieldCooldownMs(
    charter.budget.circuitBreakerCooldownMin ?? -1
  );
  const effectiveLastEntryAtMs =
    options.recentPromotions === undefined ? ledgerSnap.lastEntryAtMs : 0;
  const allowance = resolveEffectiveResearchAllowance(
    rawAllowance,
    effectiveLastEntryAtMs,
    Date.now(),
    yieldCooldownMs
  );
  const budgetOk = allowance === "allow";
  const requestedSlots =
    options.requestedSlots ?? (cadence === "weekly" ? 10 : 3);
  const slotsCap = resolvePlannedResearchSlots(requestedSlots, budgetOk);
  const combined = local.leads.slice() as ScoutLead[];
  if (charter.channels.demandPullEnabled) {
    for (const p of pullReport.leads) {
      combined.push({
        channel: p.channel,
        domain: p.domain,
        id: p.id,
        isInbox: false,
        level: p.level,
        leverageScore: p.leverageScore,
        noveltyScore: p.noveltyScore,
        outOfModelMass: p.outOfModelMass,
        published: dateCompact,
        summary: p.detail,
        title: p.title,
        url: p.url,
      });
    }
  }
  if (options.includeLiveHarvest) {
    const harvest = await harvestDiscoveryChannels({
      channels:
        options.channels && options.channels.length > 0
          ? options.channels
          : charter.channels.enabled,
      dryRun: options.dryRun === true,
      limitPerChannel:
        options.limitPerChannel || charter.channels.limitPerChannel,
      repoRoot,
    });
    for (const h of harvest.leads) {
      combined.push(h);
    }
  }
  const seenIds = new Set<string>();
  const uniqueLeads = [] as ScoutLead[];
  for (const lead of combined) {
    if (seenIds.has(lead.id)) {
      continue;
    }
    seenIds.add(lead.id);
    uniqueLeads.push(lead);
  }
  const exploreQuota = computeExploreQuota(
    slotsCap,
    charter.schedule.minExplorePct
  );
  const selectedIds = selectFrontierBatch(
    uniqueLeads,
    explored,
    slotsCap,
    charter.schedule.minExplorePct
  );
  const byId = new Map<string, ScoutLead>();
  const levelAvail = new Map<string, number>();
  const levelSelected = new Map<string, number>();
  for (const l of uniqueLeads) {
    byId.set(l.id, l);
    levelAvail.set(l.level, (levelAvail.get(l.level) || 0) + 1);
  }
  const plannedRuns = [] as PlannedResearchRun[];
  for (const sid of selectedIds) {
    const lead = byId.get(sid);
    if (lead === undefined) {
      continue;
    }
    const uncovered = !explored.includes(nicheKey(lead.domain, lead.level));
    const isExplore = isExplorationCandidate(lead, explored);
    const basePriority = computeFrontierPriority(
      lead.isInbox,
      uncovered,
      lead.noveltyScore,
      lead.leverageScore,
      lead.outOfModelMass
    );
    const domWeight = charter.domainWeights[lead.domain] || 1;
    const weightedBase = Math.round(basePriority * domWeight);
    const lvlYield = yieldReport.levelYieldMap[lead.level] || 5000;
    const poolCfg = charter.levelPools[lead.level];
    const minSharePct = poolCfg ? poolCfg.minWeeklySharePct : 0;
    const availInLevel = levelAvail.get(lead.level) || 0;
    const minSlots = computeLevelMinSlots(slotsCap, minSharePct, availInLevel);
    const selectedInLevel = levelSelected.get(lead.level) || 0;
    const belowLevelFloor = uncovered || selectedInLevel < minSlots;
    levelSelected.set(lead.level, selectedInLevel + 1);
    const calibrated = computeLevelIsolatedScore(
      weightedBase,
      lvlYield,
      belowLevelFloor
    );
    const branch = formatAutoBranchName(dateCompact, sanitizeSlug(lead.id));
    if (!assertBranchIsolatedSafety(branch, charter.allowAutoMergeToMain)) {
      throw new Error(`Unsafe target branch rejected: ${branch}`);
    }
    plannedRuns.push({
      branchName: branch,
      calibratedPriority: calibrated,
      channel: lead.channel,
      domain: lead.domain,
      id: lead.id,
      isExploration: isExplore,
      level: lead.level,
      outcome: classifyTriageOutcome(
        "pass_to_tier1",
        lead.noveltyScore,
        lead.leverageScore,
        uncovered,
        lead.outOfModelMass,
        lead.isInbox
      ),
      title: lead.title,
      url: lead.url,
    });
  }
  plannedRuns.sort((a: PlannedResearchRun, b: PlannedResearchRun) => {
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
  });
  return {
    allowance,
    cadence,
    charter,
    dateCompact,
    exploreQuota,
    ledgerPath,
    plannedRuns,
    pullReport,
    slotsCap,
    spentTodayCents: spentToday,
    spentWeekCents: spentWeek,
    yieldReport,
  };
};

/** Fail-closed Tier-2 anti-slop gate evaluating verbatim quotes, unquoted counts, report prose grounding, policy violations, unexamined adoptions, and primary source minimums before staging any research branch. */
export const evaluateResearchAntiSlopStaging = (
  quotesVerified: boolean,
  unquotedCount: number,
  reportProseOk: boolean,
  policyViolations: number,
  unexaminedAdoptions: number,
  primarySourceCount: number
): "discard_branch" | "stage_branch" =>
  evaluateAntiSlopGate(
    quotesVerified,
    unquotedCount,
    reportProseOk,
    policyViolations,
    unexaminedAdoptions,
    primarySourceCount
  );

const parseQuarantinedClaimsJson = (
  rawReply: string
): readonly Record<string, unknown>[] => {
  const trimmed = rawReply.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  const slice =
    firstBrace >= 0 &&
    lastBrace > firstBrace &&
    (firstBracket < 0 || firstBrace < firstBracket)
      ? trimmed.slice(firstBrace, lastBrace + 1)
      : firstBracket >= 0 && lastBracket > firstBracket
        ? trimmed.slice(firstBracket, lastBracket + 1)
        : trimmed;
  try {
    const parsed = JSON.parse(slice);
    if (Array.isArray(parsed)) {
      return parsed as readonly Record<string, unknown>[];
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      Array.isArray((parsed as Record<string, unknown>).claims)
    ) {
      return (parsed as Record<string, unknown>).claims as readonly Record<
        string,
        unknown
      >[];
    }
    return [];
  } catch (parseErr) {
    return [];
  }
};

/** Executes zero-tool quarantined @lionlang/agent claim extraction over untrusted external source text spotlighted by skills/lion-research/scripts/quarantined-reader.mjs, validates verbatim quotes, and enforces fail-closed evaluateAntiSlopGate. */
export const runQuarantinedResearchExtraction = async (
  options: QuarantinedResearchExtractOptions
): Promise<QuarantinedResearchExtractResult> => {
  const requestedTools = options.allowedTools ?? [];
  assertQuarantinedToolBoundary(requestedTools);
  const constrainedSchema = buildConstrainedLionProgramSchema({
    enabled: options.constrainedLionSchema === true,
    mode: "query",
    provider: options.provider ?? "agy",
  });
  const root = options.repoRoot ?? REPOSITORY;
  const readerPath = join(
    root,
    "skills/lion-research/scripts/quarantined-reader.mjs"
  );
  const readerMod = (await import(pathToFileURL(readerPath).href)) as {
    readonly assertQuarantinedCapabilities: (tools?: readonly string[]) => {
      readonly grantedCount: number;
      readonly ok: boolean;
    };
    readonly spotlightUntrustedText: (
      sourceId: string,
      url: string,
      text: string,
      nonce?: string
    ) => {
      readonly envelope: string;
      readonly nonce: string;
      readonly policy: string;
    };
    readonly validateQuarantinedClaims: (
      claims: readonly Record<string, unknown>[],
      sourcesDir: string
    ) => {
      readonly accepted: readonly Record<string, unknown>[];
      readonly ok: boolean;
      readonly rejected: readonly {
        readonly id: string;
        readonly reason: string;
      }[];
    };
  };
  readerMod.assertQuarantinedCapabilities(requestedTools);
  const spotlighted = readerMod.spotlightUntrustedText(
    options.sourceId,
    options.url,
    options.sourceText,
    options.nonce
  );
  const extractionPrompt = `Extract structured plain-data research claims with exact verbatim quotes from the spotlighted untrusted source below.\nReturn ONLY a JSON array of objects: [{"id":"c1","source":"${options.sourceId}","quote":"<verbatim substring>","says":{"has":true}}].\n\n${spotlighted.envelope}`;
  const agentRes = await runQuarantinedAgent({
    allowedTools: requestedTools,
    ...(options.modelAdapter === undefined
      ? {}
      : { modelAdapter: options.modelAdapter }),
    ...(options.modelId === undefined ? {} : { modelId: options.modelId }),
    prompt: extractionPrompt,
  });
  const extracted = parseQuarantinedClaimsJson(agentRes.finalText);
  const validation = readerMod.validateQuarantinedClaims(
    extracted,
    options.sourcesDir
  );
  const quotesVerified =
    agentRes.ok &&
    agentRes.toolCalls.length === 0 &&
    validation.ok &&
    validation.accepted.length > 0;
  const antiSlopDecision = evaluateAntiSlopGate(
    quotesVerified,
    options.unquotedCount ?? 0,
    options.reportProseOk ?? true,
    options.policyViolations ?? 0,
    options.unexaminedAdoptions ?? 0,
    options.primarySourceCount ?? 1
  );
  return {
    acceptedClaims: validation.accepted,
    antiSlopDecision,
    constrainedSchema,
    envelopeNonce: spotlighted.nonce,
    ok: antiSlopDecision === "stage_branch",
    quarantined: true,
    rawReply: agentRes.finalText,
    rejectedClaims: validation.rejected,
    toolCalls: agentRes.toolCalls,
  };
};

/** @deprecated Legacy digest-only branch staging helper kept for backward compatibility. Prefer `bun run research-runner execute [--no-auto-land]` (or `executeAutonomousResearchLead` with `autoLand: false`), which enforces all 12 quality gates and auto-lands passing runs onto `main`. */
export const stageIsolatedResearchBranch = (
  repoRoot: string,
  branchName: string,
  digestMarkdown: string,
  charter: ResearchCharter,
  dryRun = true
): StageBranchResult => {
  if (!assertBranchIsolatedSafety(branchName, charter.allowAutoMergeToMain)) {
    throw new Error(`Refused to stage unsafe branch: ${branchName}`);
  }
  const slug = sanitizeSlug(branchName.slice("research/auto/".length));
  const worktreePath = join(repoRoot, ".cache/research-worktrees", slug);
  const digestRel = join(charter.schedule.digestDir, `${slug}.md`);
  const digestPath = join(worktreePath, digestRel);
  if (dryRun) {
    return {
      branchName,
      digestPath,
      dryRun: true,
      mergeCommand: charter.schedule.mergeCommand,
      staged: false,
      worktreePath,
    };
  }
  mkdirSync(dirname(worktreePath), { recursive: true });
  const addRes = spawnSync(
    "git",
    ["worktree", "add", "-B", branchName, worktreePath, "HEAD"],
    { cwd: repoRoot, encoding: "utf8", env: gitEnvForCwd(repoRoot) }
  );
  if (addRes.status !== 0) {
    throw new Error(
      `git worktree add failed: ${addRes.stderr || addRes.stdout || "unknown error"}`
    );
  }
  mkdirSync(dirname(digestPath), { recursive: true });
  writeFileSync(digestPath, digestMarkdown, "utf8");
  return {
    branchName,
    digestPath,
    dryRun: false,
    mergeCommand: charter.schedule.mergeCommand,
    staged: true,
    worktreePath,
  };
};

/** Renders a concise ranked Markdown morning/weekly digest with demand-pull signals, level-isolated yield tables, staged branch names, and explicit bun run merge-main approval instructions. */
export const renderRankedDigestMarkdown = (
  result: ScheduledCycleResult
): string => {
  const lines = [] as string[];
  lines.push(
    `# Lion Nonstop Research Digest (${result.cadence} — ${result.dateCompact})`
  );
  lines.push("");
  lines.push(
    `- **Governance:** \`${result.charter.mode}\` (\`allowAutoMergeToMain = ${result.charter.allowAutoMergeToMain ? "true`; 12/12-gate verified branches auto-land via `" : "false`; manual `"}${result.charter.schedule.mergeCommand}\` required)`
  );
  lines.push(
    `- **Allowance & Circuit Breaker:** \`${result.allowance}\` (uncapped: zero USD or daily/weekly deep-dive caps; yield circuit breaker active)`
  );
  lines.push(
    `- **Scheduled Deep Dives:** ${result.plannedRuns.length} planned (cap: ${result.slotsCap}, explore quota >= ${result.exploreQuota})`
  );
  lines.push("");
  lines.push("## Ranked Deep-Dive Queue (Branch-Isolated)");
  lines.push("");
  lines.push("| ID | Domain | Level | Mode | Score | Target Branch | Title |");
  lines.push("|---|---|---|---|---:|---|---|");
  for (const run of result.plannedRuns) {
    lines.push(
      `| \`${run.id}\` | \`${run.domain}\` | \`${run.level}\` | ${run.isExploration ? "explore" : "exploit"} | ${run.calibratedPriority} | \`${run.branchName}\` | ${run.title} |`
    );
  }
  lines.push("");
  lines.push("## Demand-Pull Health Signals (Lion Self-Feedback)");
  lines.push("");
  const ps = result.pullReport.summary;
  lines.push(
    `- Capability gaps: **${ps.capabilityGaps}** | Open friction lessons: **${ps.openFrictionLessons}** | High-friction areas: **${ps.frictionAreas}** | Stale probe sources: **${ps.staleProbeSources}** | Improvement signals: **${ps.improvementSignals}**`
  );
  for (const pl of result.pullReport.leads.slice(0, 5)) {
    lines.push(
      `  - \`[${pl.domain} / ${pl.level}]\` (priority ${pl.priority}): ${pl.title}`
    );
  }
  lines.push("");
  lines.push("## Per-Level Isolated Yield Calibration");
  lines.push("");
  lines.push(
    "| Abstraction Level | Evaluated | Adopted | Shipped | Laplace Yield (bps) |"
  );
  lines.push("|---|---:|---:|---:|---:|");
  for (const lvl of result.yieldReport.byLevel) {
    lines.push(
      `| \`${lvl.level}\` | ${lvl.totalEvaluated} | ${lvl.totalAdopted} | ${lvl.totalShipped} | ${lvl.laplaceYieldBps} |`
    );
  }
  lines.push("");
  lines.push("## Human Approval & Merge");
  lines.push("");
  lines.push(
    `Inspect any staged \`research/auto/*\` branch (\`report.md\`, \`explorer.html\`, caveats, and probes) and merge only after approval with \`${result.charter.schedule.mergeCommand}\`.`
  );
  return `${lines.join("\n")}${"\n"}`;
};

/** Formats a truthful diagnostic when research-runner execute receives zero planned runs, distinguishing charter budget/circuit-breaker allowance blocks from an actually empty inbox/frontier. */
export const formatNoPlannedResearchLeadError = (
  allowance: string,
  spentTodayCents: number,
  spentWeekCents: number,
  slotsCap: number
): string => {
  return allowance === "allow"
    ? "No eligible research lead found in inbox or frontier."
    : `Research cycle skipped by charter allowance (${allowance}): spentToday=${spentTodayCents}c, spentWeek=${spentWeekCents}c, slotsCap=${slotsCap}.`;
};

/** Runs an opt-in Lion query(..., { stats: true }) diagnostic over live research roadmap rows to surface slow-query latency and Cartesian-join warnings. */
export const collectResearchRoadmapQueryStats = (
  items: readonly {
    readonly candidateId: string;
    readonly magnitude: string;
    readonly runId: string;
    readonly stage: number;
  }[],
  slowThresholdMs = 25
): QueryStatsDiagnostic | undefined => {
  const db = new LogicDatabase();
  const facts = items.map((it) => [
    "res_roadmap",
    it.stage,
    ["quote", it.runId],
    ["quote", it.candidateId],
    ["quote", it.magnitude],
  ]);
  const setupProgram = [
    "begin",
    [
      "relation",
      "res_roadmap",
      ["stage", "run_id", "candidate_id", "magnitude"],
    ],
    ...(facts.length > 0 ? [["fact", ...facts]] : []),
  ];
  Effect.runSync(run(setupProgram as never, stdlib, { database: db }));
  const res = Effect.runSync(
    runQueryWithOptionalStats(
      db,
      ["res_roadmap", "?stage", "?run", "?cand", "?mag"],
      { label: "research:roadmap", slowThresholdMs, stats: true }
    )
  );
  return res.diagnostic;
};

/** Executes bun run research-runner (plan | digest | pull | yield | stage). */
export const runResearchRunnerCli = async (
  options: RunnerCliOptions
): Promise<void> => {
  if (options.command === "pull") {
    const pull = collectDemandPullSignals({
      checkGitStaleness: options.checkGitStaleness,
      repoRoot: REPOSITORY,
    });
    if (options.json) {
      console.log(JSON.stringify(pull, null, 2));
      return;
    }
    console.log(
      `Lion Demand-Pull Health Signals (${pull.leads.length} leads):`
    );
    console.log(
      table([
        ["ID", "Kind", "Domain", "Level", "Priority", "Title"],
        ...pull.leads.map((r: (typeof pull.leads)[number]) => [
          r.id,
          r.signalKind,
          r.domain,
          r.level,
          String(r.priority),
          r.title,
        ]),
      ])
    );
    return;
  }
  if (options.command === "yield") {
    const y = collectResearchYieldReport(REPOSITORY);
    if (options.json) {
      console.log(JSON.stringify(y, null, 2));
      return;
    }
    console.log(
      `Per-Level Isolated Yield Calibration (${y.totalRunsTracked} tracked runs):`
    );
    console.log(
      table([
        ["Level", "Evaluated", "Adopted", "Shipped", "Laplace Yield (bps)"],
        ...y.byLevel.map((r: (typeof y.byLevel)[number]) => [
          r.level,
          String(r.totalEvaluated),
          String(r.totalAdopted),
          String(r.totalShipped),
          String(r.laplaceYieldBps),
        ]),
      ])
    );
    return;
  }
  if (options.command === "roadmap") {
    const rm = loadResearchRoadmap(REPOSITORY, options.runId);
    const qDiag = shouldCollectQueryStats(options.stats === true)
      ? collectResearchRoadmapQueryStats(
          rm.items,
          options.slowThresholdMs ?? 25
        )
      : undefined;
    if (options.json) {
      const payload = qDiag === undefined ? rm : { ...rm, queryStats: [qDiag] };
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(
      `Lion Research Adoption Roadmap (${rm.totalOpen} open to_build candidates):`
    );
    console.log(
      table([
        ["Stage", "Run", "Candidate", "Mag", "Caveats", "Probes", "Task ID"],
        ...rm.items.map((r: (typeof rm.items)[number]) => [
          String(r.stage),
          r.runId,
          r.candidateId,
          r.magnitude,
          String(r.caveats.length),
          String(r.liveProbeIds.length),
          r.taskId,
        ]),
      ])
    );
    if (qDiag !== undefined) {
      process.stdout.write(`\n${formatQueryStatsDiagnostics([qDiag], false)}`);
    }
    return;
  }
  if (options.command === "promote") {
    const pr = await promoteRoadmapCandidatesToQueue({
      allStage1: options.allStage1,
      candidateIds: options.candidateIds,
      dryRun: options.dryRun,
      repoRoot: REPOSITORY,
      runId: options.runId,
      storePath: options.storePath,
    });
    if (options.json) {
      console.log(JSON.stringify(pr, null, 2));
      return;
    }
    console.log(
      `Promoted ${pr.enqueuedCount} research candidate(s) into CALM work queue (skipped ${pr.skippedCount}, dryRun=${pr.dryRun}) at ${pr.storePath}`
    );
    console.log(
      table([
        ["Task ID", "Run", "Mag", "Blocked By", "Status"],
        ...pr.results.map((r: (typeof pr.results)[number]) => [
          r.taskId,
          r.runId,
          r.magnitude,
          r.blockedBy.join(","),
          r.status,
        ]),
      ])
    );
    return;
  }
  if (options.command === "ledger") {
    const lp = options.ledgerPath || defaultResearchLedgerPath(REPOSITORY);
    const entries = loadResearchLedger(lp);
    const snap = readResearchLedgerSnapshot(lp, todayCompactUtc(), 3);
    if (options.json) {
      console.log(JSON.stringify(snap, null, 2));
      return;
    }
    console.log(
      `Research Ledger (${entries.length} entries) — today: ${snap.spentTodayCents}c, week (${snap.weekKey}): ${snap.spentWeekCents}c, recent promotions: [${snap.recentPromotions.join(",")}]`
    );
    return;
  }
  if (options.command === "record") {
    const lp = options.ledgerPath || defaultResearchLedgerPath(REPOSITORY);
    const dc = todayCompactUtc();
    const ridOpt = options.id;
    if (ridOpt === undefined || ridOpt.length === 0) {
      throw new Error("research-runner record requires --id <lead-id>");
    }
    const rid = ridOpt;
    const updated = recordResearchLedgerEntry(lp, {
      branchName: options.branchName || "",
      channel: options.channel || "manual",
      costCents: options.costCents,
      dateCompact: dc,
      domain: options.domain || "pl_compilers",
      id: rid,
      level: options.level || "system",
      outcome:
        options.outcome ||
        (options.promoted ? "promote_to_deep_dive" : "discard_branch"),
      promoted: options.promoted,
      weekKey: isoWeekKeyFromDateCompact(dc),
    });
    console.log(
      JSON.stringify(
        { entries: updated.length, ledgerPath: lp, recordedId: rid },
        null,
        2
      )
    );
    return;
  }
  if (options.command === "quarantined-extract") {
    const sid = options.id ?? "";
    if (sid.length === 0) {
      throw new Error(
        "research-runner quarantined-extract requires --id <source-id>"
      );
    }
    const sourcesDir =
      options.storePath || join(REPOSITORY, "research/sources");
    const sourceFile = join(sourcesDir, `${sid}.txt`);
    if (!existsSync(sourceFile)) {
      throw new Error(
        `Missing saved source file for quarantined extraction: ${sourceFile}`
      );
    }
    const qRes = await runQuarantinedResearchExtraction({
      constrainedLionSchema: options.constrainedSchema === true,
      modelId: options.model,
      repoRoot: REPOSITORY,
      sourceId: sid,
      sourcesDir,
      sourceText: readFileSync(sourceFile, "utf8"),
      url: options.url ?? `file://${sourceFile}`,
    });
    if (!qRes.ok) {
      process.exitCode = 1;
    }
    console.log(JSON.stringify(qRes, null, 2));
    return;
  }
  if (options.command === "execute") {
    const charter = loadResearchCharter(REPOSITORY);
    const dc = todayCompactUtc();
    let targetUrl: string = options.url ?? "";
    let targetLeadId: string = options.leadId ?? "";
    let targetTitle = "";
    let targetDomain: string | undefined = options.domain;
    let targetLevel: string | undefined = options.level;
    let targetNotes: string = options.notes ?? "";
    let targetRelated: readonly string[] = options.relatedUrls;
    let targetExistingBranch = "";
    let targetRetryCount = 0;
    const inboxItems =
      targetUrl.length === 0 ? readMergedResearchInboxRecords(REPOSITORY) : [];
    if (targetUrl.length === 0 && inboxItems.length > 0) {
      try {
        const picked =
          targetLeadId.length > 0
            ? inboxItems.find(
                (it: Record<string, unknown>) =>
                  String(it["id"] ?? "") === targetLeadId
              )
            : (pickNextEligibleInboxLead(inboxItems) ??
              sortEligibleInboxLeads(inboxItems)[0]);
        if (picked !== undefined) {
          targetExistingBranch = String(picked["branchName"] ?? "");
          targetRetryCount = Number(picked["retryCount"] ?? 0);
          targetUrl = String(picked["url"] ?? "");
          targetLeadId = String(picked["id"] ?? "inbox-lead");
          targetTitle = String(picked["title"] ?? "");
          if (targetDomain === undefined) {
            targetDomain = String(picked["domain"] ?? "");
          }
          if (targetLevel === undefined) {
            targetLevel = String(picked["level"] ?? "");
          }
          if (targetNotes.length === 0) {
            targetNotes = String(picked["notes"] ?? picked["note"] ?? "");
          }
          if (
            targetRelated.length === 0 &&
            Array.isArray(picked["relatedUrls"])
          ) {
            targetRelated = (picked["relatedUrls"] as unknown[]).map(
              (x: unknown) => String(x)
            );
          }
        }
      } catch (inboxReadErr) {
        undefined;
      }
    }
    if (targetUrl.length === 0) {
      const planned = await planScheduledResearchCycle({
        cadence: options.cadence,
        checkGitStaleness: options.checkGitStaleness,
        ledgerPath: options.ledgerPath,
        repoRoot: REPOSITORY,
        requestedSlots: 1,
      });
      const top = planned.plannedRuns[0];
      if (top === undefined) {
        const tickClass = classifyEmptyResearchTick(
          planned.allowance,
          planned.plannedRuns.length
        );
        const emptyMsg = formatNoPlannedResearchLeadError(
          planned.allowance,
          planned.spentTodayCents,
          planned.spentWeekCents,
          planned.slotsCap
        );
        if (tickClass !== "idle_exit_ok") {
          throw new Error(emptyMsg);
        }
        if (options.json) {
          console.log(
            JSON.stringify(
              {
                allowance: planned.allowance,
                idle: true,
                message: emptyMsg,
                ok: true,
                plannedRuns: 0,
                skipped: true,
              },
              null,
              2
            )
          );
        } else {
          console.log(`Research tick idle (exit 0): ${emptyMsg}`);
        }
        return;
      }
      targetUrl = top.url;
      targetLeadId = top.id;
      targetTitle = top.title;
      if (targetDomain === undefined) {
        targetDomain = top.domain;
      }
      if (targetLevel === undefined) {
        targetLevel = top.level;
      }
    }
    if (targetLeadId.length === 0) {
      targetLeadId = `url-${dc}`;
    }
    const execRep = await executeAutonomousResearchLead({
      autoLand: options.autoLand,
      charter,
      dateCompact: dc,
      deepReview: options.deepReview,
      domain: targetDomain,
      dryRun: options.dryRun,
      existingBranchName: targetExistingBranch,
      leadId: targetLeadId,
      ledgerPath: options.ledgerPath,
      level: targetLevel,
      model: options.model ?? DEFAULT_WORKER_MODEL,
      notes: targetNotes,
      printTimeout: options.printTimeout,
      relatedUrls: targetRelated,
      repoRoot: REPOSITORY,
      retryCount: targetRetryCount,
      reviewerModel: options.reviewerModel,
      runner: options.runner,
      storePath: options.storePath,
      title: targetTitle,
      url: targetUrl,
    });
    if (!execRep.ok && execRep.phase !== "retrying") {
      process.exitCode = 1;
    }
    if (options.json) {
      console.log(JSON.stringify(execRep, null, 2));
    } else {
      console.log(
        `Autonomous research run ${execRep.slug} (${execRep.branchName}): ok=${execRep.ok} phase=${execRep.phase ?? "unknown"} gates=${execRep.audit.scorecard.passedCount}/${execRep.audit.scorecard.totalCount}${execRep.merged ? ` | merged: ${(execRep.mergedSha ?? "main").slice(0, 8)}` : ` | merge: ${execRep.mergeCommand}`}`
      );
    }
    return;
  }
  const result = await planScheduledResearchCycle({
    cadence: options.cadence,
    channels: options.channels,
    checkGitStaleness: options.checkGitStaleness,
    dryRun: options.dryRun,
    includeLiveHarvest: options.channels.length > 0,
    ledgerPath: options.ledgerPath,
    limitPerChannel: options.limit,
    repoRoot: REPOSITORY,
    requestedSlots: options.slots,
    spentTodayCents: options.spentTodayCents,
    spentWeekCents: options.spentWeekCents,
  });
  const digest = renderRankedDigestMarkdown(result);
  if (options.writeDigest) {
    mkdirSync(dirname(options.writeDigest), { recursive: true });
    writeFileSync(options.writeDigest, digest, "utf8");
  }
  if (options.command === "stage") {
    console.warn(
      "[deprecated] `research-runner stage` only writes a digest stub; prefer `bun run research-runner execute [--no-auto-land]`."
    );
    const first = result.plannedRuns[0];
    if (first === undefined) {
      throw new Error("No planned deep-dive runs available to stage.");
    }
    const staged = stageIsolatedResearchBranch(
      REPOSITORY,
      first.branchName,
      digest,
      result.charter,
      options.dryRun
    );
    console.log(JSON.stringify(staged, null, 2));
    return;
  }
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(digest);
};
