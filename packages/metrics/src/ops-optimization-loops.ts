// Generated from specs/metrics/ops-optimization-loops.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified Closed-Loop Autonomous Optimization Ledger for Lion Mission Control: transforms raw OpsSnapshot telemetry into manager/QA loop verdicts (healthy, optimizing, stalled, undriven, degraded) with explicit active optimization mechanisms (HOW) and last proven moves, eliminating vanity KPI cards.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyOptimizationLoopVerdict returns healthy whenever target is met and not degraded (proved: true, proof/valid?: true)
 * - [prove] classifyOptimizationLoopVerdict never hides an undriven below-target loop (proved: true, proof/valid?: true)
 * - [prove] classifyOptimizationLoopVerdict marks active below-target loops as optimizing and queued-only loops as stalled (proved: true, proof/valid?: true)
 * - [prove] classifyOptimizationLoopVerdict marks degraded loops without active drivers as degraded requiring attention (proved: true, proof/valid?: true)
 */

import type { OpsSnapshot } from "./ops-snapshot.ts";
import type { OpsMergeItem, OpsResearchRunReport, OpsTaskItem } from "./ops-snapshot-readers.ts";
import type { OpsLiveWorkerItem, OpsManagedProcess } from "./ops-active-workers.ts";
import type { OpsAsyncVerifyCheckResult } from "./ops-async-verify.ts";

export interface OpsOptimizationLoopRow {
  readonly id: string;
  readonly name: string;
  readonly verdict: OpsOptimizationLoopVerdict;
  readonly verdictLabel: string;
  readonly tone: "ok" | "accent" | "warn" | "bad" | "muted";
  readonly statusSummary: string;
  readonly howOptimizing: string;
  readonly lastProvenMove: string;
  readonly qaAction: string;
  readonly targetTab: "overview" | "queue" | "workers" | "researchers" | "board" | "proofs";
  readonly activeDrivers: number;
  readonly queuedDrivers: number;
}

export interface OpsOptimizationLoopSummary {
  readonly totalLoops: number;
  readonly healthyCount: number;
  readonly optimizingCount: number;
  readonly stalledCount: number;
  readonly undrivenCount: number;
  readonly degradedCount: number;
  readonly attentionCount: number;
  readonly pendingQaCount: number;
  readonly headline: string;
}

export interface OpsOptimizationLoopLedger {
  readonly loops: readonly OpsOptimizationLoopRow[];
  readonly summary: OpsOptimizationLoopSummary;
}

export type OpsOptimizationLoopVerdict = "healthy" | "optimizing" | "stalled" | "undriven" | "degraded";

/** Pure kernel classifier for an autonomous optimization loop: returns degraded if failing without an active driver, healthy if target is met, optimizing if an active driver is running, stalled if work is queued without an active driver, and undriven if below target with zero active or queued drivers. */
export const classifyOptimizationLoopVerdict = (atTarget: boolean, activeDrivers: number, queuedDrivers: number, isDegraded: boolean): OpsOptimizationLoopVerdict => {
  if (isDegraded && (activeDrivers <= 0)) {
    return "degraded";
  }
  if (atTarget && !(isDegraded)) {
    return "healthy";
  }
  if (activeDrivers > 0) {
    return "optimizing";
  }
  if (queuedDrivers > 0) {
    return "stalled";
  }
  return "undriven";
};

/** Returns true iff a loop verdict requires manager/QA attention (degraded, undriven, or stalled). */
export const loopNeedsManagerAttention = (verdict: OpsOptimizationLoopVerdict): boolean =>
  (verdict === "degraded") || (verdict === "undriven") || (verdict === "stalled");

const verdictTone = (verdict: OpsOptimizationLoopVerdict): "ok" | "accent" | "warn" | "bad" | "muted" => {
  if (verdict === "healthy") {
    return "ok";
  }
  if (verdict === "optimizing") {
    return "accent";
  }
  if (verdict === "stalled") {
    return "warn";
  }
  if ((verdict === "undriven") || (verdict === "degraded")) {
    return "bad";
  }
  return "muted";
};

const VERDICT_DISPLAY_LABEL_TABLE: Readonly<Record<string, string>> = {
  "healthy": "Healthy",
  "optimizing": "Optimizing",
  "stalled": "Stalled",
  "undriven": "Undriven",
};

const verdictDisplayLabel = (verdict: OpsOptimizationLoopVerdict): string =>
  VERDICT_DISPLAY_LABEL_TABLE[verdict] ?? "Degraded";

