// Generated from specs/metrics/ops-snapshot.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Read-only unified Mission Control snapshot collector aggregating Lion's shared SQLite WAL work queue, worker run reports, MAP-Elites research frontier, spend ledger, inbox, roadmap, and local git branches without fencing active writers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { gitExec } from "./merge-queue-cli.ts";
import { type OpsTone, researchOutcomeTone } from "./ops-kernel.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { openSharedQueueSession, queryQueueStatus, type SharedQueueSessionHandle } from "./queue-cli.ts";
import { defaultResearchLedgerPath, readResearchLedgerSnapshot } from "./research-ledger.ts";
import { loadResearchRoadmap, type RoadmapCandidateItem } from "./research-promote.ts";
import { loadResearchCharter, todayCompactUtc } from "./research-runner.ts";
import { REPOSITORY } from "./sources.ts";
import { queryRows } from "./work-queue.ts";

export interface OpsTaskItem {
  readonly blockedBy: readonly string[];
  readonly createdAt: number;
  readonly hasExpiredLease: boolean;
  readonly id: string;
  readonly isBlocked: boolean;
  readonly isClaimable: boolean;
  readonly leaseAgent: string | undefined;
  readonly leaseEpoch: number | undefined;
  readonly magnitude: string;
  readonly status: string;
  readonly title: string;
}

export interface OpsScopeLockItem {
  readonly agentId: string;
  readonly mode: string;
  readonly pathPrefix: string;
  readonly taskId: string;
}

export interface OpsMergeItem {
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly status: string;
}

export interface OpsTelemetryItem {
  readonly afi: number;
  readonly agentId: string;
  readonly costUsd: number;
  readonly hfi: number;
  readonly magnitude: string;
  readonly passed: boolean;
  readonly runId: string;
  readonly tokens: number;
  readonly turns: number;
}

export interface OpsFrictionItem {
  readonly agentId: string;
  readonly category: string;
  readonly id: string;
  readonly source: string;
  readonly summary: string;
  readonly turn: number;
}

export interface OpsWorkerRunReport {
  readonly afi: number;
  readonly agentId: string;
  readonly blogUrls: readonly string[];
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly costUsd: number;
  readonly epoch: number;
  readonly error: string | undefined;
  readonly finalText: string;
  readonly id: string;
  readonly magnitude: string;
  readonly missingDeliverables: readonly string[];
  readonly ok: boolean;
  readonly resumedFromBranch: string | undefined;
  readonly taskId: string;
  readonly taskTitle: string | undefined;
  readonly tokens: number;
  readonly turns: number;
  readonly wipSaved: boolean;
}

export interface OpsManagedProcess {
  readonly command: string;
  readonly exitCode: number | null;
  readonly id: string;
  readonly kind: "digest" | "merge-queue" | "research" | "scout" | "worker";
  readonly logLines: readonly string[];
  readonly pid: number | undefined;
  readonly startedAt: string;
  readonly status: "exited" | "running" | "stopped";
}

export interface OpsInboxItem {
  readonly addedAt: string;
  readonly branchName?: string | undefined;
  readonly domain: string;
  readonly id: string;
  readonly level: string;
  readonly notes: string;
  readonly runSlug?: string | undefined;
  readonly status?: string | undefined;
  readonly title: string;
  readonly url: string;
}

export interface OpsResearchRunItem {
  readonly assumptions: readonly { readonly id: string; readonly statement: string; readonly status: string }[];
  readonly branchName: string;
  readonly candidates: readonly { readonly id: string; readonly title: string; readonly verdict: string }[];
  readonly closedObligations: number;
  readonly costCents: number;
  readonly costUsd: number;
  readonly deepReviewApplied: boolean;
  readonly domain: string;
  readonly durationSeconds: number;
  readonly error: string | undefined;
  readonly finishedAt: string | undefined;
  readonly formalProofCount: number;
  readonly hasExplorerHtml: boolean;
  readonly hasReportMd: boolean;
  readonly headSha: string | undefined;
  readonly id: string;
  readonly independentPublishers: number;
  readonly leadId: string;
  readonly level: string;
  readonly liveProbesCount: number;
  readonly missingGates: readonly string[];
  readonly model: string;
  readonly openObligations: number;
  readonly outcome: string;
  readonly outcomeTone: OpsTone;
  readonly phase: string;
  readonly policyOk: boolean;
  readonly quotesOk: boolean;
  readonly repairPasses: number;
  readonly replayOk: boolean;
  readonly reportCheckOk: boolean;
  readonly reportPreviewText: string;
  readonly runner: string;
  readonly slug: string;
  readonly startedAt: string;
  readonly title: string;
  readonly tokens: number;
  readonly turns: number;
  readonly unexaminedAdoptions: number;
  readonly url: string;
  readonly verdictSummary: string;
}

