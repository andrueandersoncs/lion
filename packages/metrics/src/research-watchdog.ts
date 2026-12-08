// Generated from specs/metrics/research-watchdog.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Autonomous research harvest-freshness scheduler adapter and fail-closed zombie research run watchdog with WIP checkpointing, orphan .cache/research-worktrees cleanup, and idempotent ledger spend accounting.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitExec } from "./hot-reload.ts";
import type { OpsInboxItem, OpsResearchBudget } from "./ops-snapshot-readers.ts";
import { classifyResearchRunLiveness, DEFAULT_HARVEST_FRESHNESS_MS, DEFAULT_ORPHAN_RESEARCH_WT_MIN_AGE_MS, DEFAULT_RESEARCH_STALE_TIMEOUT_MS, isInactiveResearchPhase, isResearchAllowanceAllowed, selectScheduledResearchAction, shouldPruneOrphanResearchWorktree, shouldRefreshResearchHarvest } from "./research-autonomy-kernel.ts";
import { pickNextEligibleInboxLead, sortEligibleInboxLeads } from "./research-execute-helpers.ts";
import { defaultResearchLedgerPath, isoWeekKeyFromDateCompact, loadResearchLedger, readResearchLedgerSnapshot, recordResearchLedgerEntry } from "./research-ledger.ts";
import { computeCharterYieldCooldownMs, evaluateRunnerCycleAllowance, resolveEffectiveResearchAllowance } from "./research-runner-kernel.ts";
import { estimateResearchRunCostCents } from "./research-quality-kernel.ts";
import { loadResearchCharter, todayCompactUtc } from "./research-runner.ts";
import { loadFrontierLocalData } from "./research-scout.ts";
import { resolveSharedResearchRunsDir } from "./research-self-review.ts";

export interface OpsResearchScheduleInput {
  readonly budget: OpsResearchBudget;
  readonly harvestAgeMsOverride?: number | undefined;
  readonly harvestFreshnessMs?: number | undefined;
  readonly inboxItems: readonly OpsInboxItem[];
  readonly nowMs?: number | undefined;
  readonly repoRoot: string;
  readonly researchModel: string;
  readonly researchRunner: string;
  readonly runningResearch: number;
  readonly storePath?: string | undefined;
  readonly uncoveredNiches: number;
}

export interface OpsScheduledResearchPlan {
  readonly allowance?: string | undefined;
  readonly args: readonly string[];
  readonly blockedReason?: string | undefined;
  readonly dailyDeepDiveCap: number;
  readonly dailyDeepDivesToday: number;
  readonly eligibleLeadCount: number;
  readonly harvestAgeMs: number;
  readonly kind: "none" | "research" | "scout";
  readonly leadId: string | undefined;
  readonly needsHarvest: boolean;
  readonly pendingInboxCount: number;
}

export interface ResearchWatchdogReport {
  readonly prunedWorktrees: readonly string[];
  readonly recordedLedgerCents: number;
  readonly recoveredRuns: readonly string[];
}

/** Reads .cache/research-scout/latest-harvest.json and returns its age in ms (-1 when absent/corrupt) plus cached lead count. */
export const readResearchHarvestAgeMs = (repoRoot: string, nowMs: number = Date.now()): { readonly cachedLeadCount: number; readonly harvestAgeMs: number } => {
  const harvestPath = join(repoRoot, ".cache/research-scout/latest-harvest.json");
  if (!(existsSync(harvestPath))) {
    return { "cachedLeadCount": 0, "harvestAgeMs": -1 };
  }
  try {
    {
      const raw = JSON.parse(readFileSync(harvestPath, "utf8")) as { readonly harvestedAt?: string; readonly leads?: readonly unknown[] };
      const leadsCount = Array.isArray(raw.leads) ? raw.leads.length : 0;
      const parsedMs = (typeof raw.harvestedAt) === "string" ? Date.parse(raw.harvestedAt) : -1;
      const mtimeMs = (statSync(harvestPath)).mtimeMs;
      const tsMs = Number.isFinite(parsedMs) && (parsedMs > 0) ? parsedMs : mtimeMs;
      const rawAge = nowMs - tsMs;
      return { "cachedLeadCount": leadsCount, "harvestAgeMs": (rawAge > 0 ? rawAge : 0) };
    }
  } catch (_err) {
    return { "cachedLeadCount": 0, "harvestAgeMs": -1 };
  }
};

