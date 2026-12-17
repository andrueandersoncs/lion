/** The host supplies observations. Lion owns eligibility, dependencies, order and resource feasibility. */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { recordEngineering } from "./engineering.ts";
import { observeTaskRevision, runGitSync } from "./factory-exec.ts";
import type { FactoryOrchestrator, LiveFactoryTask } from "./factory-types.ts";
import { buildWorkerEnv } from "./harness.ts";
import {
  assumeOnDb,
  evalLion,
  extractWhyBaseFacts,
  isWhyTreeDerived,
  loadFactoryDb,
  queryDb,
  quoteFactExpr,
  whyDb,
} from "./lion-runtime.ts";
import { checkDispatch, planDispatch } from "./plan-dispatch.ts";
import {
  activeRepair,
  findingPriority,
  repairOutcome,
  verifiedLanding,
} from "./runtime-kernel.ts";
import type { FactoryScheduler } from "./scheduler.ts";
import { runLocalHealthScout } from "./scout.ts";

const rules = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion", "improvement.json"), "utf8")
) as unknown[];
interface Issue {
  readonly blocked: boolean;
  readonly dependencies: readonly string[];
  readonly findingKey: string;
  readonly priority: number;
}
export const chooseFinding = async (
  rows: readonly Issue[],
  running: number,
  limit: number
) => {
  if (![running, limit].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error("Invalid worker capacity");
  }
  if (!rows.length) {
    return null;
  }
  const ids = new Map(rows.map((r, i) => [r.findingKey, i]));
  if (ids.size !== rows.length) {
    throw new Error("Duplicate finding");
  }
  const facts = rows.flatMap((r, i) => [
    ["finding", i, r.priority],
    ...(r.blocked ? [["pending", i]] : []),
    ...r.dependencies.flatMap((key) =>
      ids.has(key) ? [["requires", i, ids.get(key)]] : []
    ),
  ]);
  const base = [...rules, ...facts.map(quoteFactExpr)];
  const planned = planDispatch(base, rows, running, limit);
  const db = loadFactoryDb(base);
  const selected = queryDb(db, ["dispatch", "?i"]).map((r) => r.i as number);
  checkDispatch(planned?.id, selected);
  if (!planned) {
    return null;
  }
  const { id } = planned;
  const chosenRow = rows[id];
  if (!chosenRow) {
    throw new Error("Unknown reservation");
  }
  // Prove that reserving exactly one worker cannot exceed capacity via LIA UNSAT + De Bruijn verify.
  const capacity = (await evalLion([
    "let",
    [
      [
        "cert",
        [
          "prove",
          {
            kind: ["quote", "lia"],
            sys: [
              "quote",
              [
                { coeffs: [1], rhs: 1 },
                { coeffs: [-1], rhs: -1 },
                { coeffs: [-1], rhs: running - limit - 1 },
              ],
            ],
          },
        ],
      ],
      ["safe", ["=", ["get", "cert", ["quote", "status"]], ["quote", "unsat"]]],
      [
        "valid",
        [
          "if",
          "safe",
          [
            "get",
            ["verify", ["get", "cert", ["quote", "certId"]]],
            ["quote", "ok"],
          ],
          false,
        ],
      ],
    ],
    { safe: "safe", valid: "valid" },
  ])) as { safe: boolean; valid: boolean };
  if (capacity.safe !== true) {
    return null;
  }
  const evidence = whyDb(db, ["dispatch", id]);
  const provenance = extractWhyBaseFacts(evidence);
  const derived = isWhyTreeDerived(evidence);
  const withoutRows = assumeOnDb(
    db,
    [["retract", "finding", id, chosenRow.priority]],
    ["query", ["dispatch", "?i"]]
  ) as readonly { "?i": number }[];
  const without = withoutRows.map((r) => r["?i"]);
  if (
    !(capacity.valid && derived && provenance.length) ||
    without.includes(id)
  ) {
    throw new Error("Unverified schedule");
  }
  return {
    id,
    plan: planned,
    provenance,
    alternative: rows[without[0] ?? -1]?.findingKey ?? null,
  };
};