export interface OpsScoutLeadItem {
  readonly domain: string;
  readonly id: string;
  readonly level: string;
  readonly source: string;
  readonly title: string;
  readonly url: string;
}

export interface OpsFrontierMatrixRow {
  readonly counts: Readonly<Record<string, number>>;
  readonly domain: string;
  readonly total: number;
}

export interface OpsFrontierSummary {
  readonly coveredNiches: number;
  readonly domains: readonly string[];
  readonly levels: readonly string[];
  readonly rows: readonly OpsFrontierMatrixRow[];
  readonly totalNiches: number;
  readonly uncoveredNiches: number;
}

export interface OpsResearchBudget {
  readonly dailyCapCents: number;
  readonly dateCompact: string;
  readonly spentTodayCents: number;
  readonly spentWeekCents: number;
  readonly weeklyCapCents: number;
}

export interface OpsBranchSummary {
  readonly researchBranches: readonly string[];
  readonly workerBranches: readonly string[];
}

export interface OpsSnapshot {
  readonly branches: OpsBranchSummary;
  readonly budget: OpsResearchBudget;
  readonly claimableCount: number;
  readonly frictionEvents: readonly OpsFrictionItem[];
  readonly frontier: OpsFrontierSummary;
  readonly inboxItems: readonly OpsInboxItem[];
  readonly mergeItems: readonly OpsMergeItem[];
  readonly processes: readonly OpsManagedProcess[];
  readonly researchRuns: readonly OpsResearchRunItem[];
  readonly roadmap: readonly RoadmapCandidateItem[];
  readonly roadmapLoaded: boolean;
  readonly scopeLocks: readonly OpsScopeLockItem[];
  readonly scoutLeads: readonly OpsScoutLeadItem[];
  readonly storePath: string;
  readonly tasks: readonly OpsTaskItem[];
  readonly telemetry: readonly OpsTelemetryItem[];
  readonly updatedAt: string;
  readonly workerRuns: readonly OpsWorkerRunReport[];
}

const readWorkerRunReports = (repoRoot: string): readonly OpsWorkerRunReport[] => {
  const dir = join(repoRoot, ".cache/worker-runs");
  if (!(existsSync(dir))) {
    return [];
  }
  const files = ((readdirSync(dir)).filter(((f: string) => f.endsWith(".json")))).sort();
  const out = [] as OpsWorkerRunReport[];
  for (const f of (files.slice(-20)).reverse()) {
    try {
      {
        const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
        const tid = String((raw["taskId"] ?? f));
        const ep = Number((raw["epoch"] ?? 1));
        out.push({ "afi": Number((raw["afi"] ?? 0)), "agentId": String((raw["agentId"] ?? "worker")), "blogUrls": (Array.isArray(raw["blogUrls"]) ? ((raw["blogUrls"] as unknown[])).map(((x: unknown) => String(x))) : []), "branch": String((raw["branch"] ?? "")), "changedFiles": (Array.isArray(raw["changedFiles"]) ? ((raw["changedFiles"] as unknown[])).map(((x: unknown) => String(x))) : []), "costUsd": Number((raw["costUsd"] ?? 0)), "epoch": ep, "error": ((typeof raw["error"]) === "string" ? (raw["error"] as string) : undefined), "finalText": String((raw["finalText"] ?? "")), "id": `${tid}-e${ep}`, "magnitude": String((raw["magnitude"] ?? "S")), "missingDeliverables": (Array.isArray(raw["missingDeliverables"]) ? ((raw["missingDeliverables"] as unknown[])).map(((x: unknown) => String(x))) : []), "ok": (raw["ok"] === true), "resumedFromBranch": ((typeof raw["resumedFromBranch"]) === "string" ? (raw["resumedFromBranch"] as string) : undefined), "taskId": tid, "taskTitle": ((typeof raw["taskTitle"]) === "string" ? (raw["taskTitle"] as string) : undefined), "tokens": Number((raw["tokens"] ?? 0)), "turns": Number((raw["turns"] ?? 0)), "wipSaved": (raw["wipSaved"] === true) });
      }
    } catch (parseErr) {
      undefined;
    }
  }
  return out;
};