/** Plans the next zero-click autonomous research spawn (none | scout | research) using harvest freshness, disjoint pending inbox leads (forwarding --lead-id), harvested + frontier eligible leads, and daily deep-dive count caps (zero USD spend caps). */
export const planOpsScheduledResearchAction = (options: OpsResearchScheduleInput): OpsScheduledResearchPlan => {
  const nowMs = options.nowMs ?? Date.now();
  const freshnessMs = options.harvestFreshnessMs ?? DEFAULT_HARVEST_FRESHNESS_MS;
  const pendingInbox = (sortEligibleInboxLeads(((options.inboxItems as unknown) as readonly Record<string, unknown>[])) as unknown) as readonly OpsInboxItem[];
  const pendingCount = pendingInbox.length;
  const readyPending = (pickNextEligibleInboxLead(((options.inboxItems as unknown) as readonly Record<string, unknown>[]), nowMs) as unknown) as OpsInboxItem | undefined;
  const harvestInfo = readResearchHarvestAgeMs(options.repoRoot, nowMs);
  const harvestAgeMs = options.harvestAgeMsOverride ?? harvestInfo.harvestAgeMs;
  let dailyDeepDiveCap: number = 2;
  const dateCompact = options.budget.dateCompact.length > 0 ? options.budget.dateCompact : todayCompactUtc();
  let dailyDeepDivesToday: number = 0;
  let allowance: string = options.budget.allowance ?? "allow";
  try {
    {
      const charter = loadResearchCharter(options.repoRoot);
      dailyDeepDiveCap = charter.schedule.dailyDeepDiveCap;
      const ledgerSnap = readResearchLedgerSnapshot(defaultResearchLedgerPath(options.repoRoot), dateCompact, charter.budget.circuitBreakerWindow);
      for (const e of ledgerSnap.entries) {
        if (e.dateCompact === dateCompact) {
          dailyDeepDivesToday += 1;
        }
      }
      const rawAllowance = evaluateRunnerCycleAllowance((charter.budget.tier2DeepDiveCostCents ?? 0), (charter.budget.perRunMaxCents ?? 0), ledgerSnap.spentTodayCents, (charter.budget.dailyMaxCents ?? 0), ledgerSnap.spentWeekCents, (charter.budget.weeklyMaxCents ?? 0), ledgerSnap.recentPromotions, charter.budget.circuitBreakerWindow, charter.budget.circuitBreakerMinPromotions);
      const yieldCooldownMs = computeCharterYieldCooldownMs((charter.budget.circuitBreakerCooldownMin ?? -1));
      allowance = resolveEffectiveResearchAllowance(rawAllowance, ledgerSnap.lastEntryAtMs, nowMs, yieldCooldownMs);
    }
  } catch (_chErr) {
    try {
      {
        const entries = loadResearchLedger(defaultResearchLedgerPath(options.repoRoot));
        for (const e of entries) {
          if (e.dateCompact === dateCompact) {
            dailyDeepDivesToday += 1;
          }
        }
      }
    } catch (_ledErr) {
      undefined;
    }
  }
  let eligibleLeadCount: number = pendingCount + harvestInfo.cachedLeadCount;
  try {
    {
      const local = loadFrontierLocalData(options.repoRoot);
      if (local.leads.length > eligibleLeadCount) {
        eligibleLeadCount = local.leads.length;
      }
    }
  } catch (_locErr) {
    undefined;
  }
  const needsHarvest = shouldRefreshResearchHarvest(pendingCount, options.uncoveredNiches, options.runningResearch, harvestAgeMs, freshnessMs);
  if (!(isResearchAllowanceAllowed(allowance))) {
    return { allowance, "args": [], "blockedReason": allowance, dailyDeepDiveCap, dailyDeepDivesToday, eligibleLeadCount, harvestAgeMs, "kind": "none", "leadId": undefined, needsHarvest, "pendingInboxCount": pendingCount };
  }
  const actionKind = selectScheduledResearchAction(pendingCount, options.uncoveredNiches, options.runningResearch, harvestAgeMs, freshnessMs, eligibleLeadCount, dailyDeepDivesToday, dailyDeepDiveCap);
  if (actionKind === "scout") {
    return { allowance, "args": ["run", "packages/metrics/research-scout.ts", "harvest", "--limit", "5"], dailyDeepDiveCap, dailyDeepDivesToday, eligibleLeadCount, harvestAgeMs, "kind": "scout", "leadId": undefined, needsHarvest, "pendingInboxCount": pendingCount };
  }
  if (actionKind === "execute") {
    {
      if ((pendingCount > 0) && (readyPending === undefined)) {
        return { allowance, "args": [], "blockedReason": "retry_backoff", dailyDeepDiveCap, dailyDeepDivesToday, eligibleLeadCount, harvestAgeMs, "kind": "none", "leadId": undefined, needsHarvest, "pendingInboxCount": pendingCount };
      }
      const firstPending = readyPending;
      const execArgs = ["run", "packages/metrics/research-runner.ts", "execute", "--runner", "lion", "--model", options.researchModel, "--print-timeout", "0s"];
      if (firstPending !== undefined) {
        execArgs.push("--lead-id", firstPending.id);
      }
      if ((options.storePath !== undefined) && (options.storePath.length > 0)) {
        execArgs.push("--store", options.storePath);
      }
      return { allowance, "args": execArgs, dailyDeepDiveCap, dailyDeepDivesToday, eligibleLeadCount, harvestAgeMs, "kind": "research", "leadId": (firstPending !== undefined ? firstPending.id : undefined), needsHarvest, "pendingInboxCount": pendingCount };
    }
  }
  return { allowance, "args": [], dailyDeepDiveCap, dailyDeepDivesToday, eligibleLeadCount, harvestAgeMs, "kind": "none", "leadId": undefined, needsHarvest, "pendingInboxCount": pendingCount };
};

