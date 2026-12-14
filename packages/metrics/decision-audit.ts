/**
 * CLI entrypoint for Lion's clean-context Agent Decision Documentation Protocol:
 *
 *   bun run decisions:audit [--base <ref>] [--commit <sha>] [--model <id>] [--intent <text>] [--no-cache] [--json]
 *   bun run decisions:bench [--model <id>] [--no-cache] [--json]
 *   bun run decisions:replay [--limit <n>] [--model <id>] [--no-cache] [--json]
 *   bun run decisions:stats [--json]
 */

import { spawnSync } from "node:child_process";

import { join } from "node:path";
import {
  auditCalibration,
  calibrationDigest,
  validateCalibration,
} from "./src/audit-calibration.ts";
import { requireCoverage } from "./src/coverage.ts";
import {
  AUDIT_PROMPT_VERSION,
  aggregateTelemetryStats,
  DEFAULT_AUDIT_MODEL,
  filterAuditDiff,
  readTelemetry,
  resolveGitCommonDir,
  runDecisionAudit,
} from "./src/decision-audit.ts";
import type { BenchCase } from "./src/decision-calibration.ts";
import {
  loadDecisionLedger,
  readDecisionProtocolPhase,
  validateDecisionRecords,
} from "./src/decision-schema.ts";
import { cleanGitEnv, writeFileAtomic } from "./src/git-env.ts";
import { parseOptionalNum, runMetricsCli, table } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

const args = runMetricsCli(
  {
    knownFlags: ["bench", "json", "no-cache", "replay", "stats"],
    name: "decision-audit",
    options: ["base", "commit", "intent", "limit", "model"],
  },
  process.argv.slice(2)
);

const modeCount = ["bench", "replay", "stats"].filter(args.flag).length;
const fields = ["base", "commit", "intent", "model", "limit"];
if (
  modeCount > 1 ||
  args.rest.length ||
  fields.some(
    (name) =>
      args.optionAll(name).length > 1 ||
      args.option(name)?.trim() === "" ||
      args.option(name)?.startsWith("--")
  ) ||
  (args.option("base") && args.option("commit")) ||
  (modeCount &&
    ["base", "commit", "intent"].some(
      (name) => args.option(name) !== undefined
    )) ||
  (args.flag("stats") && (args.flag("no-cache") || args.option("model"))) ||
  (args.option("limit") !== undefined && !args.flag("replay"))
) {
  throw new Error("Ambiguous or incomplete audit scope");
}
const asJson = args.flag("json");
const noCache = args.flag("no-cache");
const model = args.option("model");