const readResearchRunReports = (repoRoot: string): readonly OpsResearchRunItem[] => {
  const dir = join(repoRoot, ".cache/research-runs");
  if (!(existsSync(dir))) {
    return [];
  }
  const files = ((readdirSync(dir)).filter(((f: string) => f.endsWith(".json")))).sort();
  const out = [] as OpsResearchRunItem[];
  for (const f of files.slice(-20)) {
    try {
      {
        const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
        const slug = String((raw["slug"] ?? f));
        const outcome = String((raw["outcome"] ?? "running"));
        const q = (raw["quality"] ?? {  }) as Record<string, unknown>;
        const repPath = join(dir, slug, "report.md");
        const expPath = join(dir, slug, "explorer.html");
        const repText = existsSync(repPath) ? (readFileSync(repPath, "utf8")).slice(0, 4000) : "";
        const rawCands = Array.isArray(q["candidates"]) ? (q["candidates"] as Record<string, unknown>[]) : [];
        const rawAssump = Array.isArray(q["assumptions"]) ? (q["assumptions"] as Record<string, unknown>[]) : [];
        out.push({ "assumptions": rawAssump.map(((a: Record<string, unknown>) => ({ "id": String((a["id"] ?? "")), "statement": String((a["statement"] ?? "")), "status": String((a["status"] ?? "confirmed")) }))), "branchName": String((raw["branchName"] ?? "")), "candidates": rawCands.map(((c: Record<string, unknown>) => ({ "id": String((c["id"] ?? "")), "title": String((c["title"] ?? "")), "verdict": String((c["verdict"] ?? "")) }))), "closedObligations": Number((q["closedObligations"] ?? 0)), "costCents": Number((raw["costCents"] ?? 0)), "costUsd": Number((raw["costUsd"] ?? 0)), "deepReviewApplied": (raw["deepReviewApplied"] === true), "domain": String((raw["domain"] ?? "")), "durationSeconds": Number((raw["durationSeconds"] ?? 0)), "error": ((typeof raw["error"]) === "string" ? (raw["error"] as string) : undefined), "finishedAt": ((typeof raw["finishedAt"]) === "string" ? (raw["finishedAt"] as string) : undefined), "formalProofCount": Number((q["formalProofCount"] ?? 0)), "hasExplorerHtml": existsSync(expPath), "hasReportMd": existsSync(repPath), "headSha": ((typeof raw["headSha"]) === "string" ? (raw["headSha"] as string) : undefined), "id": String((raw["id"] ?? slug)), "independentPublishers": Number((q["independentPublishers"] ?? 0)), "leadId": String((raw["leadId"] ?? slug)), "level": String((raw["level"] ?? "system")), "liveProbesCount": Number((q["liveProbesCount"] ?? 0)), "missingGates": (Array.isArray(q["missingGates"]) ? ((q["missingGates"] as unknown[])).map(((x: unknown) => String(x))) : []), "model": String((raw["model"] ?? "")), "openObligations": Number((q["openObligations"] ?? 0)), outcome, "outcomeTone": researchOutcomeTone(outcome), "phase": String((raw["phase"] ?? "")), "policyOk": (q["policyOk"] === true), "quotesOk": (q["quotesOk"] === true), "repairPasses": Number((raw["repairPasses"] ?? 0)), "replayOk": (q["replayOk"] === true), "reportCheckOk": (q["reportCheckOk"] === true), "reportPreviewText": repText, "runner": String((raw["runner"] ?? "agy")), slug, "startedAt": String((raw["startedAt"] ?? "")), "title": String((raw["title"] ?? slug)), "tokens": Number((raw["tokens"] ?? 0)), "turns": Number((raw["turns"] ?? 0)), "unexaminedAdoptions": Number((q["unexaminedAdoptions"] ?? 0)), "url": String((raw["url"] ?? "")), "verdictSummary": String((raw["verdictSummary"] ?? "")) });
      }
    } catch (rrErr) {
      undefined;
    }
  }
  out.sort(((a: OpsResearchRunItem, b: OpsResearchRunItem) => b.startedAt.localeCompare(a.startedAt)));
  return out;
};