/** Default OS PID liveness probe using process.kill(pid, 0) (treats EPERM as alive and ESRCH as dead). */
const defaultIsPidAlive = (pid: number): boolean => {
  if (pid <= 0) {
    return false;
  }
  try {
    {
      process.kill(pid, 0);
      return true;
    }
  } catch (err) {
    {
      const code = ((err as { readonly code?: string }))?.code;
      return code === "EPERM";
    }
  }
};

/** Transitions a matching running inbox entry back to retrying (never failed) when its owning research run is recovered as a zombie. */
const markZombieInboxRetrying = (repoRoot: string, leadId: string, branchName: string, url: string, nowIso: string): void => {
  const inboxPath = join(repoRoot, "research/inbox.json");
  if (!(existsSync(inboxPath))) {
    return;
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(inboxPath, "utf8")) as { readonly description?: string; readonly items?: readonly Record<string, unknown>[]; readonly version?: number };
      const items = parsed.items ?? [];
      let touched: boolean = false;
      const nextItems = items.map(((it: Record<string, unknown>) => {
  const st = String((it["status"] ?? ""));
  const same = ((leadId.length > 0) && (String((it["id"] ?? "")) === leadId)) || ((branchName.length > 0) && (String((it["branchName"] ?? "")) === branchName)) || ((url.length > 0) && (String((it["url"] ?? "")) === url));
  if (same && (st === "running")) {
    touched = true;
    const prevR = Number((it["retryCount"] ?? 0));
    const nextR = Number.isFinite(prevR) && (prevR > 0) ? (Math.floor(prevR) + 1) : 1;
    return { ...(it), "lastAttemptAt": nowIso, "lastError": "recovered-zombie-run", "retryCount": nextR, "status": "retrying" };
  }
  return it;
}));
      if (touched) {
        writeFileSync(inboxPath, `${JSON.stringify({ "description": (parsed.description ?? "Manual human drop-box for ad-hoc links, X threads, papers, repos, or UX ideas. Entries are harvested at top human priority by `bun run research-scout`."), "items": nextItems, "version": (parsed.version ?? 1) }, null, 2)}\n`, "utf8");
      }
    }
  } catch (_inbErr) {
    undefined;
  }
};