const buildLoopRow = (id: string, name: string, atTarget: boolean, activeDrivers: number, queuedDrivers: number, isDegraded: boolean, statusSummary: string, howOptimizing: string, lastProvenMove: string, qaAction: string, targetTab: "overview" | "queue" | "workers" | "researchers" | "board" | "proofs"): OpsOptimizationLoopRow => {
  const verdict = classifyOptimizationLoopVerdict(atTarget, activeDrivers, queuedDrivers, isDegraded);
  return { id, name, verdict, "verdictLabel": verdictDisplayLabel(verdict), "tone": verdictTone(verdict), statusSummary, howOptimizing, lastProvenMove, qaAction, targetTab, activeDrivers, queuedDrivers };
};

/** Derives the Closed-Loop Autonomous Optimization Ledger from an OpsSnapshot so Mission Control surfaces loop verdicts, live optimization mechanisms (HOW), and last proven moves instead of vanity KPI number cards. */
export const deriveOpsOptimizationLoops = (snap: OpsSnapshot): OpsOptimizationLoopLedger => {
  const tasks = snap.tasks ?? [];
  const liveWorkers = snap.liveWorkers ?? [];
  const processes = snap.processes ?? [];
  const mergeItems = snap.mergeItems ?? [];
  const researchRuns = snap.researchRuns ?? [];
  const inboxItems = snap.inboxItems ?? [];
  const autonomy = snap.autonomyData;
  const conductorLive = snap.conductor?.isConductor === true;
  const activeWorkerCount = (liveWorkers.filter(((w: OpsLiveWorkerItem) => w.alive === true))).length;
  const pendingQaCount = (tasks.filter(((t: OpsTaskItem) => t.status === "awaiting_qa"))).length;
  const openTaskCount = (tasks.filter(((t: OpsTaskItem) => t.status === "open"))).length;
  const doneTaskCount = (tasks.filter(((t: OpsTaskItem) => t.status === "done"))).length;
  const alignIdx = autonomy?.alignedAutonomyIndexPct ?? 0;
  const loopAlign = buildLoopRow("aligned-autonomy", "Aligned Autonomy", ((alignIdx >= 100) && (pendingQaCount === 0)), ((activeWorkerCount > 0) || conductorLive ? Math.max(activeWorkerCount, 1) : 0), openTaskCount, false, `Currently ${alignIdx < 0 ? "pending" : `${alignIdx}%`} toward 100% (${doneTaskCount} done, ${pendingQaCount} awaiting QA)`, (activeWorkerCount > 0 ? `Conductor auto-draining ${activeWorkerCount} live worker(s) with selective QA video capture` : (conductorLive ? "Conductor watching queue & goals; auto-spawning workers on claimable work" : "No active Conductor or worker driving alignment")), `${doneTaskCount} tasks verified; first-pass QA ${autonomy?.dimensions?.firstPassQaPct ?? 100}%`, (pendingQaCount > 0 ? `Review ${pendingQaCount} QA video(s)` : "Autonomous"), (pendingQaCount > 0 ? "queue" : "overview"));
  const cons = autonomy?.consolidation;
  const pdPct = cons?.powerDensityScore ?? 0;
  const zlPct = cons?.zeroLossIntegrityPct ?? 100;
  const consOpps = cons?.opportunities ?? [];
  const topConsOpp = (consOpps).at(0);
  const consActive = (tasks.filter(((t: OpsTaskItem) => ((t.status === "claimed") || (t.status === "merging")) && (t.id.includes("consolidat") || t.id.includes("ceiling") || t.id.includes("power-density"))))).length;
  const consQueued = (tasks.filter(((t: OpsTaskItem) => (t.status === "open") && (t.id.includes("consolidat") || t.id.includes("ceiling") || t.id.includes("power-density"))))).length;
  const loopPower = buildLoopRow("power-density", "Power Density & Consolidation", ((zlPct === 100) && ((consOpps).length === 0)), (consActive > 0 ? consActive : (conductorLive && ((consOpps).length > 0) ? 1 : 0)), consQueued, (zlPct < 100), `Power density ${pdPct}% · zero-loss ${zlPct}% · ${(consOpps).length} open frontier opportunity(s)`, (topConsOpp !== undefined ? `Conductor hill-climbing top ROI: ${topConsOpp.title}` : "All 6x5 frontier cells clean; shrink-only ratchet guarding regressions"), `Clean cells ${cons?.cleanFrontierCells ?? 0}/${cons?.totalFrontierCells ?? 30} · C(R) ${cons?.complexityVector?.normalizedComplexityUnits ?? 0}`, (zlPct < 100 ? "Inspect capability loss" : "Autonomous"), "proofs");
  const av = autonomy?.asyncVerify?.latest;
  const avOk = av?.ok === true;
  const avFailedChecks = ((av?.checks ?? [])).filter(((c: OpsAsyncVerifyCheckResult) => !(c.ok)));
  const avFixActive = (tasks.filter(((t: OpsTaskItem) => ((t.status === "claimed") || (t.status === "merging")) && t.id.startsWith("fix-main-")))).length;
  const avFixQueued = (tasks.filter(((t: OpsTaskItem) => (t.status === "open") && t.id.startsWith("fix-main-")))).length;
  const avFailNames = (avFailedChecks.map(((c: OpsAsyncVerifyCheckResult) => c.id))).join(", ");
  const loopVerify = buildLoopRow("main-async-verify", "Main Branch Verification", (avOk || (av === undefined)), avFixActive, avFixQueued, ((av !== undefined) && !(avOk)), (av === undefined ? "Awaiting first detached main sweep" : (avOk ? `All ${av.passedCount}/${av.totalCount} checks passing on main` : `${av.passedCount}/${av.totalCount} passing · failing: ${avFailNames}`)), (avOk ? "Detached 7-check sweep every 15m + 4-step policy ratchet on merge-queue" : (avFixActive > 0 ? `${avFixActive} active fix-main-* worker(s) remediating failures; ${avFixQueued} queued` : (avFixQueued > 0 ? `${avFixQueued} fix-main-* remediation task(s) queued awaiting worker slot` : "Conductor auto-enqueues deduplicated fix-main-* tasks on next sweep"))), (av !== undefined ? `Swept ${av.mainSha.slice(0, 8)} (${av.healthPct}%)` : "No sweep recorded yet"), ((av !== undefined) && !(avOk) ? `Inspect ${(avFailedChecks).length} failing check(s)` : "Autonomous"), "overview");
  const spd = autonomy?.iterationSpeed;
  const spdBot = spd?.topBottleneck;
  const spdActive = (tasks.filter(((t: OpsTaskItem) => ((t.status === "claimed") || (t.status === "merging")) && t.id.startsWith("speed-")))).length;
  const spdQueued = (tasks.filter(((t: OpsTaskItem) => (t.status === "open") && t.id.startsWith("speed-")))).length;
  const loopSpeed = buildLoopRow("iteration-speed", "Iteration Speed & Bottlenecks", (((spd?.speedIndexPct ?? 100) >= 95) && (spd?.regressionTriggered !== true)), (spdActive > 0 ? spdActive : (conductorLive ? 1 : 0)), spdQueued, (spd?.regressionTriggered === true), `Trend: ${spd?.overallTrend ?? "stable"} · index ${spd?.speedIndexPct ?? 100}%`, (spdBot !== undefined ? `Auto-queuing slowest phase: ${spdBot.loopKind}/${spdBot.phase} (${spdActive} active, ${spdQueued} queued)` : "Recording every completed session's slowest phase into speed-* hill-climb tasks"), (spdBot !== undefined ? `Top bottleneck p50=${spdBot.p50Ms}ms (${spdBot.loopSharePct}% share)` : "Within SLA across measured loops"), "Autonomous", "queue");
  const mqQueued = (mergeItems.filter(((m: OpsMergeItem) => m.status === "queued"))).length;
  const mqTesting = (mergeItems.filter(((m: OpsMergeItem) => m.status === "testing"))).length;
  const mqMerged = (mergeItems.filter(((m: OpsMergeItem) => m.status === "merged"))).length;
  const mqRejected = (mergeItems.filter(((m: OpsMergeItem) => m.status === "rejected"))).length;
  const mqProcActive = (processes.filter(((p: OpsManagedProcess) => (p.status === "running") && p.kind.includes("merge")))).length;
  const mqActive = mqTesting + (mqProcActive + (snap.externalMergeLock !== undefined ? 1 : 0));
  const loopMerge = buildLoopRow("merge-pipeline", "Speculative Merge Pipeline", ((mqQueued <= 10) && (mqRejected === 0)), (mqActive > 0 ? mqActive : (conductorLive && (mqQueued > 0) ? 1 : 0)), mqQueued, (mqRejected > 5), `${mqQueued} queued · ${mqTesting} testing · ${mqRejected} rejected`, (mqActive > 0 ? "Batching research-first via 4-step validate + policy --new-only ratchet" : (mqQueued > 0 ? "Conductor auto-land dispatching bounded single-batch merge runs" : "Idle — ready for next verified worker branch")), `${mqMerged} branches landed onto main`, (mqRejected > 0 ? `Inspect ${mqRejected} rejected branch(es)` : "Autonomous"), "queue");
  const resRunning = (processes.filter(((p: OpsManagedProcess) => (p.status === "running") && p.kind.includes("research")))).length;
  const resLanded = (researchRuns.filter(((r: OpsResearchRunReport) => (r.landedOnMain === true) || (r.merged === true)))).length;
  const frCovered = snap.frontier?.coveredNiches ?? 0;
  const frTotal = snap.frontier?.totalNiches ?? 54;
  const loopResearch = buildLoopRow("research-to-landing", "Autonomous Research-to-Landing", (frCovered >= frTotal), (resRunning > 0 ? resRunning : (conductorLive ? 1 : 0)), (inboxItems).length, false, `Frontier ${frCovered}/${frTotal} niches · ${resLanded} landed runs`, (resRunning > 0 ? `${resRunning} deep-dive runner(s) executing 12-gate proof-verified research` : "Conductor scouting & promoting MAP-Elites frontier gaps automatically"), `${snap.budget?.runsWeek ?? 0} deep dives this week · ${resLanded} integrated on main`, "Autonomous", "researchers");
  const evLatest = snap.selfEval?.latest;
  const evRegressed = (evLatest?.regressionDetected === true) || (evLatest?.alignmentRegressed === true);
  const loopEval = buildLoopRow("self-eval", "Self-Improvement Eval Loop", !(evRegressed), (conductorLive ? 1 : 0), 0, evRegressed, (evLatest !== undefined ? `Quality ${evLatest.healthPct}% · ${snap.selfEval?.totalRuns ?? 0} runs` : "Awaiting first change-gated eval run"), "Change-gated quality + proc-eval guard auto-enqueues fix tasks on drops", (evLatest !== undefined ? `HEAD ${evLatest.headSha.slice(0, 8)} · regressions ${snap.selfEval?.regressionsDetected ?? 0}` : "No eval history yet"), (evRegressed ? "Inspect eval regression" : "Autonomous"), "proofs");
  const dbh = snap.dbHealth;
  const dbMb = dbh !== undefined ? Math.round((dbh.dbBytes / 1_048_576)) : 0;
  const dbNeeds = dbh?.needsCompact === true;
  const loopDb = buildLoopRow("shared-db-health", "Single-Writer Lion Datalog & Compaction", !(dbNeeds), (conductorLive ? 1 : 0), 0, false, `rev ${dbh?.currentRevision ?? 0} · ${dbMb} MB · ${dbh?.uncompactedRevisions ?? 0} uncompacted`, "Serialized RPC auto-compact + Prolly GC cache invalidation + VACUUM", ((dbh?.lastCompactedRevision ?? 0) > 0 ? `Last checkpoint rev ${dbh?.lastCompactedRevision}` : "Pure Datalog RPC active (0 shadow tables)"), "Autonomous", "proofs");
  const loops = [loopAlign, loopPower, loopVerify, loopSpeed, loopMerge, loopResearch, loopEval, loopDb];
  const healthyCount = (loops.filter(((l: OpsOptimizationLoopRow) => l.verdict === "healthy"))).length;
  const optimizingCount = (loops.filter(((l: OpsOptimizationLoopRow) => l.verdict === "optimizing"))).length;
  const stalledCount = (loops.filter(((l: OpsOptimizationLoopRow) => l.verdict === "stalled"))).length;
  const undrivenCount = (loops.filter(((l: OpsOptimizationLoopRow) => l.verdict === "undriven"))).length;
  const degradedCount = (loops.filter(((l: OpsOptimizationLoopRow) => l.verdict === "degraded"))).length;
  const attentionCount = stalledCount + (undrivenCount + degradedCount);
  const headline = attentionCount > 0 ? `${optimizingCount} optimizing · ${healthyCount} healthy · ${attentionCount} need attention` : (pendingQaCount > 0 ? `${optimizingCount} optimizing · ${healthyCount} healthy · ${pendingQaCount} QA ready` : `${optimizingCount} optimizing · ${healthyCount} healthy · all loops autonomous`);
  return { loops, "summary": { "totalLoops": (loops).length, healthyCount, optimizingCount, stalledCount, undrivenCount, degradedCount, attentionCount, pendingQaCount, headline } };
};