/** Reads persisted harvested leads from .cache/research-scout/latest-harvest.json written by bun run research-scout harvest. */
export const readLatestScoutLeads = (repoRoot: string): readonly OpsScoutLeadItem[] => {
  const harvestPath = join(repoRoot, ".cache/research-scout/latest-harvest.json");
  if (!(existsSync(harvestPath))) {
    return [];
  }
  const out = [] as OpsScoutLeadItem[];
  try {
    {
      const parsed = JSON.parse(readFileSync(harvestPath, "utf8")) as { readonly leads?: readonly Record<string, unknown>[] };
      for (const raw of parsed.leads ?? []) {
        out.push({ "domain": String((raw["domain"] ?? "pl_compilers")), "id": String((raw["id"] ?? "lead")), "level": String((raw["level"] ?? "system")), "source": String((raw["channel"] ?? "scout")), "title": String((raw["title"] ?? "")), "url": String((raw["url"] ?? "")) });
      }
    }
  } catch (scoutErr) {
    undefined;
  }
  return out;
};

const readFrontierMatrix = (repoRoot: string): OpsFrontierSummary => {
  const taxPath = join(repoRoot, "research/frontier/taxonomy.json");
  const domains = [] as string[];
  const levels = [] as string[];
  const countsMap = new Map<string, number>();
  if (existsSync(taxPath)) {
    try {
      {
        const tax = JSON.parse(readFileSync(taxPath, "utf8")) as unknown[];
        for (const form of tax) {
          {
            if (!(Array.isArray(form)) || (form[0] !== "fact")) {
              continue;
            }
            for (const atom of form.slice(1)) {
              {
                if (!(Array.isArray(atom))) {
                  continue;
                }
                const rel = atom[0];
                if (rel === "research_domain") {
                  {
                    const d = String(atom[1]);
                    if (!(domains.includes(d))) {
                      domains.push(d);
                    }
                  }
                }
                if (rel === "abstraction_level") {
                  {
                    const lv = String(atom[1]);
                    if (!(levels.includes(lv))) {
                      levels.push(lv);
                    }
                  }
                }
                if (rel === "explored_run") {
                  {
                    const k = `${String(atom[2])}::${String(atom[3])}`;
                    countsMap.set(k, ((countsMap.get(k) ?? 0) + 1));
                  }
                }
              }
            }
          }
        }
      }
    } catch (taxErr) {
      undefined;
    }
  }
  const rows = [] as OpsFrontierMatrixRow[];
  let coveredNiches: number = 0;
  for (const d of domains) {
    {
      const counts = {  } as Record<string, number>;
      let total: number = 0;
      for (const lv of levels) {
        {
          const c = countsMap.get(`${d}::${lv}`) ?? 0;
          counts[lv] = c;
          total += c;
          if (c > 0) {
            coveredNiches += 1;
          }
        }
      }
      rows.push({ counts, "domain": d, total });
    }
  }
  const totalNiches = domains.length * levels.length;
  return { coveredNiches, domains, levels, rows, totalNiches, "uncoveredNiches": (totalNiches - coveredNiches) };
};

/** Reads research/inbox.json entries cleanly, returning an empty list when absent. */
export const readResearchInbox = (repoRoot: string): readonly OpsInboxItem[] => {
  const inboxPath = join(repoRoot, "research/inbox.json");
  if (!(existsSync(inboxPath))) {
    return [];
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(inboxPath, "utf8")) as { readonly items?: readonly Record<string, unknown>[] };
      const rawItems = parsed.items ?? [];
      const out = [] as OpsInboxItem[];
      let idx: number = 0;
      for (const item of rawItems) {
        {
          idx += 1;
          out.push({ "addedAt": String((item["addedAt"] ?? "")), "branchName": ((typeof item["branchName"]) === "string" ? (item["branchName"] as string) : undefined), "domain": String((item["domain"] ?? "pl_compilers")), "id": String((item["id"] ?? `inbox-${idx}`)), "level": String((item["level"] ?? "system")), "notes": String((item["notes"] ?? (item["note"] ?? ""))), "runSlug": ((typeof item["runSlug"]) === "string" ? (item["runSlug"] as string) : undefined), "status": String((item["status"] ?? "pending")), "title": String((item["title"] ?? item["url"])), "url": String((item["url"] ?? "")) });
        }
      }
      return out;
    }
  } catch (err) {
    return [];
  }
};

