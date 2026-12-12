/**
 * Unified Lion language quality scoreboard running core measurement instruments (`measure`, `capability`, `oracle`, `variants`, `bench`, `scale`) and optionally printing JSON (`--json`). Supports pinned judge via `LION_CLI`.
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { runMetricsCli, table } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

interface InstrumentResult {
  readonly data: Record<string, unknown>;
  readonly durationMs: number;
  readonly name: string;
  readonly ok: boolean;
}

const cliArgs = runMetricsCli(
  { knownFlags: ["json", "quick"], name: "scoreboard" },
  process.argv.slice(2)
);

const runJsonTool = (
  name: string,
  script: string,
  extraArgs: readonly string[] = []
): InstrumentResult => {
  const t0 = Date.now();
  const res = spawnSync("bun", ["run", script, ...extraArgs, "--json"], {
    cwd: REPOSITORY,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 16 * 1024 * 1024,
  });
  const durationMs = Date.now() - t0;
  let data: Record<string, unknown> = {};
  if (res.status === 0 && res.stdout.trim().length > 0) {
    try {
      data = JSON.parse(res.stdout) as Record<string, unknown>;
    } catch {
      return {
        data: { raw: res.stdout.slice(0, 200) },
        durationMs,
        name,
        ok: false,
      };
    }
  }
  return {
    data,
    durationMs,
    name,
    ok: res.status === 0,
  };
};

const quick = cliArgs.flag("quick");
const asJson = cliArgs.flag("json");

const tools: readonly (readonly [string, string, (readonly string[])?])[] =
  quick
    ? [
        ["measure", "packages/metrics/measure.ts"],
        ["surface", "packages/metrics/surface.ts"],
        ["capability", "packages/metrics/capability.ts"],
        ["oracle", "packages/metrics/oracle.ts"],
        ["variants", "packages/metrics/variants.ts"],
        ["decisions", "packages/metrics/decision-audit.ts", ["--stats"]],
      ]
    : [
        ["measure", "packages/metrics/measure.ts"],
        ["surface", "packages/metrics/surface.ts"],
        ["capability", "packages/metrics/capability.ts"],
        ["oracle", "packages/metrics/oracle.ts"],
        ["variants", "packages/metrics/variants.ts"],
        ["decisions", "packages/metrics/decision-audit.ts", ["--stats"]],
        ["bench", "packages/metrics/bench.ts"],
        ["scale", "packages/metrics/scale.ts"],
      ];

const results = tools.map(([name, script, extraArgs]) =>
  runJsonTool(name, script, extraArgs)
);
const allOk = results.every((r) => r.ok);

const appendScoreboardTelemetry = (): void => {
  try {
    const common = spawnSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: REPOSITORY,
      encoding: "utf8",
    });
    if (common.status !== 0 || common.stdout.trim().length === 0) {
      return;
    }
    const gitCommonDir = common.stdout.trim();
    const outPath = join(
      gitCommonDir.startsWith("/")
        ? gitCommonDir
        : join(REPOSITORY, gitCommonDir),
      "lion-factory-metrics.jsonl"
    );
    mkdirSync(dirname(outPath), { recursive: true });
    const head = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: REPOSITORY,
      encoding: "utf8",
    });
    const surface = results.find((r) => r.name === "surface")?.data;
    const measure = results.find((r) => r.name === "measure")?.data;
    const firstMeasure = (Array.isArray(measure) ? measure[0] : measure) as
      | Record<string, unknown>
      | undefined;
    const code = firstMeasure?.code as Record<string, unknown> | undefined;
    const entry = {
      allOk,
      cliFlags: surface?.cliFlagCount ?? null,
      configFiles: surface?.configFileCount ?? null,
      coreLoc: code?.lines ?? null,
      envKnobs: surface?.envKnobCount ?? null,
      kind: "scoreboard",
      quick,
      ...(head.status === 0 && head.stdout.trim().length > 0
        ? { sha: head.stdout.trim() }
        : {}),
      surfaceTotal: surface?.total ?? null,
      ts: new Date().toISOString(),
    };
    appendFileSync(outPath, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    // Best-effort longitudinal telemetry append.
  }
};
appendScoreboardTelemetry();

const summarizeMetric = (r: InstrumentResult): string => {
  if (!r.ok) {
    return "FAILED";
  }
  const d = r.data;
  if (r.name === "measure") {
    const first = (Array.isArray(d) ? d[0] : d) as
      | Record<string, unknown>
      | undefined;
    const code = first?.code as Record<string, unknown> | undefined;
    const semantics = first?.semantics as Record<string, unknown> | undefined;
    const grid = semantics?.grid as Record<string, unknown> | undefined;
    return `core LOC=${String(code?.lines ?? "?")} exceptions=${String(grid?.exceptions ?? "?")}`;
  }
  if (r.name === "surface") {
    return `flags=${String(d.cliFlagCount ?? "?")} env=${String(d.envKnobCount ?? "?")} configs=${String(d.configFileCount ?? "?")} total=${String(d.total ?? "?")}`;
  }
  if (r.name === "capability") {
    const pub = d.public as
      | {
          scores?: readonly { pillar: string; passed: number; total: number }[];
        }
      | undefined;
    const scores = pub?.scores ?? [];
    const passed = scores.reduce((a, s) => a + s.passed, 0);
    const total = scores.reduce((a, s) => a + s.total, 0);
    return `${passed}/${total} public tasks passed`;
  }
  if (r.name === "oracle") {
    const count = Array.isArray(d.disagreements)
      ? d.disagreements.length
      : Number(d.disagreements ?? 0);
    return `cases=${String(d.cases ?? "?")} disagreements=${count}`;
  }
  if (r.name === "variants") {
    const warned = Array.isArray(d.warned) ? d.warned.length : 0;
    return `programs=${String(d.programs ?? "?")} warnings=${warned}`;
  }
  if (r.name === "decisions") {
    const runs = Number(d.totalAuditRuns ?? 0);
    const diffs = Number(d.uniqueDiffs ?? 0);
    const due = d.reviewDue === true ? " [REVIEW DUE]" : "";
    return `runs=${runs} diffs=${diffs}${due}`;
  }
  if (r.name === "bench") {
    return `totalMs=${String(d.totalMs ?? "?")}`;
  }
  if (r.name === "scale") {
    const rows = Array.isArray(d.workloads) ? d.workloads.length : 0;
    return `workloads=${rows} ok=${String(d.ok ?? true)}`;
  }
  return "ok";
};

if (asJson) {
  console.log(
    JSON.stringify(
      {
        judge: process.env.LION_CLI ?? "local",
        ok: allOk,
        results: Object.fromEntries(
          results.map((r) => [
            r.name,
            { durationMs: r.durationMs, ok: r.ok, ...r.data },
          ])
        ),
      },
      null,
      2
    )
  );
} else {
  console.log(`Lion Scoreboard (judge: ${process.env.LION_CLI ?? "local"})`);
  console.log(
    table([
      ["Instrument", "Status", "Time", "Summary"],
      ...results.map((r) => [
        r.name,
        r.ok ? "PASS" : "FAIL",
        `${r.durationMs}ms`,
        summarizeMetric(r),
      ]),
    ])
  );
}

if (!allOk) {
  process.exitCode = 1;
}
