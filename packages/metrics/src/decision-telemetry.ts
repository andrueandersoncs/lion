/**
 * Cross-worktree JSONL telemetry storage and efficacy stats aggregation
 * for Lion's Agent Decision Documentation Protocol.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const REVIEW_DUE_THRESHOLD = 20;

export interface AuditTelemetryEntry {
  readonly blockerCount: number;
  readonly branch: string;
  readonly cacheHit: boolean;
  readonly coverage?: {
    readonly bytes: number;
    readonly files: number;
    readonly parts: number;
    readonly promptVersion: string;
  };
  readonly decisionsHash: string;
  readonly diffHash: string;
  readonly droppedCount: number;
  readonly durationMs: number;
  readonly groundedCount: number;
  readonly mode: "audit" | "bench" | "replay";
  readonly model: string;
  readonly timestamp: string;
  readonly totalTokens: number;
  readonly warningCount: number;
}

export interface TelemetryStats {
  readonly avgTokens: number;
  readonly blockerRunRate: number;
  readonly cacheHitRate: number;
  readonly codeFixAfterBlockerCount: number;
  readonly codeFixAfterBlockerRate: number | undefined;
  readonly groundingRate: number | undefined;
  readonly medianColdMs: number | undefined;
  readonly modelOverrideCount: number;
  readonly modelOverrideRate: number | undefined;
  readonly proseOnlyAfterBlockerCount: number;
  readonly reviewDue: boolean;
  readonly totalAuditRuns: number;
  readonly uniqueDiffs: number;
}

export const appendTelemetry = (
  logPath: string,
  entry: AuditTelemetryEntry
): void => {
  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `${JSON.stringify(entry)}\n`);
};

export const readTelemetry = (
  logPath: string
): readonly AuditTelemetryEntry[] => {
  if (!existsSync(logPath)) {
    return [];
  }
  const lines = readFileSync(logPath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const entries: AuditTelemetryEntry[] = [];
  for (const line of lines) {
    try {
      entries.push(JSON.parse(line) as AuditTelemetryEntry);
    } catch {
      throw new Error(`Invalid audit telemetry in ${logPath}`);
    }
  }
  return entries;
};

const median = (values: readonly number[]): number | undefined => {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

/** Computes live protocol efficacy metrics from cross-worktree telemetry entries. */
export const aggregateTelemetryStats = (
  entries: readonly AuditTelemetryEntry[],
  defaultModel: string
): TelemetryStats => {
  const auditEntries = entries.filter((e) => e.mode === "audit");
  const totalAuditRuns = auditEntries.length;
  const cacheHits = auditEntries.filter((e) => e.cacheHit).length;
  const coldDurations = auditEntries
    .filter((e) => !e.cacheHit)
    .map((e) => e.durationMs);
  const coldTokens = auditEntries
    .filter((e) => !e.cacheHit)
    .map((e) => e.totalTokens);
  const blockerRuns = auditEntries.filter((e) => e.blockerCount > 0).length;

  let totalGrounded = 0;
  let totalDropped = 0;
  const uniqueDiffs = new Set<string>();
  const defaultBlockerDiffs = new Set<string>();
  let modelOverrideCount = 0;
  let codeFixAfterBlockerCount = 0;
  let proseOnlyAfterBlockerCount = 0;

  const lastByBranch = new Map<string, AuditTelemetryEntry>();

  for (const entry of auditEntries) {
    totalGrounded += entry.groundedCount;
    totalDropped += entry.droppedCount;
    uniqueDiffs.add(entry.diffHash);

    if (entry.model === defaultModel && entry.blockerCount > 0) {
      defaultBlockerDiffs.add(entry.diffHash);
    } else if (
      entry.model !== defaultModel &&
      entry.blockerCount === 0 &&
      defaultBlockerDiffs.has(entry.diffHash)
    ) {
      modelOverrideCount += 1;
    }

    const prev = lastByBranch.get(entry.branch);
    if (
      prev !== undefined &&
      prev.blockerCount > 0 &&
      entry.blockerCount < prev.blockerCount
    ) {
      if (entry.diffHash !== prev.diffHash) {
        codeFixAfterBlockerCount += 1;
      } else if (entry.decisionsHash !== prev.decisionsHash) {
        proseOnlyAfterBlockerCount += 1;
      }
    }
    lastByBranch.set(entry.branch, entry);
  }

  const totalResolutions =
    codeFixAfterBlockerCount + proseOnlyAfterBlockerCount;
  const totalFindings = totalGrounded + totalDropped;

  return {
    avgTokens:
      coldTokens.length === 0
        ? 0
        : Math.round(
            coldTokens.reduce((sum, n) => sum + n, 0) / coldTokens.length
          ),
    blockerRunRate: totalAuditRuns === 0 ? 0 : blockerRuns / totalAuditRuns,
    cacheHitRate: totalAuditRuns === 0 ? 0 : cacheHits / totalAuditRuns,
    codeFixAfterBlockerCount,
    codeFixAfterBlockerRate:
      totalResolutions === 0
        ? undefined
        : codeFixAfterBlockerCount / totalResolutions,
    groundingRate:
      totalFindings === 0 ? undefined : totalGrounded / totalFindings,
    medianColdMs: median(coldDurations),
    modelOverrideCount,
    modelOverrideRate:
      defaultBlockerDiffs.size === 0
        ? undefined
        : modelOverrideCount / defaultBlockerDiffs.size,
    proseOnlyAfterBlockerCount,
    reviewDue: uniqueDiffs.size >= REVIEW_DUE_THRESHOLD,
    totalAuditRuns,
    uniqueDiffs: uniqueDiffs.size,
  };
};