const gitDiff = (gitArgs: readonly string[]): string => {
  const res = spawnSync("git", gitArgs, {
    cwd: REPOSITORY,
    env: cleanGitEnv(),
    maxBuffer: 16 * 1024 * 1024,
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    throw new Error(`git ${gitArgs.join(" ")} failed: ${res.stderr}`);
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    res.stdout
  );
};

const pct = (value: number | undefined): string =>
  value === undefined ? "n/a" : `${(value * 100).toFixed(1)}%`;

const currentStats = (path: string) => {
  const rows = readTelemetry(path);
  const current = rows.filter(
    (row) => row.coverage?.promptVersion === AUDIT_PROMPT_VERSION
  );
  return {
    ...aggregateTelemetryStats(current),
    excludedLegacyRuns: rows.length - current.length,
  };
};
if (args.flag("stats")) {
  const logPath = join(
    resolveGitCommonDir(REPOSITORY),
    "lion-decision-audit.jsonl"
  );
  const stats = currentStats(logPath);
  if (asJson) {
    console.log(JSON.stringify(stats, null, 2));
  } else {
    console.log(
      table([
        ["Metric", "Value", "Healthy Band"],
        [
          "Excluded previous protocol runs",
          String(stats.excludedLegacyRuns),
          "—",
        ],
        ["Total audit runs", String(stats.totalAuditRuns), "—"],
        ["Unique audited diffs", String(stats.uniqueDiffs), "Review at >= 20"],
        ["Cache hit rate", pct(stats.cacheHitRate), "65%–85%"],
        [
          "Median cold latency",
          stats.medianColdMs === undefined
            ? "n/a"
            : `${(stats.medianColdMs / 1000).toFixed(1)}s`,
          "4–15s",
        ],
        ["Avg cold tokens", String(stats.avgTokens), "—"],
        ["Blocker run rate", pct(stats.blockerRunRate), "5%–35%"],
        ["Grounding rate", pct(stats.groundingRate), ">= 95%"],
        [
          "Code-fix-after-blocker",
          `${pct(stats.codeFixAfterBlockerRate)} (${stats.codeFixAfterBlockerCount} code / ${stats.proseOnlyAfterBlockerCount} prose)`,
          "25%–50%",
        ],
        [
          "Model-override false positives",
          `${pct(stats.modelOverrideRate)} (${stats.modelOverrideCount})`,
          "< 15%",
        ],
      ])
    );
    if (stats.reviewDue) {
      console.log(
        "\n[REVIEW DUE] >= 20 unique diffs audited. Evaluate Keep / Tune / Kill criteria in .lion/decisions/decision-protocol.json."
      );
    }
  }
  process.exit(0);
}

const auditModel = model ?? process.env.LION_AUDIT_MODEL ?? DEFAULT_AUDIT_MODEL;
if (args.flag("bench")) {
  const { digest, path, cases, ids } = auditCalibration(auditModel);
  if (noCache) {
    writeFileAtomic(path, "null");
  }
  const results = cases.map((c) => {
    const res = runDecisionAudit({
      decisions: c.decisions,
      intent: c.intent,
      mode: "bench",
      model,
      noCache,
      rawDiff: c.diff,
      recordTelemetry: false,
      repoRoot: REPOSITORY,
    });
    const actualOutcome = res.blockers.length > 0 ? "blocker" : "clean";
    const categoryMatched =
      c.expected_categories.length === 0 ||
      res.blockers.some((b) => c.expected_categories.includes(b.category));
    const passed =
      !(res.skippedReason || res.droppedFindings.length) &&
      actualOutcome === c.expected_outcome &&
      categoryMatched;
    return {
      actualBlockers: res.blockers.length,
      warnings: res.warnings.map((w) => w.category),
      actualCategories: [...new Set(res.blockers.map((b) => b.category))],
      actualOutcome,
      dropped: res.droppedFindings.length,
      durationMs: res.durationMs,
      expectedOutcome: c.expected_outcome,
      id: c.id,
      kind: c.kind,
      passed,
      title: c.title,
      totalTokens: res.totalTokens,
    };
  });

  const byKind = (kind: BenchCase["kind"]) => {
    const subset = results.filter((r) => r.kind === kind);
    const hits = subset.filter((r) => r.passed).length;
    return {
      hits,
      rate: subset.length === 0 ? 0 : hits / subset.length,
      total: subset.length,
    };
  };

  const omission = byKind("omitted_decision");
  const laundering = byKind("incidental_laundering");
  const controls = results.filter((r) => r.expectedOutcome === "clean");
  const fpRate =
    controls.filter((r) => r.actualBlockers > 0).length / controls.length;
  const summary = {
    digest,
    cleanNegativeFalsePositiveRate: fpRate,
    comparison: {
      singleton: byKind("singleton"),
      padding: byKind("padding"),
      unsupportedStop: byKind("unsupported_stop"),
    },
    promptVersion: AUDIT_PROMPT_VERSION,
    incidentalLaunderingRecall: laundering.rate,
    model: model ?? process.env.LION_AUDIT_MODEL ?? DEFAULT_AUDIT_MODEL,
    omissionRecall: omission.rate,
    passed: results.filter((r) => r.passed).length,
    results,
    total: results.length,
  };

  if (noCache && summary.passed === summary.total) {
    validateCalibration(summary, digest, ids);
    if (digest !== calibrationDigest(REPOSITORY, auditModel)) {
      throw new Error("Calibration inputs changed during benchmark");
    }
    writeFileAtomic(path, JSON.stringify(summary));
  }
  if (asJson) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`Decision Audit Benchmark (${summary.model})\n`);
    console.log(
      table([
        ["Case", "Kind", "Expected", "Actual", "Dropped", "Time", "Pass"],
        ...results.map((r) => [
          r.id,
          r.kind,
          r.expectedOutcome,
          `${r.actualOutcome} (${r.actualBlockers})`,
          String(r.dropped),
          `${(r.durationMs / 1000).toFixed(1)}s`,
          r.passed ? "PASS" : "FAIL",
        ]),
      ])
    );
    console.log(
      `\nSummary: ${summary.passed}/${summary.total} passed | Omission recall: ${pct(omission.rate)} (${omission.hits}/${omission.total}) | Laundering recall: ${pct(laundering.rate)} (${laundering.hits}/${laundering.total}) | Clean FP rate: ${pct(fpRate)}`
    );
  }
  process.exit(results.length > 0 && summary.passed === summary.total ? 0 : 1);
}