const readOpsBranches = (repoRoot: string): OpsBranchSummary => {
  const res = gitExec(repoRoot, ["branch", "--format=%(refname:short)"]);
  const researchBranches = [] as string[];
  const workerBranches = [] as string[];
  if (res.ok) {
    for (const line of res.stdout.split("\n")) {
      {
        const b = line.trim();
        if (b.startsWith("research/auto/")) {
          researchBranches.push(b);
        }
        if (b.startsWith("worker/")) {
          workerBranches.push(b);
        }
      }
    }
  }
  return { researchBranches, workerBranches };
};

const readResearchBudget = (repoRoot: string): OpsResearchBudget => {
  const dateCompact = todayCompactUtc();
  let dailyCapCents: number = 1200;
  let weeklyCapCents: number = 10_000;
  let spentTodayCents: number = 0;
  let spentWeekCents: number = 0;
  try {
    {
      const charter = loadResearchCharter(repoRoot);
      dailyCapCents = charter.budget.dailyMaxCents;
      weeklyCapCents = charter.budget.weeklyMaxCents;
      const snap = readResearchLedgerSnapshot(defaultResearchLedgerPath(repoRoot), dateCompact, charter.budget.circuitBreakerWindow);
      spentTodayCents = snap.spentTodayCents;
      spentWeekCents = snap.spentWeekCents;
    }
  } catch (budgetErr) {
    undefined;
  }
  return { dailyCapCents, dateCompact, spentTodayCents, spentWeekCents, weeklyCapCents };
};