const git = (root: string, ...args: string[]) => {
  const res = runGitSync(root, args);
  if (!res.ok) {
    throw new Error(res.stderr || "Missing repository evidence");
  }
  return res.stdout.trim();
};
const implementation = /^packages\/core\/src\/.*\.ts$/;
const nonImplementation = /(?:\/tests?\/|\.test\.ts$)/;
const digestLine = /^\d+ blob [a-f0-9]+\s+(\d+)\t(.+)$/;
const observeCorpus = (root: string, sha: string) => {
  const inventory = git(
    root,
    "ls-tree",
    "-rl",
    sha,
    "--",
    "packages/core/src"
  ).split("\n");
  const bytes = inventory.reduce((sum, line) => {
    const match = digestLine.exec(line);
    const path = match?.[2] ?? "";
    return (
      sum +
      (implementation.test(path) && !nonImplementation.test(path)
        ? Number(match?.[1])
        : 0)
    );
  }, 0);
  const corpus = createHash("sha256")
    .update(
      git(
        root,
        "ls-tree",
        "-r",
        sha,
        "--",
        "packages/metrics/corpus",
        "packages/metrics/capability.ts",
        "packages/metrics/src/capability.ts",
        "packages/factory/src/scout.ts",
        "packages/factory/src/engineering.ts",
        "packages/factory/src/ofs-verifier.ts",
        "packages/factory/src/intent-db.ts",
        "packages/factory/src/evidence.ts",
        "packages/factory/src/lion"
      )
    )
    .digest("hex");
  const ids = git(
    root,
    "ls-tree",
    "--name-only",
    `${sha}:packages/metrics/corpus/tasks`
  )
    .split("\n")
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5));
  const run = spawnSync(
    "bun",
    ["run", "packages/metrics/capability.ts", "--json"],
    { cwd: root, encoding: "utf8", env: buildWorkerEnv(), timeout: 120_000 }
  );
  if (
    !(bytes && ids.length) ||
    run.error ||
    !(run.status === 0 || run.status === 1)
  ) {
    throw new Error("No complete capability observation");
  }
  const results = JSON.parse(run.stdout).public.verdicts as Record<
    string,
    { passed: boolean }
  >;
  if (
    Object.keys(results).length !== ids.length ||
    !ids.every((i) => typeof results[i]?.passed === "boolean")
  ) {
    throw new Error("Incomplete capability sample");
  }
  const failed = ids.filter((i) => !results[i]?.passed);
  if ((run.status === 0) !== (failed.length === 0)) {
    throw new Error("Inconsistent capability result");
  }
  return {
    bytes,
    corpus,
    failed,
    passed: ids.length - failed.length,
    total: ids.length,
  };
};

export const observeFindings = async (
  factoryDir: string,
  projectDbPath?: string
) => {
  const scout = await runLocalHealthScout({
    factoryDir,
    projectDbPath: projectDbPath ?? join(factoryDir, "project.json"),
    enqueue: false,
  });
  const findings = new Map(scout.findings.map((f) => [f.findingKey, f]));
  const root = dirname(factoryDir);
  const sha = git(root, "rev-parse", "HEAD");
  const sample = observeCorpus(root, sha);
  for (const id of sample.failed) {
    const findingKey = `capability:${id}`;
    findings.set(findingKey, {
      findingKey,
      source: "metrics",
      severity: "high",
      title: `Restore Lion capability ${id}`,
      goal:
        "Restore the original capability check for " +
        id +
        " without changing the task, oracle or expected result.",
    });
  }
  return { sha, sample, findings };
};

const approved = (t: LiveFactoryTask) => {
  const last = t.stageRuns.findLast((r) => r.stage === "verify");
  return (
    t.status === "completed" &&
    t.mergedAt &&
    verifiedLanding(
      t.baseSha,
      t.headSha,
      t.mergedSha ?? "",
      last?.headSha ?? "",
      last?.acceptedSha ?? "",
      last?.ok === true,
      false
    )
  );
};

export const followUp = (
  root: string,
  sha: string,
  tasks: readonly LiveFactoryTask[],
  keys: ReadonlySet<string>,
  detectorDigest?: string
) =>
  tasks.flatMap((t) => {
    if (!(t.findingKey && t.mergedSha && approved(t))) {
      return [];
    }
    const landing = t.mergedSha;
    const retained = runGitSync(root, [
      "merge-base",
      "--is-ancestor",
      landing,
      sha,
    ]).ok;
    const depth = retained
      ? Number(git(root, "rev-list", "--count", `${landing}..${sha}`))
      : null;
    const status = repairOutcome(
      Boolean(t.revertedAt),
      retained,
      depth !== null && depth > 0,
      t.detectorDigest === detectorDigest,
      keys.has(t.findingKey)
    );
    return [
      {
        task: t.id,
        key: t.findingKey,
        landing,
        depth,
        status,
        mergedAt: t.mergedAt,
      },
    ];
  });