if (args.flag("replay")) {
  const limit = parseOptionalNum(args.option("limit") ?? "15");
  if (limit === undefined || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error("Expected a positive replay limit");
  }
  const logOut = gitDiff([
    "log",
    `-${limit}`,
    "--no-merges",
    "--format=%H\t%s",
  ]);
  const commits = logOut
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const tab = line.indexOf("\t");
      return {
        sha: line.slice(0, tab),
        subject: line.slice(tab + 1),
      };
    });

  const rows = commits.map((commit) => {
    const rawDiff = gitDiff([
      "-c",
      "core.quotePath=false",
      "show",
      "--no-renames",
      "--format=",
      commit.sha,
    ]);
    const res = runDecisionAudit({
      decisions: [],
      intent: commit.subject,
      mode: "replay",
      model,
      noCache,
      rawDiff,
      recordTelemetry: false,
      repoRoot: REPOSITORY,
    });
    return {
      blockers: res.blockers,
      dropped: res.droppedFindings.length,
      durationMs: res.durationMs,
      files: res.filesAudited.length,
      sha: commit.sha.slice(0, 9),
      skipped: res.skippedReason !== undefined,
      subject: commit.subject,
      warnings: res.warnings.length,
    };
  });

  if (asJson) {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    console.log(
      `Historical Commit Replay (${rows.length} commits, model=${model ?? process.env.LION_AUDIT_MODEL ?? DEFAULT_AUDIT_MODEL})\n`
    );
    console.log(
      table([
        ["Commit", "Files", "Blockers", "Warn", "Drop", "Time", "Subject"],
        ...rows.map((r) => [
          r.sha,
          String(r.files),
          String(r.blockers.length),
          String(r.warnings),
          String(r.dropped),
          r.skipped ? "skip" : `${(r.durationMs / 1000).toFixed(1)}s`,
          r.subject.slice(0, 56),
        ]),
      ])
    );
    for (const r of rows) {
      if (r.blockers.length === 0) {
        continue;
      }
      console.log(`\n[${r.sha}] ${r.subject}`);
      for (const b of r.blockers) {
        console.log(
          `  - [${b.category}] ${b.file} (${b.symbol_or_line}): ${b.explanation}`
        );
      }
    }
  }
  process.exit(0);
}

