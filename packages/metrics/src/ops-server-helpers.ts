// Generated from specs/metrics/ops-server-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Leaf helpers extracted from ops-server for tab normalization, worker report archival, worker/merge CLI argument assembly, static asset HTTP serving, action response routing, and branch safety actions.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { gitExec, resolveGitSha } from "./merge-queue-cli.ts";
import { OPS_EXTRA_CSS, OPS_INDEX_HTML, type OpsDraftState, type OpsUiState, sendOpsJson as sendJson } from "./ops-ui.ts";
import { type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { assertBranchIsolatedSafety } from "./research-runner-kernel.ts";
import { enqueueMergeItem } from "./work-queue.ts";

/** Normalizes an untrusted tab string into one of Mission Control's 6 valid tab IDs, returning undefined otherwise. */
export const normalizeOpsTab = (raw: unknown): OpsUiState["activeTab"] | undefined => {
  if ((typeof raw) !== "string") {
    return undefined;
  }
  const s = (raw.trim()).toLowerCase();
  if ((s === "overview") || (s === "queue") || (s === "workers") || (s === "researchers") || (s === "merge") || (s === "proofs")) {
    return s as OpsUiState["activeTab"];
  }
  return undefined;
};

/** Non-destructively archives a persisted worker run report (.json and optional .log) from .cache/worker-runs/ into .cache/worker-runs/archived/. */
export const archiveWorkerRunReport = (repoRoot: string, taskId: string, epoch: number): boolean => {
  const safeId = ((taskId.toLowerCase()).replace(/[^a-z0-9._-]+/g, "-")).replace(/^-+|-+$/g, "");
  const slug = safeId.length > 0 ? safeId : "task";
  const runsDir = join(repoRoot, ".cache/worker-runs");
  const archDir = join(runsDir, "archived");
  const base = `${slug}-e${epoch}`;
  const jsonSrc = join(runsDir, `${base}.json`);
  const logSrc = join(runsDir, `${base}.log`);
  let moved: boolean = false;
  if (existsSync(jsonSrc)) {
    {
      mkdirSync(archDir, { "recursive": true });
      renameSync(jsonSrc, join(archDir, `${base}.json`));
      moved = true;
    }
  }
  if (existsSync(logSrc)) {
    {
      mkdirSync(archDir, { "recursive": true });
      renameSync(logSrc, join(archDir, `${base}.log`));
      moved = true;
    }
  }
  return moved;
};

/** Assembles `bun run worker` CLI arguments from Mission Control draft state for start-worker, run-task, and retry-run actions. */
export const buildWorkerStartArgs = (d: OpsDraftState, storePath: string | undefined, mode: "retry-run" | "run-task" | "start-worker", explicitTask: string): string[] => {
  const conc = mode === "start-worker" ? d.workerConcurrency : "1";
  const cmdArgs = ["run", "worker", "--concurrency", conc, "--runner", d.workerRunner, "--model", (d.workerModel ?? "gemini-4-neon-high"), "--effort", (d.workerEffort ?? "high"), "--print-timeout", `${d.workerTimeoutSec ?? "0"}s`];
  if (storePath !== undefined) {
    cmdArgs.push("--store", storePath);
  }
  if (explicitTask.length > 0) {
    cmdArgs.push("--task", explicitTask);
  }
  if (d.workerStrictProcedure) {
    cmdArgs.push("--strict-procedure");
  }
  if ((mode !== "retry-run") && (d.workerVerifyGate === false)) {
    cmdArgs.push("--no-default-validate");
  }
  if (d.workerWatch && (mode === "start-worker")) {
    cmdArgs.push("--watch");
  } else if (d.workerOnce || (mode !== "start-worker")) {
    cmdArgs.push("--once");
  }
  if (d.workerDrainMerge) {
    cmdArgs.push("--drain-merge-queue");
  }
  return cmdArgs;
};

/** Assembles `bun run merge-queue` arguments for Mission Control run-merge-queue and auto-resolve-branch actions. */
export const buildMergeQueueActionArgs = (action: Record<string, unknown>, storePath: string | undefined, type: string): string[] => {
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

/** Executes branch-isolated safety actions (prune-branch, queue-branch, enqueue-research-merge, discard-research-branch) and returns the confirmation toast message, or undefined for other action types. */
export const runOpsBranchAction = async (repoRoot: string, storePath: string | undefined, type: string, action: Record<string, unknown>): Promise<string | undefined> => {
  if (type === "prune-branch") {
    {
      const br = (String((action["branch"] ?? ""))).trim();
      if (!(br.startsWith("worker/"))) {
        throw new Error("Only worker/* branches may be pruned from Mission Control.");
      }
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (!(delRes.ok)) {
        throw new Error(`Failed to prune branch ${br}: ${delRes.stderr}`);
      }
      return `Pruned orphaned branch ${br}`;
    }
  }
  if (type === "queue-branch") {
    {
      const br = (String((action["branch"] ?? ""))).trim();
      if (!(br.startsWith("worker/"))) {
        throw new Error("Only worker/* branches may be queued for merge from Mission Control.");
      }
      const baseSha = resolveGitSha(repoRoot, "main");
      const headSha = resolveGitSha(repoRoot, br);
      if (headSha === baseSha) {
        throw new Error(`Branch ${br} has 0 commits ahead of main.`);
      }
      const miId = `mq-manual-${br.slice(7)}`;
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": br, "epoch": 1, headSha, "id": miId, "status": "queued" })));
      return `Queued ${br} into speculative merge queue`;
    }
  }
  if (type === "enqueue-research-merge") {
    {
      const br = (String((action["branchName"] ?? ""))).trim();
      if (!(assertBranchIsolatedSafety(br, false))) {
        throw new Error(`Refused non-research branch for HITL merge enqueue: ${br}`);
      }
      const baseSha = resolveGitSha(repoRoot, "HEAD");
      const headSha = resolveGitSha(repoRoot, br);
      const mqId = `mq-res-${br.slice(14)}`;
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": br, "epoch": 1, headSha, "id": mqId, "status": "queued" })));
      return `Enqueued HITL-reviewed research branch ${br} into merge queue (run Drain Merge Queue or bun run merge-main to land)`;
    }
  }
  if (type === "discard-research-branch") {
    {
      const br = (String((action["branchName"] ?? ""))).trim();
      if (!(assertBranchIsolatedSafety(br, false))) {
        throw new Error(`Refused to discard non-research branch: ${br}`);
      }
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (!(delRes.ok)) {
        throw new Error(`Failed to delete branch ${br}: ${delRes.stderr}`);
      }
      return `Discarded staged research branch ${br}`;
    }
  }
  return undefined;
};

/** Serves Mission Control static routes (OPTIONS, /, /index.html, /ops-shell.js, /ui-styles.css) and returns true if handled. */
export const tryServeOpsStaticAsset = (req: IncomingMessage, res: ServerResponse, pathOnly: string, origin: string | undefined, shellJsPath: string, uiCssPath: string): boolean => {
  if (req.method === "OPTIONS") {
    {
      sendJson(res, 204, { "ok": true }, origin);
      return true;
    }
  }
  if ((req.method === "GET") && ((pathOnly === "/") || (pathOnly === "/index.html"))) {
    {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(OPS_INDEX_HTML);
      return true;
    }
  }
  if ((req.method === "GET") && (pathOnly === "/ops-shell.js")) {
    {
      if (!(existsSync(shellJsPath))) {
        {
          sendJson(res, 503, { "error": "Missing packages/ui/dist/live-shell.js — run bun run build first." }, origin);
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
  if ((req.method === "GET") && (pathOnly === "/ui-styles.css")) {
    {
      const baseCss = existsSync(uiCssPath) ? readFileSync(uiCssPath, "utf8") : "";
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/css; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(`${baseCss}${OPS_EXTRA_CSS}`);
      return true;
    }
  }
  return false;
};

/** Returns true when a Mission Control action type should display a transient confirmation toast. */
export const shouldShowOpsActionToast = (actType: string): boolean =>
  (actType !== "update-draft") && (actType !== "set-tab") && (actType !== "select-run") && (actType !== "select-research-run") && (actType !== "select-process") && (actType !== "select-live-worker") && (actType !== "clear-toast");

/** Computes which Mission Control tab should be rendered in the action response payload. */
export const resolveOpsActionResponseTab = (actType: string, currentTab: OpsUiState["activeTab"], queryTab: OpsUiState["activeTab"] | undefined): OpsUiState["activeTab"] => {
  if (actType === "set-tab") {
    return currentTab;
  }
  const jumpsToWorkers = (actType === "select-run") || (actType === "select-process") || (actType === "select-live-worker") || (actType === "start-worker") || (actType === "retry-run") || (actType === "run-research-cycle") || (actType === "run-inbox-research") || (actType === "auto-resolve-branch");
  if (jumpsToWorkers) {
    return "workers";
  }
  if (actType === "select-research-run") {
    return "researchers";
  }
  return queryTab ?? currentTab;
};
