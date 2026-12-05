// Generated from specs/metrics/ops-ui.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Thin DOM-free Lion runtime host executing Lion Mission Control directly from packages/metrics/ops/app.lion.json, formal-spec.lion.json, and tla-model.lion.json inside Lion's in-memory LogicDatabase + @lionlang/ui bindings.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { makeUiBindings } from "../../ui/src/bindings.ts";
import type { UiNode } from "../../ui/src/types.ts";
import { type OpsInboxItem, type OpsManagedProcess, type OpsSnapshot, type OpsTaskItem, readResearchExplorerHtml } from "./ops-snapshot.ts";
import { REPOSITORY } from "./sources.ts";

export interface OpsAutonomyState {
  readonly autoLandBranches: boolean;
  readonly lastAutoLandAtMs: number;
  readonly lastMergeSweepAtMs: number;
  readonly lastTriggeredAtMs: number;
  readonly mergeSweepIntervalMin: number;
  readonly researchIntervalMin: number;
}

export interface OpsDraftState {
  readonly inboxDomain: string;
  readonly inboxLevel: string;
  readonly inboxNotes: string;
  readonly inboxRelatedUrls: string;
  readonly inboxTitle: string;
  readonly inboxUrl: string;
  readonly mergeSweepScheduleMin: string;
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
  readonly workerRunner: "agy" | "claude" | "lion";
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

export const OPS_INDEX_HTML: string = "<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\" />\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n  <title>Lion Mission Control</title>\n  <link rel=\"stylesheet\" href=\"/ui-styles.css\" />\n</head>\n<body>\n  <main id=\"lion-live-root\" data-api-base=\"/api/ops\" data-lion-tab-hash=\"1\" data-theme=\"light\"></main>\n  <script src=\"/ops-shell.js\" defer></script>\n</body>\n</html>\n";

export const OPS_EXTRA_CSS: string = "\nbody { margin: 0; background: var(--lion-bg, #faf8f4); color: var(--lion-fg, #1c1917); font-family: system-ui, -apple-system, sans-serif; }\n.ops-shell { max-width: 1320px; margin: 0 auto; padding: 20px 20px 64px; }\n.ops-topbar { flex-wrap: wrap; justify-content: space-between; }\n.ops-nav-tabs { flex-wrap: wrap; }\n.ops-toast-bar { position: sticky; top: 8px; z-index: 60; align-items: stretch; background: var(--lion-bg, #faf8f4); border-radius: 10px; box-shadow: 0 4px 16px rgba(28, 25, 23, 0.14); padding: 4px; }\n.ops-toast-bar > :first-child { flex: 1 1 auto; }\n.ops-toast-wrap { position: sticky; top: 8px; z-index: 60; }\n.lion-ui-badge { white-space: nowrap; overflow-x: hidden; text-overflow: ellipsis; }\n.ops-proofs-table td:first-child, [data-ui-key=\"ops-proofs-table\"] td:first-child { white-space: nowrap; overflow-x: hidden; text-overflow: ellipsis; }\n.ops-btn-link, [data-ui-key=\"ops-rr-src-link\"] { display: inline-flex; align-items: center; padding: 0.42rem 0.85rem; border: 1px solid var(--lion-ui-border-strong, rgba(28, 25, 23, 0.2)); border-radius: 999px; text-decoration: none; font-size: 0.82rem; font-weight: 550; color: var(--lion-ui-fg, #1c1917); background: var(--lion-ui-surface, #fdfcf9); }\n.ops-btn-link:hover, [data-ui-key=\"ops-rr-src-link\"]:hover { border-color: var(--lion-ui-accent, #b45309); color: var(--lion-ui-accent, #b45309); }\n.ops-report-body { max-height: 540px; overflow-y: auto; padding: 14px 16px; border: 1px solid var(--lion-ui-border, rgba(28, 25, 23, 0.1)); border-radius: 8px; background: var(--lion-ui-surface-inset, #f3efe8); }\n.ops-report-bullet { padding-left: 12px; }\n@media (min-width: 600px) and (max-width: 860px) { .ops-kpi-grid { grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); } }\n";

const resolveLionProgramPath = (repoRoot: string, relPath: string): string => {
  const localPath = join(repoRoot, relPath);
  return existsSync(localPath) ? localPath : join(REPOSITORY, relPath);
};

const loadLionProgram = (repoRoot: string, relPath: string): unknown => {
  return JSON.parse(readFileSync(resolveLionProgramPath(repoRoot, relPath), "utf8"));
};

/** Returns the initial interactive form and tab state for Lion Mission Control. */
export const createDefaultOpsUiState = (): OpsUiState =>
  ({ "activeTab": "overview", "autonomy": { "autoLandBranches": true, "lastAutoLandAtMs": 0, "lastMergeSweepAtMs": 0, "lastTriggeredAtMs": 0, "mergeSweepIntervalMin": 0, "researchIntervalMin": 0 }, "drafts": { "inboxDomain": "ai_agents_neurosymbolic", "inboxLevel": "system", "inboxNotes": "", "inboxRelatedUrls": "", "inboxTitle": "", "inboxUrl": "", "mergeSweepScheduleMin": "0", "researchModel": "gemini-4-neon-high", "researchRunner": "agy", "researchScheduleMin": "0", "roadmapRunFilter": "all", "taskBlockedBy": "", "taskId": "", "taskMagnitude": "M", "taskTitle": "", "workerConcurrency": "1", "workerDrainMerge": true, "workerEffort": "high", "workerModel": "gemini-4-neon-high", "workerOnce": true, "workerRunner": "agy", "workerStrictProcedure": true, "workerTaskFilter": "", "workerTimeoutSec": "0", "workerVerifyGate": true, "workerWatch": false }, "roadmapLoading": false, "selectedLiveWorkerId": undefined, "selectedProcessId": undefined, "selectedResearchRunId": undefined, "selectedRunId": undefined, "toast": undefined });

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

/** Persists manual human research inbox items to research/inbox.json. */
export const writeInboxItems = (repoRoot: string, items: readonly OpsInboxItem[]): void => {
  const inboxPath = join(repoRoot, "research/inbox.json");
  mkdirSync(dirname(inboxPath), { "recursive": true });
  writeFileSync(inboxPath, `${JSON.stringify({ "description": "Manual human drop-box for ad-hoc links, X threads, papers, repos, or UX ideas. Entries are harvested at top human priority by `bun run research-scout`.", items, "version": 1 }, null, 2)}\n`, "utf8");
  return;
};

/** Parses and validates the ?tab= query parameter from a Mission Control request URL. */
export const parseOpsQueryTab = (rawUrl: string): OpsUiState["activeTab"] | undefined => {
  try {
    {
      const qIdx = rawUrl.indexOf("?");
      if (qIdx < 0) {
        return undefined;
      }
      const rawTab = (new URLSearchParams(rawUrl.slice((qIdx + 1)))).get("tab");
      if (rawTab === null) {
        return undefined;
      }
      const s = (rawTab.trim()).toLowerCase();
      if ((s === "overview") || (s === "queue") || (s === "workers") || (s === "researchers") || (s === "merge") || (s === "proofs")) {
        return s as OpsUiState["activeTab"];
      }
      return undefined;
    }
  } catch (qErr) {
    return undefined;
  }
};

/** Reads a bounded (<= 256 KB) UTF-8 request body from an IncomingMessage. */
export const readOpsRequestBody = (req: IncomingMessage): Promise<string> =>
  new Promise(((resolve, reject) => {
  const chunks = [] as Buffer[];
  let total: number = 0;
  req.on("data", ((chunk: Buffer) => {
  total += chunk.length;
  if (total > 262_144) {
    reject(new Error("Request body exceeds 256 KB limit"));
  }
  return chunks.push(chunk);
}));
  req.on("end", (() => resolve((Buffer.concat(chunks)).toString("utf8"))));
  return req.on("error", reject);
}));

/** Serves static GET routes (/, /index.html, /ops-shell.js, /ui-styles.css, /api/ops/research-explorer/:runId), returning true if handled. */
export const tryServeOpsStaticGet = (res: ServerResponse, pathOnly: string, repoRoot: string, shellJsPath: string, uiCssPath: string, origin: string | undefined): boolean => {
  if ((pathOnly === "/") || (pathOnly === "/index.html")) {
    {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(OPS_INDEX_HTML);
      return true;
    }
  }
  if (pathOnly === "/ops-shell.js") {
    {
      if (!(existsSync(shellJsPath))) {
        {
          sendOpsJson(res, 503, { "error": "Missing packages/ui/dist/live-shell.js — run bun run build first." }, origin);
          return true;
        }
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(readFileSync(shellJsPath, "utf8"));
      return true;
    }
  }
  if (pathOnly === "/ui-styles.css") {
    {
      const baseCss = existsSync(uiCssPath) ? readFileSync(uiCssPath, "utf8") : "";
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/css; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(`${baseCss}${OPS_EXTRA_CSS}`);
      return true;
    }
  }
  if (pathOnly.startsWith("/api/ops/research-explorer/")) {
    {
      serveOpsResearchExplorer(res, repoRoot, pathOnly.slice(27), origin);
      return true;
    }
  }
  return false;
};

/** Serves a persisted interactive research explorer HTML file with fail-closed runId validation. */
export const serveOpsResearchExplorer = (res: ServerResponse, repoRoot: string, runIdParam: string, origin: string | undefined): void => {
  const exp = readResearchExplorerHtml(repoRoot, runIdParam);
  if (exp.status !== 200) {
    {
      sendOpsJson(res, exp.status, { "error": (exp.error ?? "Unavailable") }, origin);
      return;
    }
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end((exp.html ?? ""));
};

/** Writes a JSON response with loopback-only CORS headers for Lion Mission Control. */
export const sendOpsJson = (res: ServerResponse, status: number, payload: unknown, origin: string | undefined = undefined): void => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  if ((origin !== undefined) && (origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:"))) {
    {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Lion-Ops");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    }
  }
  res.end(JSON.stringify(payload));
  return;
};

/** Builds CLI arguments for retrying a single failed worker task from Mission Control. */
export const buildOpsRetryWorkerArgs = (d: OpsDraftState, taskId: string, storePath: string | undefined): readonly string[] => {
  const cmdArgs = ["run", "worker", "--concurrency", "1", "--once", "--task", taskId, "--runner", d.workerRunner, "--print-timeout", `${d.workerTimeoutSec ?? "0"}s`];
  if (storePath !== undefined) {
    cmdArgs.push("--store", storePath);
  }
  if (d.workerStrictProcedure) {
    cmdArgs.push("--strict-procedure");
  }
  if (d.workerDrainMerge) {
    cmdArgs.push("--drain-merge-queue");
  }
  return cmdArgs;
};

/** Builds and validates CLI arguments for running or auto-resolving the speculative merge queue from Mission Control. */
export const buildOpsMergeQueueArgs = (type: string, action: Record<string, unknown>, storePath: string | undefined): readonly string[] => {
  const mqArgs = ["run", "merge-queue", "--drain-all"];
  if (storePath !== undefined) {
    mqArgs.push("--store", storePath);
  }
  if (type === "auto-resolve-branch") {
    {
      const br = (String((action["branch"] ?? ""))).trim();
      if (!(br.startsWith("worker/"))) {
        throw new Error("Only worker/* branches may be auto-resolved from Mission Control.");
      }
      mqArgs.push("--branches", br, "--auto-resolve-conflicts");
    }
  } else {
    {
      if (action["dryRun"] === true) {
        mqArgs.push("--dry-run");
      }
      if (action["autoResolve"] === true) {
        mqArgs.push("--auto-resolve-conflicts");
      }
    }
  }
  return mqArgs;
};