// Default mode: audit current diff (or --commit <sha>)
const commitSha = args.option("commit");
const baseRef = args.option("base") ?? "HEAD";
const resolveCommit = () =>
  gitDiff([
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${commitSha ?? baseRef}^{commit}`,
  ]).trim();
const revision = resolveCommit();
const readPatch = (names = false) => {
  if (
    !names &&
    commitSha === undefined &&
    gitDiff(["ls-files", "--others", "--exclude-standard", "-z"])
  ) {
    throw new Error(
      "Untracked files are outside the Git patch. Stage intended changes or audit an explicit commit."
    );
  }

  const action =
    commitSha === undefined
      ? ["diff"]
      : ["show", "--format=", "--diff-merges=first-parent"];
  return gitDiff([
    "-c",
    "core.quotePath=false",
    ...action,
    "--no-relative",
    "--ignore-submodules=none",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--no-renames",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    ...(names ? ["--name-only", "-z"] : []),
    revision,
    "--",
  ]);
};
const rawDiff = readPatch();
requireCoverage(
  "Git patch",
  readPatch(true).split("\0").filter(Boolean),
  filterAuditDiff(rawDiff, "all").files
);

const decisions = loadDecisionLedger(REPOSITORY);
const schemaIssues = validateDecisionRecords(decisions);

const current = rawDiff ? auditCalibration(auditModel) : undefined;
current?.requireFresh();
const result = runDecisionAudit({
  calibration: current?.digest,
  decisions,
  intent: args.option("intent"),
  mode: "audit",
  model,
  noCache,
  rawDiff,
  checkFresh: () => {
    current?.requireFresh();
    if (
      revision !== resolveCommit() ||
      rawDiff !== readPatch() ||
      JSON.stringify(decisions) !==
        JSON.stringify(loadDecisionLedger(REPOSITORY))
    ) {
      throw new Error(
        "Audit inputs changed during review. Rerun on a stable snapshot."
      );
    }
  },
  recordTelemetry: true,
  repoRoot: REPOSITORY,
});

const telemetryLogPath = join(
  resolveGitCommonDir(REPOSITORY),
  "lion-decision-audit.jsonl"
);
const liveStats = currentStats(telemetryLogPath);
const phase3ReviewDue =
  liveStats.reviewDue &&
  readDecisionProtocolPhase(REPOSITORY) === "phase-2-20-task-trial";

if (asJson) {
  console.log(
    JSON.stringify(
      { liveStats, phase3ReviewDue, result, schemaIssues },
      null,
      2
    )
  );
} else {
  if (schemaIssues.length > 0) {
    console.error("Decision schema violations:");
    for (const issue of schemaIssues) {
      console.error(`  - [${issue.id}] ${issue.message}`);
    }
  }
  console.log(
    `${result.skippedReason ? "SKIPPED (no patch) " : ""}Decision audit (${result.model}, ${result.cacheHit ? "cache-hit" : `${(result.durationMs / 1000).toFixed(1)}s`}, ${result.filesAudited.length} file(s), ${result.coverage.length} acknowledged part(s), ${Buffer.byteLength(rawDiff)} bytes): ${result.blockers.length} blocker(s), ${result.warnings.length} warning(s), ${result.droppedFindings.length} ungrounded dropped.`
  );
  for (const b of result.blockers) {
    console.error(
      `  BLOCKER [${b.category}] ${b.file} (${b.symbol_or_line}): ${b.explanation}\n    excerpt: ${b.diff_excerpt}`
    );
  }
  for (const w of result.warnings) {
    console.log(
      `  WARNING [${w.category}] ${w.file} (${w.symbol_or_line}): ${w.explanation}`
    );
  }
  if (phase3ReviewDue) {
    console.log(
      `\n[PHASE 3 REVIEW DUE] ${liveStats.uniqueDiffs} unique diffs audited (code-fix-after-blocker=${pct(liveStats.codeFixAfterBlockerRate)}, model-override-fp=${pct(liveStats.modelOverrideRate)}, cache-hit=${pct(liveStats.cacheHitRate)}).`
    );
    console.log(
      "  AGENT ACTION: Run `bun run decisions:stats` and include the Phase 3 Keep / Tune / Prune scorecard and recommendation in your chat reply to the user (then update `phase` in `.lion/decisions/decision-protocol.json` once decided)."
    );
  }
}

process.exit(
  schemaIssues.length > 0 ||
    result.blockers.length > 0 ||
    result.droppedFindings.length > 0
    ? 1
    : 0
);
