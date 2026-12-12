/**
 * Live Local Health Scout for the solo, local-first Lion Software Factory.
 * Runs deterministic Lion detectors (OFS verification, Intent DB proofs, plus
 * optional custom detectors) and enqueues cooldown-deduplicated scoped tasks.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildSanitizedGitEnv } from "./harness.ts";
import { openIntentDatabase } from "./intent-db.ts";
import { verifyFactoryTree } from "./ofs-verifier.ts";
import type { FactoryScheduler } from "./scheduler.ts";

export interface ScoutFinding {
  readonly findingKey: string;
  readonly goal: string;
  readonly severity: "high" | "medium";
  readonly source: "custom" | "intent" | "metrics" | "ofs";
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
  readonly includeRepoMetrics?: boolean;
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

  if (options.includeRepoMetrics === true) {
    const repoRoot = dirname(factoryDir);
    const surfaceScript = join(repoRoot, "packages/metrics/surface.ts");
    if (existsSync(surfaceScript)) {
      const sRes = spawnSync("bun", ["run", surfaceScript, "--json"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: buildSanitizedGitEnv(),
      });
      if (sRes.status === 0 && sRes.stdout.trim().length > 0) {
        try {
          const parsed = JSON.parse(sRes.stdout) as {
            readonly total?: number;
            readonly withinDefaultCeiling?: boolean;
          };
          if (parsed.withinDefaultCeiling === false) {
            findings.push({
              findingKey: "metrics:surface:ceiling",
              goal: `Reduce CLI flag and configuration surface area (currently total=${String(parsed.total ?? "?")}) by baking in defaults.`,
              severity: "medium",
              source: "metrics",
              targetPaths: ["packages/metrics/surface.ts"],
              title: "Reduce CLI/config surface sprawl",
            });
          }
        } catch {
          // Ignore malformed output.
        }
      }
    }
    const variantsScript = join(repoRoot, "packages/metrics/variants.ts");
    if (existsSync(variantsScript)) {
      const vRes = spawnSync("bun", ["run", variantsScript, "--json"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: buildSanitizedGitEnv(),
      });
      if (vRes.status === 0 && vRes.stdout.trim().length > 0) {
        try {
          const parsed = JSON.parse(vRes.stdout) as {
            readonly warned?: readonly unknown[];
          };
          const warnedCount = Array.isArray(parsed.warned)
            ? parsed.warned.length
            : 0;
          if (warnedCount > 0) {
            findings.push({
              findingKey: `metrics:variants:${warnedCount}`,
              goal: `Resolve ${warnedCount} Datalog lint warning(s) reported by packages/metrics/variants.ts.`,
              severity: "medium",
              source: "metrics",
              title: `Resolve ${warnedCount} Lion Datalog variant warning(s)`,
            });
          }
        } catch {
          // Ignore malformed output.
        }
      }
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