/** Fail-closed watchdog that detects crashed or stale active research runs, checkpoints WIP edits, removes orphaned .cache/research-worktrees checkouts, records spend idempotently in ledger.json, parks reports as retrying (never failed), and unlocks stuck running inbox leads back to retrying. */
export const reconcileZombieResearchRuns = (repoRoot: string, storePath: string | undefined = undefined, nowMs: number = Date.now(), isPidAliveFn: ((pid: number) => boolean) | undefined = undefined): ResearchWatchdogReport => {
  const checkAlive = isPidAliveFn ?? defaultIsPidAlive;
  const sharedDir = resolveSharedResearchRunsDir(repoRoot, storePath);
  const legacyDir = join(repoRoot, ".cache/research-runs");
  const dirs = sharedDir === legacyDir ? [sharedDir] : [sharedDir, legacyDir];
  const ledgerPath = defaultResearchLedgerPath(repoRoot);
  const recordedIds = new Set<string>();
  try {
    for (const le of loadResearchLedger(ledgerPath)) {
      recordedIds.add(le.id);
    }
  } catch (_lrErr) {
    undefined;
  }
  const aliveRunIds = new Set<string>();
  const seenRunIds = new Set<string>();
  const recoveredRuns = [] as string[];
  const prunedWorktrees = [] as string[];
  let recordedLedgerCents: number = 0;
  const nowIso = (new Date(nowMs)).toISOString();
  for (const dir of dirs) {
    {
      if (!(existsSync(dir))) {
        continue;
      }
      const files = (readdirSync(dir)).filter(((f: string) => f.endsWith(".json")));
      for (const f of files) {
        {
          const fullPath = join(dir, f);
          try {
            {
              const raw = JSON.parse(readFileSync(fullPath, "utf8")) as Record<string, unknown>;
              const runId = String((raw["id"] ?? f.slice(0, -5)));
              if (seenRunIds.has(runId)) {
                continue;
              }
              seenRunIds.add(runId);
              const phase = String((raw["phase"] ?? ""));
              const completedAt = String((raw["completedAt"] ?? ""));
              const isTerm = isInactiveResearchPhase(phase) || ((completedAt.length > 0) && (raw["ok"] === true));
              const ownerPid = Number((raw["pid"] ?? 0));
              const pidAlive = (ownerPid > 0) && checkAlive(ownerPid);
              const updStr = String((raw["updatedAt"] ?? (raw["startedAt"] ?? "")));
              const updParsed = updStr.length > 0 ? Date.parse(updStr) : 0;
              const mtimeMs = (statSync(fullPath)).mtimeMs;
              const tsMs = Number.isFinite(updParsed) && (updParsed > 0) ? updParsed : mtimeMs;
              const ageMs = Math.max(0, (nowMs - tsMs));
              const cls = classifyResearchRunLiveness(isTerm, ownerPid, pidAlive, ageMs, DEFAULT_RESEARCH_STALE_TIMEOUT_MS);
              if (cls === "alive") {
                {
                  aliveRunIds.add(runId);
                  continue;
                }
              }
              if (cls !== "zombie") {
                continue;
              }
              const slug = String((raw["slug"] ?? runId));
              const branchName = String((raw["branchName"] ?? ""));
              const leadId = String((raw["leadId"] ?? ""));
              const url = String((raw["url"] ?? ""));
              const domain = String((raw["domain"] ?? "pl_compilers"));
              const level = String((raw["level"] ?? "system"));
              const tokens = Number((raw["tokens"] ?? 0));
              const costUsd = Number((raw["costUsd"] ?? 0));
              const rawCostCents = Number((raw["costCents"] ?? 0));
              const estCents = rawCostCents > 0 ? Math.round(rawCostCents) : estimateResearchRunCostCents(costUsd, 0, 0, 0, tokens, 400);
              let wipSaved: boolean = raw["wipSaved"] === true;
              const wtDir = join(repoRoot, ".cache/research-worktrees", runId);
              if (existsSync(wtDir)) {
                {
                  const stRes = gitExec(wtDir, ["status", "--porcelain", "-uall"]);
                  if (stRes.ok && ((stRes.stdout.trim()).length > 0)) {
                    {
                      gitExec(wtDir, ["add", "-A"]);
                      const cRes = gitExec(wtDir, ["commit", "--no-verify", "-m", `wip(research): crash-recovered checkpoint for ${slug}`]);
                      if (cRes.ok) {
                        wipSaved = true;
                      }
                    }
                  }
                  gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
                  rmSync(wtDir, { "force": true, "recursive": true });
                  prunedWorktrees.push(runId);
                }
              }
              const alreadyRecorded = (raw["ledgerRecorded"] === true) || recordedIds.has(runId);
              const dateCompact = (runId.length >= 8) && (((runId.slice(0, 8)).replace(new RegExp("[^0-9]", "g"), "")).length === 8) ? runId.slice(0, 8) : todayCompactUtc();
              if (!(alreadyRecorded)) {
                try {
                  {
                    recordResearchLedgerEntry(ledgerPath, { branchName, "channel": "watchdog-recovered", "costCents": estCents, dateCompact, domain, "id": runId, level, "outcome": "wip_checkpoint", "promoted": false, tokens, "weekKey": isoWeekKeyFromDateCompact(dateCompact) }, 500);
                    recordedIds.add(runId);
                    recordedLedgerCents += estCents;
                  }
                } catch (_recErr) {
                  undefined;
                }
              }
              const errNote = `recovered-zombie-run (owner dead/stale in phase ${phase.length > 0 ? phase : "unknown"})`;
              const updated = { ...(raw), "completedAt": nowIso, "costCents": estCents, "error": errNote, "ledgerRecorded": true, "ok": false, "phase": "retrying", "updatedAt": nowIso, "verdictSummary": `Recovered zombie research run from phase ${phase.length > 0 ? phase : "unknown"} — checkpointed WIP for automatic retry`, wipSaved };
              mkdirSync(dir, { "recursive": true });
              writeFileSync(fullPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
              markZombieInboxRetrying(repoRoot, leadId, branchName, url, nowIso);
              recoveredRuns.push(runId);
            }
          } catch (_parseErr) {
            undefined;
          }
        }
      }
    }
  }
  const wtRoot = join(repoRoot, ".cache/research-worktrees");
  if (existsSync(wtRoot)) {
    try {
      for (const entry of readdirSync(wtRoot)) {
        {
          const wtPath = join(wtRoot, entry);
          const isManaged = (entry.length >= 10) && !(entry.includes("..")) && !(entry.includes("/")) && !(entry.includes(" "));
          const hasAlive = aliveRunIds.has(entry);
          const wtAgeMs = Math.max(0, (nowMs - (statSync(wtPath)).mtimeMs));
          if (shouldPruneOrphanResearchWorktree(isManaged, hasAlive, wtAgeMs, DEFAULT_ORPHAN_RESEARCH_WT_MIN_AGE_MS)) {
            {
              gitExec(repoRoot, ["worktree", "remove", "--force", wtPath]);
              rmSync(wtPath, { "force": true, "recursive": true });
              prunedWorktrees.push(entry);
            }
          }
        }
      }
    } catch (_wtErr) {
      undefined;
    }
  }
  return { prunedWorktrees, recordedLedgerCents, recoveredRuns };
};
