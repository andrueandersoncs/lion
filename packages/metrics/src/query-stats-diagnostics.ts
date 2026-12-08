// Generated from specs/metrics/query-stats-diagnostics.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Opt-in query(..., { stats: true }) slow-query diagnostics and Cartesian-join warning reporting for Unified Project DB, history, and research tooling (zero hot-path overhead when --stats is omitted).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import type { QueryStatsReport } from "@lionlang/core/logic/datomic";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { clampSlowQueryThresholdMs, isSlowQueryReport, shouldCollectQueryStats } from "./profiler-autofix-kernel.ts";

export interface QueryStatsDiagnostic {
  readonly clauseCount: number;
  readonly label: string;
  readonly resultCount: number;
  readonly slow: boolean;
  readonly stats: QueryStatsReport;
  readonly thresholdMs: number;
  readonly topClause?: string | undefined;
  readonly topExpansion: number;
  readonly totalMs: number;
  readonly warningCount: number;
  readonly warnings: readonly string[];
}

export interface OptionalStatsQueryOptions {
  readonly environment?: Readonly<Record<string, unknown>> | undefined;
  readonly label: string;
  readonly slowThresholdMs?: number | undefined;
  readonly stats?: boolean | undefined;
}

export interface OptionalStatsQueryResult {
  readonly diagnostic?: QueryStatsDiagnostic | undefined;
  readonly rows: readonly Record<string, unknown>[];
}

/** Converts a core QueryStatsReport into a slow-query diagnostic record classified by clampSlowQueryThresholdMs and isSlowQueryReport. */
export const summarizeQueryStatsReport = (label: string, report: QueryStatsReport, slowThresholdMs = 25): QueryStatsDiagnostic => {
  const thresholdMs = clampSlowQueryThresholdMs(slowThresholdMs);
  const warnings = report.warnings.map(((w) => w.message));
  const top = report.topExpansions[0];
  const topExpansion = top === undefined ? 0 : top.expansion;
  const topClause = top === undefined ? undefined : top.clause;
  const totalMs = Math.round((report.totalMs * 100)) / 100;
  const slow = isSlowQueryReport(report.totalMs, warnings.length, thresholdMs);
  return { "clauseCount": report.clauses.length, label, "resultCount": report.resultCount, slow, "stats": report, thresholdMs, topClause, topExpansion, totalMs, "warningCount": warnings.length, warnings };
};

/** Extracts a QueryStatsReport from a { rows, stats } envelope produced by Lion query(..., { stats: true }). */
export const extractQueryStatsFromResult = (value: unknown): QueryStatsReport | undefined => {
  if (((typeof value) !== "object") || (value === null) || Array.isArray(value)) {
    return undefined;
  }
  const rec = value as Record<string, unknown>;
  const st = rec.stats;
  if (!(Array.isArray(rec.rows)) || ((typeof st) !== "object") || (st === null) || Array.isArray(st)) {
    return undefined;
  }
  const stRec = st as Record<string, unknown>;
  if (Array.isArray(stRec.clauses) && ((typeof stRec.totalMs) === "number") && ((typeof stRec.resultCount) === "number")) {
    return st as QueryStatsReport;
  }
  return undefined;
};

/** Attaches { stats: true } to a top-level Lion ["query", ...] expression without mutating the original program. */
export const injectStatsOptionIntoQueryForm = (program: unknown): unknown => {
  if (!(Array.isArray(program)) || (program[0] !== "query")) {
    return program;
  }
  if (program.length === 2) {
    return ["query", program[1], { "stats": true }];
  }
  if (program.length === 3) {
    {
      const opt = program[2];
      if (((typeof opt) === "object") && (opt !== null) && !(Array.isArray(opt))) {
        return ["query", program[1], Object.assign({  }, (opt as Record<string, unknown>), { "stats": true })];
      }
    }
  }
  return program;
};

/** Runs a Lion Datalog query against database with opt-in { stats: true } diagnostics strictly gated by shouldCollectQueryStats. */
export const runQueryWithOptionalStats = (database: LogicDatabase, goal: unknown, options: OptionalStatsQueryOptions): Effect.Effect<OptionalStatsQueryResult, unknown> =>
  Effect.gen(function* () {
  const env = (options.environment ?? stdlib) as Record<string, unknown>;
  const collect = shouldCollectQueryStats((options.stats === true));
  if (!(collect)) {
    {
      const plainRows = yield* run((["query", goal] as never), env, { database });
      return { "rows": ((plainRows ?? []) as readonly Record<string, unknown>[]) };
    }
  }
  const envelope = yield* run((["query", goal, { "stats": true }] as never), env, { database });
  const rec = envelope as { readonly rows?: readonly Record<string, unknown>[]; readonly stats?: QueryStatsReport };
  const rows = rec.rows ?? [];
  const stats = rec.stats;
  if (stats === undefined) {
    return { rows };
  }
  return { "diagnostic": summarizeQueryStatsReport(options.label, stats, (options.slowThresholdMs ?? 25)), rows };
});

/** Formats QueryStatsDiagnostic records into concise human-readable slow-query diagnostic lines. */
export const formatQueryStatsDiagnostics = (diagnostics: readonly QueryStatsDiagnostic[], slowOnly = false): string => {
  const items = slowOnly ? diagnostics.filter(((d) => d.slow)) : diagnostics;
  if (items.length === 0) {
    return slowOnly ? "Query stats: 0 slow queries detected.\n" : "Query stats: 0 queries profiled.\n";
  }
  const lines = [`Query stats (${items.length} queries):`] as string[];
  for (const d of items) {
    {
      const tag = d.slow ? "[SLOW]" : "[ok]";
      const warnText = d.warningCount > 0 ? ` warnings=${d.warnings.join("; ")}` : "";
      lines.push(`  ${tag} ${d.label}: ${d.totalMs.toFixed(2)}ms rows=${d.resultCount} clauses=${d.clauseCount} maxExp=x${d.topExpansion.toFixed(2)}${warnText}`);
    }
  }
  return `${lines.join("\n")}\n`;
};
