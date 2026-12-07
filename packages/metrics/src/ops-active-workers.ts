// Generated from specs/metrics/ops-active-workers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified Active Workers deduplication by taskId (preferring highest live epoch) and distinct managed worker ID assignment for Mission Control snapshots.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldReplaceLiveWorkerEntry strictly prefers higher live epoch universally (proved: true, proof/valid?: true)
 * - [prove] shouldReplaceLiveWorkerEntry prefers heartbeat over lease on equal epoch universally (proved: true, proof/valid?: true)
 * - [prove] shouldReplaceManagedProcess strictly prefers running over non-running (proved: true, proof/valid?: true)
 */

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

export interface OpsLiveWorkerItem {
  readonly agentId: string;
  readonly alive: boolean;
  readonly branch: string;
  readonly epoch: number;
  readonly logTail: readonly string[];
  readonly managedProcessId?: string | undefined;
  readonly phase: string;
  readonly pid: number | undefined;
  readonly source: "heartbeat" | "lease";
  readonly taskId: string;
  readonly updatedAtMs: number;
}

/** Formally verified precedence rule for Active Workers deduplication by taskId: strictly prefers higher live epoch, then heartbeat over lease, then newer updatedAtMs, then defined pid. */
export const shouldReplaceLiveWorkerEntry = (candEpoch: number, candIsHeartbeat: boolean, candUpdatedAtMs: number, candHasPid: boolean, existEpoch: number, existIsHeartbeat: boolean, existUpdatedAtMs: number, existHasPid: boolean): boolean =>
  (candEpoch > existEpoch) || ((candEpoch === existEpoch) && ((candIsHeartbeat && !(existIsHeartbeat)) || ((candIsHeartbeat === existIsHeartbeat) && ((candUpdatedAtMs > existUpdatedAtMs) || ((candUpdatedAtMs === existUpdatedAtMs) && candHasPid && !(existHasPid))))));

/** Formally verified precedence rule for managed process deduplication: prefers running over stopped/exited. */
export const shouldReplaceManagedProcess = (candRunning: boolean, existRunning: boolean): boolean =>
  candRunning && !(existRunning);

/** Deduplicates managed Mission Control processes by distinct id, preferring running status over stopped/exited. */
export const dedupeManagedProcesses = (processes: readonly OpsManagedProcess[]): OpsManagedProcess[] => {
  const byId = new Map<string, OpsManagedProcess>();
  for (const p of processes) {
    if (p.id.length > 0) {
      {
        const ex = byId.get(p.id);
        if ((ex === undefined) || shouldReplaceManagedProcess((p.status === "running"), (ex.status === "running"))) {
          byId.set(p.id, p);
        }
      }
    }
  }
  return Array.from(byId.values());
};

/** Resolves a distinct worker ID for an active worker entry when multiple live workers share a raw agentId, preferring its matched managed worker process ID before PID or numeric suffixes. */
const resolveDistinctActiveWorkerId = (rawAgentId: string, pid: number | undefined, managedId: string | undefined, collides: boolean, used: Set<string>): string => {
  if (!(collides) && !(used.has(rawAgentId))) {
    return rawAgentId;
  }
  if ((managedId !== undefined) && !(used.has(managedId))) {
    return managedId;
  }
  const pidCand = pid !== undefined ? `${rawAgentId}#${pid}` : rawAgentId;
  if ((pid !== undefined) && !(used.has(pidCand))) {
    return pidCand;
  }
  let suffix: number = 2;
  while (used.has(`${rawAgentId}#${suffix}`)) {
    suffix += 1;
  }
  return `${rawAgentId}#${suffix}`;
};

/** Deduplicates Active Workers by taskId preferring highest live epoch (then heartbeat > lease, newer updatedAtMs, defined pid) and guarantees distinct managed worker IDs across returned rows. */
export const dedupeActiveWorkers = (candidates: readonly OpsLiveWorkerItem[], managedProcesses: readonly OpsManagedProcess[] = []): OpsLiveWorkerItem[] => {
  const bestByTask = new Map<string, OpsLiveWorkerItem>();
  for (const c of candidates) {
    if (c.alive && (c.taskId.length > 0)) {
      {
        const ex = bestByTask.get(c.taskId);
        if ((ex === undefined) || shouldReplaceLiveWorkerEntry(c.epoch, (c.source === "heartbeat"), c.updatedAtMs, (c.pid !== undefined), ex.epoch, (ex.source === "heartbeat"), ex.updatedAtMs, (ex.pid !== undefined))) {
          bestByTask.set(c.taskId, c);
        }
      }
    }
  }
  const managedByPid = new Map<number, string>();
  for (const p of managedProcesses) {
    if ((p.kind === "worker") && (p.pid !== undefined) && (p.id.length > 0)) {
      managedByPid.set(p.pid, p.id);
    }
  }
  const deduped = (Array.from(bestByTask.values())).sort(((a: OpsLiveWorkerItem, b: OpsLiveWorkerItem) => a.taskId.localeCompare(b.taskId)));
  const agentCounts = new Map<string, number>();
  for (const w of deduped) {
    agentCounts.set(w.agentId, ((agentCounts.get(w.agentId) ?? 0) + 1));
  }
  const usedIds = new Set<string>();
  const out = [] as OpsLiveWorkerItem[];
  for (const w of deduped) {
    {
      const mid = w.pid !== undefined ? managedByPid.get(w.pid) : undefined;
      const aid = resolveDistinctActiveWorkerId(w.agentId, w.pid, mid, ((agentCounts.get(w.agentId) ?? 0) > 1), usedIds);
      usedIds.add(aid);
      out.push(((aid === w.agentId) && (mid === undefined) ? w : { ...(w), "agentId": aid, "managedProcessId": mid }));
    }
  }
  out.sort(((a: OpsLiveWorkerItem, b: OpsLiveWorkerItem) => (`${a.agentId}:${a.taskId}`).localeCompare(`${b.agentId}:${b.taskId}`)));
  return out;
};
