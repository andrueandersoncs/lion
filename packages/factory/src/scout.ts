import { planWorkflow } from "./plan-workflow.ts";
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
  if (
    !ofs.obligations.some((o) => o.applicable) ||
    ofs.obligations.some(
      (o) => o.applicable && (!(o.valid && o.proved) || o.vacuous)
    ) ||
    !(ofs.ok || ofs.violations.length)
  ) {
    findings.push({
      findingKey: "ofs:proofs",
      goal: "Repair the failing Factory proof obligations and verify their non-vacuous certificates.",
      severity: "high",
      source: "ofs",
      title: "Restore Factory proof evidence",
    });
  }
  const gate = "x-lion-gate-not-dominating";
  const routeRepair = ofs.violations.some((v) => v.code === gate)
    ? await planWorkflow(factoryDir)
        .then((r) =>
          r.verified && r.patch.length
            ? "Verified sandbox proposal " +
              r.proposal.digest +
              " for factory.yaml. Review the ordered patch at /plan/workflow/ before any edit. " +
              JSON.stringify(r.patch)
            : "No verified route repair."
        )
        .catch(() => "Route planner could not verify this workflow.")
    : "";
  for (const v of ofs.violations) {
    findings.push({
      findingKey: `ofs:${v.code}:${v.subject}`,
      goal:
        `Resolve Open Factory Spec violation [${v.code}] on "${v.subject}": ${v.detail}` +
        (v.code === gate ? ` ${routeRepair}` : ""),
      severity: "high",
      source: "ofs",
      title: `Fix OFS violation: ${v.code} (${v.subject})`,
    });
  }

  if (options.intentDbPath !== undefined && !existsSync(options.intentDbPath)) {
    findings.push({
      findingKey: "intent:missing",
      goal: "Restore the recorded intent database from its source and verify the complete evidence.",
      severity: "high",
      source: "intent",
      title: "Missing intent database",
    });
  }
  if (options.intentDbPath !== undefined && existsSync(options.intentDbPath)) {
    const handle = await openIntentDatabase(options.intentDbPath);
    const report = await handle.verify();
    if (
      !report.obligations.length ||
      report.obligations.some((o) => !(o.valid && o.proved) || o.vacuous)
    ) {
      findings.push({
        findingKey: "intent:proofs",
        goal: "Restore the complete set of non-vacuous intent certificates.",
        severity: "high",
        source: "intent",
        title: "Intent proof failure",
      });
    }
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
      if (sRes.status !== 0 || !sRes.stdout.trim()) {
        throw new Error("Surface detector unavailable");
      }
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
            title: "Reduce CLI/config surface sprawl",
          });
        }
      } catch {
        throw new Error("Incomplete repository detector report");
      }
    }
    const variantsScript = join(repoRoot, "packages/metrics/variants.ts");
    if (existsSync(variantsScript)) {
      const vRes = spawnSync("bun", ["run", variantsScript, "--json"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: buildSanitizedGitEnv(),
      });
      if (vRes.status !== 0 || !vRes.stdout.trim()) {
        throw new Error("Variants detector unavailable");
      }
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
        throw new Error("Incomplete repository detector report");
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

export const checkRemedy = async (cwd: string, key: string) => {
  const report = await runLocalHealthScout({
    factoryDir: join(cwd, "factory"),
    intentDbPath: join(cwd, "factory/intent/intent-db.json"),
    enqueue: false,
  });
  if (!report.healthy) {
    return {
      ok: false,
      output:
        "Remedy for " +
        key +
        " rejected: " +
        report.findings.map((f) => f.findingKey).join(", "),
    };
  }
  return { ok: true };
};
