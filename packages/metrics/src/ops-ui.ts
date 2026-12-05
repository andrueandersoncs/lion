// Generated from specs/metrics/ops-ui.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Thin DOM-free Lion runtime host executing Lion Mission Control directly from packages/metrics/ops/app.lion.json, formal-spec.lion.json, and tla-model.lion.json inside Lion's in-memory LogicDatabase + @lionlang/ui bindings.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { makeUiBindings } from "../../ui/src/bindings.ts";
import type { UiNode } from "../../ui/src/types.ts";
import { cleanGitEnv } from "./git-env.ts";
import type { OpsManagedProcess, OpsSnapshot, OpsTaskItem } from "./ops-snapshot.ts";
import { REPOSITORY } from "./sources.ts";

export interface OpsAutonomyState {
  readonly lastTriggeredAtMs: number;
  readonly researchIntervalMin: number;
}

export interface OpsDraftState {
  readonly inboxDomain: string;
  readonly inboxLevel: string;
  readonly inboxNotes: string;
  readonly inboxTitle: string;
  readonly inboxUrl: string;
  readonly researchModel: string;
  readonly researchRunner: "agy" | "claude";
  readonly researchScheduleMin: string;
  readonly roadmapRunFilter: string;
  readonly taskBlockedBy: string;
  readonly taskId: string;
  readonly taskMagnitude: "XS" | "S" | "M" | "L" | "P-N";
  readonly taskTitle: string;
  readonly workerConcurrency: string;
  readonly workerDrainMerge: boolean;
  readonly workerEffort: string;
  readonly workerModel: string;
  readonly workerOnce: boolean;
  readonly workerRunner: "agy" | "claude";
  readonly workerStrictProcedure: boolean;
  readonly workerTaskFilter: string;
  readonly workerTimeoutSec: string;
  readonly workerVerifyGate: boolean;
  readonly workerWatch: boolean;
}

export interface OpsProofCheckResult {
  readonly detail: string;
  readonly holds: boolean;
  readonly kind: string;
  readonly name: string;
  readonly valid: boolean;
}

export interface OpsUiState {
  readonly activeTab: "merge" | "overview" | "proofs" | "queue" | "researchers" | "workers";
  readonly autonomy: OpsAutonomyState;
  readonly drafts: OpsDraftState;
  readonly roadmapLoading: boolean;
  readonly selectedLiveWorkerId: string | undefined;
  readonly selectedProcessId: string | undefined;
  readonly selectedResearchRunId: string | undefined;
  readonly selectedRunId: string | undefined;
  readonly toast: { readonly message: string; readonly tone: "error" | "ok" | "warn" } | undefined;
}

const UI_BINDINGS: Record<string, unknown> = makeUiBindings();

const CACHED_PROOF_RESULTS: Map<string, readonly OpsProofCheckResult[]> = new Map<string, readonly OpsProofCheckResult[]>();

const INFLIGHT_PROOF_RUNS: Map<string, Promise<readonly OpsProofCheckResult[]>> = new Map<string, Promise<readonly OpsProofCheckResult[]>>();

const resolveLionProgramPath = (repoRoot: string, relPath: string): string => {
  const localPath = join(repoRoot, relPath);
  return existsSync(localPath) ? localPath : join(REPOSITORY, relPath);
};

const loadLionProgram = (repoRoot: string, relPath: string): unknown => {
  return JSON.parse(readFileSync(resolveLionProgramPath(repoRoot, relPath), "utf8"));
};

/** Returns the initial interactive form and tab state for Lion Mission Control. */
export const createDefaultOpsUiState = (): OpsUiState =>
  ({ "activeTab": "overview", "autonomy": { "lastTriggeredAtMs": 0, "researchIntervalMin": 0 }, "drafts": { "inboxDomain": "ai_agents_neurosymbolic", "inboxLevel": "system", "inboxNotes": "", "inboxTitle": "", "inboxUrl": "", "researchModel": "gemini-4-neon-high", "researchRunner": "agy", "researchScheduleMin": "0", "roadmapRunFilter": "all", "taskBlockedBy": "", "taskId": "", "taskMagnitude": "M", "taskTitle": "", "workerConcurrency": "1", "workerDrainMerge": true, "workerEffort": "high", "workerModel": "gemini-4-neon-high", "workerOnce": true, "workerRunner": "agy", "workerStrictProcedure": true, "workerTaskFilter": "", "workerTimeoutSec": "0", "workerVerifyGate": true, "workerWatch": false }, "roadmapLoading": false, "selectedLiveWorkerId": undefined, "selectedProcessId": undefined, "selectedResearchRunId": undefined, "selectedRunId": undefined, "toast": undefined });

/** Evaluates Mission Control's comprehensive Lion formal spec (proof/prove, proof/smt) and TLA+ model (proof/invariant, proof/bmc, proof/liveness, proof/refines) directly in Lion (cached per repoRoot unless force=true). */
export const runOpsFormalVerification = (repoRoot: string = REPOSITORY, force: boolean = false): readonly OpsProofCheckResult[] => {
  const fPath = resolveLionProgramPath(repoRoot, "packages/metrics/ops/formal-spec.lion.json");
  const tPath = resolveLionProgramPath(repoRoot, "packages/metrics/ops/tla-model.lion.json");
  const fMtime = existsSync(fPath) ? (statSync(fPath)).mtimeMs : 0;
  const tMtime = existsSync(tPath) ? (statSync(tPath)).mtimeMs : 0;
  const cacheKey = `${fPath}|${fMtime}|${tPath}|${tMtime}`;
  const cached = force ? undefined : CACHED_PROOF_RESULTS.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  const formalProg = JSON.parse(readFileSync(fPath, "utf8"));
  const tlaProg = JSON.parse(readFileSync(tPath, "utf8"));
  const formalRes = Effect.runSync(run(formalProg, stdlib)) as readonly OpsProofCheckResult[];
  const tlaRes = Effect.runSync(run(tlaProg, stdlib)) as readonly OpsProofCheckResult[];
  const combined = formalRes.concat(tlaRes);
  CACHED_PROOF_RESULTS.set(cacheKey, combined);
  return combined;
};