export const runImprovement = async (options: {
  readonly factoryDir: string;
  readonly projectDbPath?: string;
  readonly log: string;
  readonly now: Date;
  readonly orchestrator: FactoryOrchestrator;
  readonly scheduler: FactoryScheduler;
  readonly autoStart: boolean;
  readonly enqueue?: boolean;
  readonly cooling: (key: string) => boolean;
}) => {
  const { factoryDir, log, orchestrator, now } = options;
  const root = dirname(factoryDir);
  mkdirSync(dirname(log), { recursive: true });
  const record = (event: unknown) =>
    appendFileSync(log, `${JSON.stringify(event)}\n`);
  const at = now.toISOString();
  try {
    const before = git(root, "rev-parse", "HEAD");
    const clean = () =>
      !git(root, "status", "--porcelain") &&
      git(root, "rev-parse", "HEAD") === before;
    if (!clean()) {
      const report = {
        checkedAt: at,
        status: "unavailable",
        reason: "working tree has edits",
        healthy: false,
        enqueuedTaskIds: [] as string[],
      };
      record({ at, ...report });
      return report;
    }
    const { sha, sample, findings } = await observeFindings(
      factoryDir,
      options.projectDbPath
    );
    if (!clean() || sha !== before) {
      throw new Error("Observation changed during grading");
    }
    const prior = existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .reverse()
          .map((line) => JSON.parse(line))
          .find(
            (r) => r.status === "observed" && r.sample.corpus === sample.corpus
          )
      : undefined;
    const delta = prior
      ? {
          from: prior.sha,
          capabilities: sample.passed - prior.sample.passed,
          implementationBytes: sample.bytes - prior.sample.bytes,
        }
      : null;
    const tasks = orchestrator.listTasks();
    const outcomes = followUp(
      root,
      sha,
      tasks,
      new Set(findings.keys()),
      sample.corpus
    );
    const engineering = await recordEngineering(
      dirname(log),
      tasks.map(observeTaskRevision),
      options.projectDbPath ?? join(factoryDir, "project.json"),
      { sha, outcomes }
    );
    const health = orchestrator.getMetrics();
    const ordered = [...findings.keys()].sort();
    const requiresReview = ordered.filter(
      (key) => findings.get(key)?.source === "intent"
    );
    const rows = ordered.map((key) => {
      const regressed = outcomes.some(
        (o) => o.key === key && o.status === "regressed"
      );
      const active = tasks.some(
        (t) =>
          t.findingKey === key &&
          activeRepair(
            t.status === "running",
            t.status === "waiting_gate",
            t.status === "completed",
            Boolean(t.mergedAt)
          )
      );
      const deps = key.startsWith("intent:")
        ? ordered.filter((k) => k.startsWith("ofs:"))
        : [];
      return {
        findingKey: key,
        dependencies: deps,
        priority: findingPriority(
          regressed,
          findings.get(key)?.severity === "high"
        ),
        blocked: active || requiresReview.includes(key) || options.cooling(key),
      };
    });
    const recommendation = await chooseFinding(
      rows,
      health.runningWorkers,
      health.maxConcurrentWorkers
    );
    const selected = recommendation ? ordered[recommendation.id] : undefined;
    const finding = selected ? findings.get(selected) : undefined;
    const attempts = tasks
      .filter((t) => t.findingKey)
      .map((t) => ({
        task: t.id,
        key: t.findingKey,
        status: t.status,
        intervened: t.intervened === true,
        attempts: t.stageRuns.length,
        landing: t.mergedSha,
        verification: t.stageRuns
          .filter((r) => r.stage === "verify")
          .map((r) => ({ head: r.headSha, accepted: r.acceptedSha, ok: r.ok })),
      }));
    const report = {
      checkedAt: at,
      status: "observed",
      findings: [...findings.values()],
      engineering,
      healthy: !ordered.length,
      requiresReview,
      selected,
      enqueuedTaskIds: [] as string[],
      skippedCircuitBreaker: health.circuitBreakerOpen,
      deduplicatedCount: rows.filter(
        (r) => r.blocked && !requiresReview.includes(r.findingKey)
      ).length,
    };
    record({
      status: "observed",
      attempts,
      engineering,
      requiresReview,
      at,
      sha,
      rows,
      sample,
      delta,
      outcomes,
      health: health.outcomes,
      recommendation,
      selected,
    });
    if (
      options.enqueue === false ||
      health.circuitBreakerOpen ||
      !(finding && recommendation && clean())
    ) {
      return report;
    }
    const hypothesis =
      "At " +
      sha +
      ", correcting " +
      finding.findingKey +
      " will remove the detection while retaining all " +
      sample.passed +
      " passing capability cases. Reject if the detector still fires, a check is missing, or another behavior regresses.";
    const result = await options.scheduler.enqueueScoutFinding(
      finding.findingKey,
      {
        autoStart: options.autoStart,
        detectorDigest: sample.corpus,
        findingKey: finding.findingKey,
        goal:
          finding.goal +
          engineering.reminders
            .filter((r) => r.key === finding.findingKey)
            .map((r) => `\nRevisit ${r.id}. ${r.action}`)
            .join("") +
          "\nHypothesis: " +
          hypothesis +
          "\nVerified dispatch plan " +
          recommendation.plan.digest +
          " at cost " +
          recommendation.plan.cost +
          "." +
          "\nVerify with the unchanged local Factory and capability corpus. Add a failing property before the repair.",
        recordIntent: false,
        title: finding.title,
        ...(finding.targetPaths ? { targetPaths: finding.targetPaths } : {}),
      },
      now
    );
    record({
      status: result.task ? "proposed" : "deferred",
      at,
      sha,
      key: finding.findingKey,
      hypothesis,
      task: result.task?.id,
    });
    if (result.task) {
      report.enqueuedTaskIds.push(result.task.id);
    }
    return report;
  } catch (error) {
    record({ at, status: "unavailable", reason: String(error).slice(0, 500) });
    throw error;
  }
};
