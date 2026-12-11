/**
 * Live Local Health Scout for the solo, local-first Lion Software Factory.
 * Runs deterministic Lion detectors (OFS verification, Intent DB proofs, plus
 * optional custom detectors) and enqueues cooldown-deduplicated scoped tasks.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { openIntentDatabase } from "./intent-db.ts";
import { verifyFactoryTree } from "./ofs-verifier.ts";
import type { FactoryScheduler } from "./scheduler.ts";

export interface ScoutFinding {
  readonly findingKey: string;
  readonly goal: string;
  readonly severity: "high" | "medium";
  readonly source: "custom" | "intent" | "ofs";
  readonly targetPaths?: readonly string[];
  readonly title: string;
}

export interface LocalHealthScoutReport {
  readonly checkedAt: string;
  readonly deduplicatedCount: number;
  readonly enqueuedTaskIds: readonly string[];
  readonly findings: readonly ScoutFinding[];
  readonly healthy: boolean;
  readonly skippedCircuitBreaker: boolean;
}

/** Runs Lion's local OFS + Intent DB detectors and optionally enqueues deduplicated tasks via `scheduler`. */
export const runLocalHealthScout = async (options: {
  readonly autoStart?: boolean;
  readonly detectors?: readonly (() => Promise<readonly ScoutFinding[]>)[];
  readonly enqueue?: boolean;
  readonly factoryDir: string;
  readonly intentDbPath?: string;
  readonly now?: Date;
  readonly scheduler?: FactoryScheduler;
}): Promise<LocalHealthScoutReport> => {
  const factoryDir = resolve(options.factoryDir);
  const findings: ScoutFinding[] = [];

  const ofs = await verifyFactoryTree(factoryDir);
  for (const v of ofs.violations) {
    findings.push({
      findingKey: `ofs:${v.code}:${v.subject}`,
      goal: `Resolve Open Factory Spec violation [${v.code}] on "${v.subject}": ${v.detail}`,
      severity: "high",
      source: "ofs",
      targetPaths: ["factory/factory.yaml"],
      title: `Fix OFS violation: ${v.code} (${v.subject})`,
    });
  }

  if (options.intentDbPath !== undefined && existsSync(options.intentDbPath)) {
    const handle = await openIntentDatabase(options.intentDbPath);
    const report = await handle.verify();
    for (const c of report.conflicts) {
      findings.push({
        findingKey: `intent:conflict:${c.topic}:${c.id1}:${c.id2}`,
        goal: `Resolve conflicting active user intents on topic "${c.topic}" (${c.id1} vs ${c.id2}) in factory/intent/intent-db.json.`,
        severity: "high",
        source: "intent",
        targetPaths: ["factory/intent/intent-db.json"],
        title: `Resolve intent conflict: ${c.topic}`,
      });
    }
    for (const u of report.uncovered) {
      findings.push({
        findingKey: `intent:uncovered:${u.id}`,
        goal: `Add an enforcing Lion policy, gate, scorer, or kernel rule satisfying mandatory intent "${u.id}" (${u.topic}): ${u.statement}`,
        severity: "medium",
        source: "intent",
        targetPaths: ["factory/intent/intent-db.json"],
        title: `Cover mandatory intent: ${u.topic}`,
      });
    }
    for (const m of report.missingEvidence) {
      findings.push({
        findingKey: `intent:evidence:${m.id}`,
        goal: `Attach grounded session or artifact evidence to active intent "${m.id}" (${m.topic}) in factory/intent/intent-db.json.`,
        severity: "medium",
        source: "intent",
        targetPaths: ["factory/intent/intent-db.json"],
        title: `Ground intent evidence: ${m.topic}`,
      });
    }
  }

  for (const detector of options.detectors ?? []) {
    const extra = await detector();
    findings.push(...extra);
  }

  const enqueuedTaskIds: string[] = [];
  let deduplicatedCount = 0;
  let skippedCircuitBreaker = false;

  if (options.scheduler !== undefined && options.enqueue !== false) {
    for (const f of findings) {
      const res = await options.scheduler.enqueueScoutFinding(
        f.findingKey,
        {
          autoStart: options.autoStart !== false,
          goal: f.goal,
          recordIntent: false,
          sourceAutomation: "health-scout",
          ...(f.targetPaths === undefined
            ? {}
            : { targetPaths: f.targetPaths }),
          title: f.title,
        },
        options.now
      );
      if (res.skippedCircuitBreaker === true) {
        skippedCircuitBreaker = true;
        break;
      }
      if (res.deduplicated) {
        deduplicatedCount += 1;
      } else if (res.task !== undefined) {
        enqueuedTaskIds.push(res.task.id);
      }
    }
  }

  return {
    checkedAt: (options.now ?? new Date()).toISOString(),
    deduplicatedCount,
    enqueuedTaskIds,
    findings,
    healthy: findings.length === 0,
    skippedCircuitBreaker,
  };
};