/** Non-blocking async variant of runOpsFormalVerification running formal-spec.lion.json and tla-model.lion.json in a background bun worker process (cached by mtime and deduplicated per cacheKey) so Mission Control HTTP/SSE requests never block on startup or Verify Models. */
export const runOpsFormalVerificationAsync = async (repoRoot: string = REPOSITORY, force: boolean = false): Promise<readonly OpsProofCheckResult[]> => {
  const fPath = resolveLionProgramPath(repoRoot, "packages/metrics/ops/formal-spec.lion.json");
  const tPath = resolveLionProgramPath(repoRoot, "packages/metrics/ops/tla-model.lion.json");
  const fMtime = existsSync(fPath) ? (statSync(fPath)).mtimeMs : 0;
  const tMtime = existsSync(tPath) ? (statSync(tPath)).mtimeMs : 0;
  const cacheKey = `${fPath}|${fMtime}|${tPath}|${tMtime}`;
  const cached = force ? undefined : CACHED_PROOF_RESULTS.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  const inFlight = INFLIGHT_PROOF_RUNS.get(cacheKey);
  if (!(force) && (inFlight !== undefined)) {
    return await inFlight;
  }
  const evalScript = "import { runOpsFormalVerification } from './packages/metrics/src/ops-ui.ts'; const res = runOpsFormalVerification(process.argv[1], true); process.stdout.write(JSON.stringify(res));";
  const work = new Promise<readonly OpsProofCheckResult[]>(((resolve) => {
  const child = spawn("bun", ["-e", evalScript, repoRoot], { "cwd": REPOSITORY, "env": cleanGitEnv(), "stdio": ["ignore", "pipe", "pipe"] });
  const chunks = [] as string[];
  if (child.stdout !== null) {
    {
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", ((c: unknown) => chunks.push(String(c))));
    }
  }
  let settled: boolean = false;
  const done = (res: readonly OpsProofCheckResult[]) => {
  if (settled) {
    return;
  }
  settled = true;
  INFLIGHT_PROOF_RUNS.delete(cacheKey);
  if (res.length > 0) {
    CACHED_PROOF_RESULTS.set(cacheKey, res);
  }
  return resolve(res);
};
  child.on("error", (() => done(runOpsFormalVerification(repoRoot, force))));
  return child.on("close", ((code: number | null) => {
  try {
    {
      if (code !== 0) {
        {
          done(runOpsFormalVerification(repoRoot, force));
          return;
        }
      }
      const parsed = JSON.parse(chunks.join("")) as readonly OpsProofCheckResult[];
      if (Array.isArray(parsed)) {
        done(parsed);
      } else {
        done(runOpsFormalVerification(repoRoot, force));
      }
    }
  } catch (parseErr) {
    done(runOpsFormalVerification(repoRoot, force));
  }
}));
}));
  INFLIGHT_PROOF_RUNS.set(cacheKey, work);
  return await work;
};

/** Evaluates Lion Mission Control (packages/metrics/ops/app.lion.json) directly inside Lion's in-memory LogicDatabase + @lionlang/ui bindings over the live snapshot and formal proof verdicts. */
export const buildOpsDashboardUi = (snap: OpsSnapshot, state: OpsUiState, proofChecks: readonly OpsProofCheckResult[] = [], repoRoot: string = REPOSITORY): UiNode => {
  const appProg = loadLionProgram(repoRoot, "packages/metrics/ops/app.lion.json") as readonly unknown[];
  const factStmts = [] as unknown[];
  for (const t of snap.tasks) {
    factStmts.push(["fact", ["ops/task", ["quote", t.id], ["quote", t.status], t.isBlocked, t.hasExpiredLease, (t.leaseAgent !== undefined)]]);
  }
  for (const p of snap.processes) {
    factStmts.push(["fact", ["ops/process", ["quote", p.id], ["quote", p.status], (p.exitCode ?? 0)]]);
  }
  for (const w of snap.liveWorkers ?? []) {
    factStmts.push(["fact", ["ops/live_worker", ["quote", w.agentId], ["quote", w.taskId], w.epoch, (w.pid ?? 0), ["quote", w.branch], ["quote", w.phase], w.alive, ["quote", w.source]]]);
  }
  for (const pr of proofChecks) {
    factStmts.push(["fact", ["ops/proof_check", ["quote", pr.name], ["quote", pr.kind], pr.holds, pr.valid, ["quote", pr.detail]]]);
  }
  factStmts.push(["fact", ["ops/budget", snap.budget.spentTodayCents, snap.budget.dailyCapCents, snap.budget.spentWeekCents, snap.budget.weeklyCapCents]]);
  const head = appProg.slice(0, -1);
  const tail = appProg[(appProg.length - 1)];
  const fullProg = (head.concat(factStmts)).concat([tail]);
  const database = new LogicDatabase();
  const env = { ...(stdlib), ...({ ...(UI_BINDINGS), "ops/proof_checks": proofChecks, "ops/snapshot": JSON.parse(JSON.stringify(snap)), "ops/ui_state": JSON.parse(JSON.stringify(state)) }) };
  return Effect.runSync(run(fullProg, env, { database })) as UiNode;
};