/** Collects a complete read-only Mission Control snapshot of Lion's work queue, active leases, scope locks, telemetry, friction events, worker runs, MAP-Elites frontier, research budget, inbox, roadmap, branches, and managed processes. */
export const collectOpsSnapshot = async (options: {
  readonly cachedRoadmap?: readonly RoadmapCandidateItem[] | undefined;
  readonly handle?: SharedQueueSessionHandle | undefined;
  readonly includeRoadmap?: boolean | undefined;
  readonly processes?: readonly OpsManagedProcess[] | undefined;
  readonly repoRoot?: string | undefined;
  readonly storePath?: string | undefined;
} = {}): Promise<OpsSnapshot> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const resolvedStore = resolveSharedProjectDbPath(repoRoot, options.storePath);
  const tasks = [] as OpsTaskItem[];
  const scopeLocks = [] as OpsScopeLockItem[];
  const mergeItems = [] as OpsMergeItem[];
  const telemetry = [] as OpsTelemetryItem[];
  const frictionEvents = [] as OpsFrictionItem[];
  let claimableCount: number = 0;
  const ownedHandle = options.handle === undefined;
  const handle = options.handle !== undefined ? options.handle : (await openSharedQueueSession(repoRoot, resolvedStore, { "readOnly": true }));
  try {
    {
      if (!(ownedHandle)) {
        await Effect.runPromise(handle.session.syncReplica());
      }
      const qSnap = await queryQueueStatus(handle.session, handle.storePath);
      const blockRows = await queryRows(handle.session, ["query", ["work/blocks", "?blocker", "?blocked"]]);
      const blockedTaskRows = await queryRows(handle.session, ["query", ["work/blocked", "?id"]]);
      const telRows = await queryRows(handle.session, ["query", ["work/telemetry", "?run_id", "?agent", "?mag", "?turns", "?tokens", "?cost", "?afi", "?hfi", "?passed"]]);
      const fricRows = await queryRows(handle.session, ["query", ["work/friction_event", "?id", "?agent", "?source", "?category", "?summary", "?turn"]]);
      const depsByTask = new Map<string, string[]>();
      for (const br of blockRows) {
        {
          const blk = String((br["blocked"] ?? ""));
          const dep = String((br["blocker"] ?? ""));
          const arr = depsByTask.get(blk) ?? [];
          if ((dep.length > 0) && !(arr.includes(dep))) {
            arr.push(dep);
          }
          depsByTask.set(blk, arr);
        }
      }
      const blockedSet = new Set<string>();
      for (const b of blockedTaskRows) {
        blockedSet.add(String((b["id"] ?? "")));
      }
      const claimableSet = new Set<string>();
      for (const c of qSnap.claimable) {
        claimableSet.add(c.taskId);
      }
      claimableCount = qSnap.claimable.length;
      const leaseByTask = new Map<string, { readonly agent: string; readonly epoch: number }>();
      for (const l of qSnap.liveLeases) {
        leaseByTask.set(String((l["task_id"] ?? "")), { "agent": String((l["agent_id"] ?? "")), "epoch": Number((l["epoch"] ?? 0)) });
      }
      const expiredSet = new Set<string>();
      for (const el of qSnap.expiredLeases) {
        expiredSet.add(String((el["task_id"] ?? "")));
      }
      for (const t of qSnap.tasks) {
        {
          const tid = String((t["id"] ?? ""));
          const st = String((t["status"] ?? "open"));
          const lease = leaseByTask.get(tid);
          tasks.push({ "blockedBy": (depsByTask.get(tid) ?? []), "createdAt": Number((t["created_at"] ?? 0)), "hasExpiredLease": ((st === "claimed") && (lease !== undefined) && expiredSet.has(tid)), "id": tid, "isBlocked": blockedSet.has(tid), "isClaimable": claimableSet.has(tid), "leaseAgent": (lease !== undefined ? lease.agent : undefined), "leaseEpoch": (lease !== undefined ? lease.epoch : undefined), "magnitude": String((t["magnitude"] ?? "S")), "status": st, "title": String((t["title"] ?? tid)) });
        }
      }
      tasks.sort(((a: OpsTaskItem, b: OpsTaskItem) => a.id.localeCompare(b.id)));
      for (const sl of qSnap.scopeLocks) {
        scopeLocks.push({ "agentId": String((sl["agent_id"] ?? "")), "mode": String((sl["mode"] ?? "write")), "pathPrefix": String((sl["path_prefix"] ?? "")), "taskId": String((sl["task_id"] ?? "")) });
      }
      for (const mi of qSnap.mergeItems) {
        mergeItems.push({ "baseSha": String((mi["base_sha"] ?? "")), "branch": String((mi["branch"] ?? "")), "epoch": Number((mi["epoch"] ?? 0)), "headSha": String((mi["head_sha"] ?? "")), "id": String((mi["id"] ?? "")), "status": String((mi["status"] ?? "queued")) });
      }
      for (const tr of telRows) {
        telemetry.push({ "afi": Number((tr["afi"] ?? 0)), "agentId": String((tr["agent"] ?? "")), "costUsd": Number((tr["cost"] ?? 0)), "hfi": Number((tr["hfi"] ?? 0)), "magnitude": String((tr["mag"] ?? "S")), "passed": (tr["passed"] === true), "runId": String((tr["run_id"] ?? "")), "tokens": Number((tr["tokens"] ?? 0)), "turns": Number((tr["turns"] ?? 0)) });
      }
      for (const fr of fricRows) {
        frictionEvents.push({ "agentId": String((fr["agent"] ?? "")), "category": String((fr["category"] ?? "")), "id": String((fr["id"] ?? "")), "source": String((fr["source"] ?? "agent")), "summary": String((fr["summary"] ?? "")), "turn": Number((fr["turn"] ?? 0)) });
      }
      if (ownedHandle) {
        handle.close();
      }
    }
  } catch (err) {
    {
      if (ownedHandle) {
        handle.close();
      }
      throw err;
    }
  }
  let roadmap: readonly RoadmapCandidateItem[] = options.cachedRoadmap ?? [];
  let roadmapLoaded: boolean = options.cachedRoadmap !== undefined;
  if (options.includeRoadmap === true) {
    try {
      {
        const rm = loadResearchRoadmap(repoRoot);
        roadmap = rm.items;
        roadmapLoaded = true;
      }
    } catch (rmErr) {
      undefined;
    }
  }
  return { "branches": readOpsBranches(repoRoot), "budget": readResearchBudget(repoRoot), claimableCount, frictionEvents, "frontier": readFrontierMatrix(repoRoot), "inboxItems": readResearchInbox(repoRoot), mergeItems, "processes": (options.processes ?? []), "researchRuns": readResearchRunReports(repoRoot), roadmap, roadmapLoaded, scopeLocks, "scoutLeads": readLatestScoutLeads(repoRoot), "storePath": resolvedStore, tasks, telemetry, "updatedAt": (new Date()).toISOString(), "workerRuns": readWorkerRunReports(repoRoot) };
};
