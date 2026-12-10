/**
 * Zero-WAL-replay (<20ms) CLI entrypoint (`bun run record-iteration`) invoked by .husky/pre-commit and inner-loop scripts to record wall-clock phase and total iteration durations into <git-common-dir>/lion-project.sqlite.
 */

import type { CoordIterationTimingInput } from "@lionlang/cli/runtime";
import {
  readIterationSpeedSummary,
  recordIterationTimingsBatchSafe,
} from "./src/iteration-speed-telemetry.ts";
import { resolveSharedProjectDbPath } from "./src/project-db-collectors.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { finalizeAndQueueSessionSlowestAspect } from "./src/session-bottleneck.ts";
import { REPOSITORY } from "./src/sources.ts";

/** Parses comma-separated phase:durationMs pairs into structured timing inputs. */
export const parsePhasePairs = (
  rawPhases: string,
  loopKind: string,
  ok: boolean,
  source: string,
  branch: string,
  detail: string,
  recordedAtMs: number
): readonly CoordIterationTimingInput[] => {
  const out = [] as CoordIterationTimingInput[];
  const trimmed = rawPhases.trim();
  if (trimmed.length === 0) {
    return out;
  }
  for (const part of trimmed.split(",")) {
    const tok = part.trim();
    const sep = tok.indexOf(":");
    if (sep <= 0) {
      continue;
    }
    const phase = tok.slice(0, sep).trim();
    const ms = Number(tok.slice(sep + 1).trim());
    if (phase.length > 0 && Number.isFinite(ms) && ms >= 0) {
      out.push({
        branch,
        detail,
        durationMs: Math.round(ms),
        loopKind,
        ok,
        phase,
        recordedAtMs,
        source,
      });
    }
  }
  return out;
};

/** Parses CLI flags (--loop, --phase, --ms, --total-ms, --phases, --ok, --source, --detail, --branch, --store, --status, --json, --finalize-session, --session-id, --session-kind) and records, summarizes, or finalizes post-session slowest-aspect optimization tasks. */
export const runRecordIterationCli = async (
  argv: readonly string[] = process.argv.slice(2)
): Promise<number> => {
  const args = readArguments(argv, [
    "loop",
    "phase",
    "ms",
    "total-ms",
    "phases",
    "ok",
    "source",
    "detail",
    "branch",
    "store",
    "session-id",
    "session-kind",
  ]);
  assertKnownFlags("record-iteration", args, [
    "status",
    "json",
    "finalize-session",
  ]);
  const loopKind = args.option("loop") ?? "inner_loop";
  const phase = args.option("phase") ?? "total";
  const msRaw = args.option("ms");
  const totalMsRaw = args.option("total-ms");
  const ms = msRaw === undefined ? -1 : Number(msRaw);
  const totalMs = totalMsRaw === undefined ? -1 : Number(totalMsRaw);
  const phasesRaw = args.option("phases") ?? "";
  const okRaw = args.option("ok");
  const ok = okRaw !== "0" && okRaw !== "false";
  const source = args.option("source") ?? "cli";
  const detail = args.option("detail") ?? "";
  const branch = args.option("branch") ?? "";
  const storePath = args.option("store");
  const statusOnly = args.flag("status");
  const asJson = args.flag("json");
  const finalizeSession = args.flag("finalize-session");
  const sessionId = args.option("session-id") ?? "cli-session";
  const sessionKind = args.option("session-kind") ?? "interactive_session";
  if (finalizeSession) {
    const finRes = await finalizeAndQueueSessionSlowestAspect(
      REPOSITORY,
      storePath,
      { branch, sessionId, sessionKind }
    );
    if (asJson) {
      console.log(JSON.stringify(finRes, null, 2));
    } else {
      console.log(
        `Finalized session ${sessionId} | enqueued=${finRes.drain.enqueuedTaskIds.join(",")}`
      );
    }
    return 0;
  }
  if (statusOnly) {
    const targetStore = storePath ?? resolveSharedProjectDbPath(REPOSITORY);
    const summary = readIterationSpeedSummary(targetStore, 1000);
    if (asJson) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(
        `Iteration Speed Index: ${summary.speedIndexPct >= 0 ? `${summary.speedIndexPct}%` : "Pending"} | Trend: ${summary.overallTrend} (${summary.overallTrendDeltaPct}%) | Samples: ${summary.totalSamples}`
      );
    }
    return 0;
  }
  const now = Date.now();
  const batch = [] as CoordIterationTimingInput[];
  for (const item of parsePhasePairs(
    phasesRaw,
    loopKind,
    ok,
    source,
    branch,
    detail,
    now
  )) {
    batch.push(item);
  }
  if (Number.isFinite(totalMs) && totalMs >= 0) {
    batch.push({
      branch,
      detail,
      durationMs: Math.round(totalMs),
      loopKind,
      ok,
      phase: "total",
      recordedAtMs: now,
      source,
    });
  }
  if (Number.isFinite(ms) && ms >= 0) {
    batch.push({
      branch,
      detail,
      durationMs: Math.round(ms),
      loopKind,
      ok,
      phase,
      recordedAtMs: now,
      source,
    });
  }
  recordIterationTimingsBatchSafe(batch, { branch, storePath });
  return 0;
};

if (import.meta.main) {
  process.exitCode = await runRecordIterationCli();
}
