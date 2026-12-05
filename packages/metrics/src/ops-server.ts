// Generated from specs/metrics/ops-server.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Loopback-only HTTP+SSE control plane server for Lion Mission Control (bun run ops) serving @lionlang/ui live-shell, live OpsSnapshot JSON, SSE updates, SQLite WAL mutations, inbox/roadmap promotion, and managed worker/researcher subprocess supervision.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { cleanGitEnv } from "./git-env.ts";
import { gitExec, resolveGitSha } from "./merge-queue-cli.ts";
import { clampOpsPort, isAllowedOpsAction, isLoopbackHost, validateInboxUrl } from "./ops-kernel.ts";
import { collectOpsSnapshot, type OpsInboxItem, type OpsManagedProcess, type OpsSnapshot, readResearchInbox } from "./ops-snapshot.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState, type OpsProofCheckResult, type OpsUiState, runOpsFormalVerification } from "./ops-ui.ts";
import { openSharedQueueSession, type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { hydrateResearchLeadMetadata } from "./research-execute.ts";
import { loadResearchRoadmapAsync, promoteRoadmapCandidatesToQueue, type RoadmapCandidateItem } from "./research-promote.ts";
import { assertBranchIsolatedSafety } from "./research-runner-kernel.ts";
import { REPOSITORY } from "./sources.ts";
import { advanceWorkClock, enqueueMergeItem, enqueueWorkTask, releaseWorkLease } from "./work-queue.ts";

export interface OpsServerOptions {
  readonly host?: string | undefined;
  readonly includeInitialRoadmap?: boolean | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly port?: number | undefined;
  readonly repoRoot?: string | undefined;
  readonly storePath?: string | undefined;
}

export interface OpsServerHandle {
  readonly close: () => Promise<void>;
  readonly host: string;
  readonly port: number;
  readonly server: Server;
  readonly url: string;
}

interface ManagedProcRecord {
  child: ChildProcess | null;
  command: string;
  exitCode: number | null;
  id: string;
  kind: "digest" | "merge-queue" | "research" | "scout" | "worker";
  logLines: string[];
  pid: number | undefined;
  startedAt: string;
  status: "exited" | "running" | "stopped";
}

const OPS_INDEX_HTML: string = "<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\" />\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n  <title>Lion Mission Control</title>\n  <link rel=\"stylesheet\" href=\"/ui-styles.css\" />\n</head>\n<body>\n  <main id=\"lion-live-root\" data-api-base=\"/api/ops\" data-theme=\"light\"></main>\n  <script src=\"/ops-shell.js\" defer></script>\n</body>\n</html>\n";

const OPS_EXTRA_CSS: string = "\nbody { margin: 0; background: var(--lion-bg, #faf8f4); color: var(--lion-fg, #1c1917); font-family: system-ui, -apple-system, sans-serif; }\n.ops-shell { max-width: 1320px; margin: 0 auto; padding: 20px 20px 64px; }\n.ops-topbar { flex-wrap: wrap; justify-content: space-between; }\n.ops-nav-tabs { flex-wrap: wrap; }\n.ops-toast-wrap { position: sticky; top: 8px; z-index: 60; }\n.lion-ui-badge { white-space: nowrap; }\n.ops-proofs-table td:first-child, [data-ui-key=\"ops-proofs-table\"] td:first-child { white-space: nowrap; }\n.ops-btn-link, [data-ui-key=\"ops-rr-src-link\"] { display: inline-flex; align-items: center; padding: 0.42rem 0.85rem; border: 1px solid var(--lion-ui-border-strong, rgba(28, 25, 23, 0.2)); border-radius: 999px; text-decoration: none; font-size: 0.82rem; font-weight: 550; color: var(--lion-ui-fg, #1c1917); background: var(--lion-ui-surface, #fdfcf9); }\n.ops-btn-link:hover, [data-ui-key=\"ops-rr-src-link\"]:hover { border-color: var(--lion-ui-accent, #b45309); color: var(--lion-ui-accent, #b45309); }\n.ops-report-body { max-height: 540px; overflow-y: auto; padding: 14px 16px; border: 1px solid var(--lion-ui-border, rgba(28, 25, 23, 0.1)); border-radius: 8px; background: var(--lion-ui-surface-inset, #f3efe8); }\n.ops-report-bullet { padding-left: 12px; }\n";

const readRequestBody = (req: IncomingMessage): Promise<string> =>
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

const sendJson = (res: ServerResponse, status: number, payload: unknown, origin: string | undefined = undefined): void => {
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

const writeInboxItems = (repoRoot: string, items: readonly OpsInboxItem[]): void => {
  const inboxPath = join(repoRoot, "research/inbox.json");
  mkdirSync(dirname(inboxPath), { "recursive": true });
  writeFileSync(inboxPath, `${JSON.stringify({ "description": "Manual human drop-box for ad-hoc links, X threads, papers, repos, or UX ideas. Entries are harvested at top human priority by `bun run research-scout`.", items, "version": 1 }, null, 2)}\n`, "utf8");
  return;
};

/** Starts Lion Mission Control loopback HTTP+SSE server with live @lionlang/ui rendering, read-only WAL polling, direct queue/research mutations, and managed local worker/researcher process supervision. */
export const startOpsServer = async (options: OpsServerOptions = {}): Promise<OpsServerHandle> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const host = options.host ?? "127.0.0.1";
  if (!(isLoopbackHost(host))) {
    throw new Error(`Security guard: bun run ops only binds to loopback hosts (127.0.0.1, localhost, ::1); refused ${host}`);
  }
  const requestedPort = options.port === 0 ? 0 : clampOpsPort((options.port ?? 3040));
  const storePath = options.storePath;
  const pollMs = options.pollIntervalMs ?? 2500;
  let replicaHandle: SharedQueueSessionHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
  let pollInFlight: boolean = false;
  let uiState: OpsUiState = createDefaultOpsUiState();
  let rev: number = 1;
  let proofChecks: readonly OpsProofCheckResult[] = runOpsFormalVerification(repoRoot, false);
  let cachedRoadmap: readonly RoadmapCandidateItem[] | undefined = undefined;
  let procSeq: number = 0;
  const procs = [] as ManagedProcRecord[];
  const sseClients = new Set<ServerResponse>();
  const snapshotProcs = () => procs.map(((p: ManagedProcRecord) => ({ "command": p.command, "exitCode": p.exitCode, "id": p.id, "kind": p.kind, "logLines": p.logLines.slice(), "pid": p.pid, "startedAt": p.startedAt, "status": p.status })));
  const buildCurrentSnapshot = async () => {
  try {
    return await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath });
  } catch (syncErr) {
    {
      try {
        replicaHandle.close();
      } catch (closeErr) {
        undefined;
      }
      replicaHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
      return await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath });
    }
  }
};
  let latestSnap: OpsSnapshot = await buildCurrentSnapshot();
  const snapFingerprint = (s: OpsSnapshot) => JSON.stringify({ ...(s), "updatedAt": "" });
  let lastSnapKey: string = snapFingerprint(latestSnap);
  if (options.includeInitialRoadmap === true) {
    try {
      {
        const rm = await loadResearchRoadmapAsync(repoRoot);
        cachedRoadmap = rm.items;
        latestSnap = await buildCurrentSnapshot();
      }
    } catch (initRmErr) {
      undefined;
    }
  }
  const broadcastUi = () => {
  rev += 1;
  lastSnapKey = snapFingerprint(latestSnap);
  const tree = buildOpsDashboardUi(latestSnap, uiState, proofChecks, repoRoot);
  const frame = `event: ui\ndata: ${JSON.stringify({ rev, tree })}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(frame);
    } catch (writeErr) {
      sseClients.delete(client);
    }
  }
  return tree;
};
  const spawnManaged = (kind: "digest" | "merge-queue" | "research" | "scout" | "worker", args: readonly string[]) => {
  procSeq += 1;
  const id = `${kind}-${procSeq}`;
  const cmdText = `bun ${args.join(" ")}`;
  const child = spawn("bun", [...(args)], { "cwd": repoRoot, "env": cleanGitEnv(), "stdio": ["ignore", "pipe", "pipe"] });
  const rec = { child, "command": cmdText, "exitCode": null, id, kind, "logLines": [`[started] ${cmdText}`], "pid": child.pid, "startedAt": (new Date()).toISOString(), "status": "running" } as ManagedProcRecord;
  procs.unshift(rec);
  if (procs.length > 20) {
    procs.pop();
  }
  const appendChunk = (chunk: Buffer) => {
  for (const line of (chunk.toString("utf8")).split("\n")) {
    if ((line.trim()).length > 0) {
      {
        rec.logLines.push(line);
        if (rec.logLines.length > 80) {
          rec.logLines.shift();
        }
      }
    }
  }
  return broadcastUi();
};
  if (child.stdout !== null) {
    child.stdout.on("data", appendChunk);
  }
  if (child.stderr !== null) {
    child.stderr.on("data", appendChunk);
  }
  child.on("close", ((code: number | null) => {
  rec.child = null;
  rec.exitCode = code;
  if (rec.status === "running") {
    rec.status = "exited";
  }
  rec.logLines.push(`[exited code=${code ?? -1}]`);
  return (buildCurrentSnapshot()).then(((s: OpsSnapshot) => {
  latestSnap = s;
  return broadcastUi();
}));
}));
  return rec;
};
  const handleAction = async (action: Record<string, unknown>, value: unknown) => {
  const type = String((action["type"] ?? ""));
  if (!(isAllowedOpsAction(type))) {
    throw new Error(`Unsupported ops action: ${type}`);
  }
  if (type === "set-tab") {
    {
      const nextTab = String(((action["tab"] ?? value) ?? "overview")) as OpsUiState["activeTab"];
      uiState = { ...(uiState), "activeTab": nextTab };
      return "Switched view";
    }
  }
  if (type === "update-draft") {
    {
      const field = String((action["field"] ?? ""));
      const nextDrafts = { ...(uiState.drafts) } as Record<string, unknown>;
      nextDrafts[field] = value;
      uiState = { ...(uiState), "drafts": (nextDrafts as unknown) as OpsUiState["drafts"] };
      return "Updated draft";
    }
  }
  if (type === "select-research-run") {
    {
      const nextRunId = (String((action["runId"] ?? ""))).trim();
      uiState = { ...(uiState), "activeTab": "researchers", "selectedResearchRunId": nextRunId.length > 0 ? nextRunId : undefined };
      return nextRunId.length > 0 ? "Opened autonomous research report" : "Closed research report";
    }
  }
  if (type === "select-run") {
    {
      uiState = { ...(uiState), "selectedRunId": String((action["runId"] ?? "")) };
      return "Selected run report";
    }
  }
  if (type === "select-process") {
    {
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": String((action["processId"] ?? "")) };
      return "Opened process log";
    }
  }
  if (type === "clear-toast") {
    {
      uiState = { ...(uiState), "toast": undefined };
      return "Cleared notice";
    }
  }
  if (type === "refresh") {
    {
      latestSnap = await buildCurrentSnapshot();
      return "Refreshed live Mission Control snapshot";
    }
  }
  if (type === "refresh-roadmap") {
    {
      if (uiState.roadmapLoading) {
        return "Adoption roadmap refresh is already running in the background...";
      }
      uiState = { ...(uiState), "roadmapLoading": true };
      ((loadResearchRoadmapAsync(repoRoot)).then((async (rm: { readonly items: readonly RoadmapCandidateItem[] }) => {
  cachedRoadmap = rm.items;
  latestSnap = await buildCurrentSnapshot();
  uiState = { ...(uiState), "roadmapLoading": false, "toast": { "message": `Loaded ${rm.items.length} open to_build research candidates`, "tone": "ok" } };
  return broadcastUi();
}))).catch(((rmErr: unknown) => {
  uiState = { ...(uiState), "roadmapLoading": false, "toast": { "message": `Roadmap refresh failed: ${rmErr instanceof Error ? rmErr.message : String(rmErr)}`, "tone": "error" } };
  return broadcastUi();
}));
      return "Loading adoption roadmap from research/model.json in background...";
    }
  }
  if (type === "enqueue-task") {
    {
      const d = uiState.drafts;
      const tid = d.taskId.trim();
      const ttl = d.taskTitle.trim();
      if ((tid.length === 0) || (ttl.length === 0)) {
        throw new Error("Task ID and Title are required to enqueue a task.");
      }
      const deps = ((d.taskBlockedBy.split(",")).map(((s: string) => s.trim()))).filter(((s: string) => s.length > 0));
      const mag = d.taskMagnitude as "XS" | "S" | "M" | "L" | "P-N";
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueWorkTask(h.session, { "blockedBy": deps, "createdAtMs": Date.now(), "id": tid, "magnitude": mag, "title": ttl })));
      uiState = { ...(uiState), "drafts": { ...(d), "taskBlockedBy": "", "taskId": "", "taskTitle": "" } };
      latestSnap = await buildCurrentSnapshot();
      return `Enqueued task ${tid} [${mag}]`;
    }
  }
  if (type === "release-task") {
    {
      const tid = String((action["taskId"] ?? ""));
      const aid = String((action["agentId"] ?? ""));
      const ep = Number((action["epoch"] ?? 1));
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await releaseWorkLease(h.session, { "agentId": aid, "epoch": ep, "taskId": tid })));
      latestSnap = await buildCurrentSnapshot();
      return `Released lease on ${tid} (epoch ${ep})`;
    }
  }
  if (type === "advance-clock") {
    {
      const nowMs = Date.now();
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await advanceWorkClock(h.session, nowMs)));
      latestSnap = await buildCurrentSnapshot();
      return `Advanced work/clock to ${nowMs}`;
    }
  }
  if ((type === "promote-candidate") || (type === "promote-run")) {
    {
      const candId = (typeof action["candidateId"]) === "string" ? (action["candidateId"] as string) : undefined;
      const runId = (typeof action["runId"]) === "string" ? (action["runId"] as string) : undefined;
      const rep = await promoteRoadmapCandidatesToQueue({ "candidateIds": (candId !== undefined ? [candId] : []), "dryRun": false, repoRoot, runId, storePath });
      latestSnap = await buildCurrentSnapshot();
      return `Promoted ${rep.enqueuedCount} candidate(s) into work queue (skipped ${rep.skippedCount})`;
    }
  }
  if (type === "autofill-inbox-url") {
    {
      const d = uiState.drafts;
      const rawUrl = d.inboxUrl.trim();
      if (!(validateInboxUrl(rawUrl))) {
        throw new Error("Enter a valid http:// or https:// URL before auto-filling metadata.");
      }
      const meta = await hydrateResearchLeadMetadata(rawUrl, "", d.inboxDomain, d.inboxLevel);
      uiState = { ...(uiState), "drafts": { ...(d), "inboxDomain": meta.domain, "inboxLevel": meta.level, "inboxTitle": meta.title, "inboxUrl": meta.url } };
      return `Auto-filled metadata: ${meta.title} (${meta.domain} / ${meta.level})`;
    }
  }
  if (type === "add-inbox-lead") {
    {
      const d = uiState.drafts;
      const rawUrl = d.inboxUrl.trim();
      if (!(validateInboxUrl(rawUrl))) {
        throw new Error("Inbox URL must be a valid http:// or https:// URL without spaces.");
      }
      let title: string = d.inboxTitle.trim();
      let dom: string = d.inboxDomain;
      let lvl: string = d.inboxLevel;
      let finalUrl: string = rawUrl;
      if ((title.length === 0) || (title === rawUrl)) {
        {
          const meta = await hydrateResearchLeadMetadata(rawUrl, "", dom, lvl);
          title = meta.title;
          dom = meta.domain;
          lvl = meta.level;
          finalUrl = meta.url;
        }
      }
      const existing = readResearchInbox(repoRoot);
      const nextId = `inbox-${Date.now()}`;
      const nextItems = existing.concat([{ "addedAt": (new Date()).toISOString(), "domain": dom, "id": nextId, "level": lvl, "notes": d.inboxNotes, "status": "queued", title, "url": finalUrl }]);
      writeInboxItems(repoRoot, nextItems);
      uiState = { ...(uiState), "drafts": { ...(d), "inboxNotes": "", "inboxTitle": "", "inboxUrl": "" } };
      latestSnap = await buildCurrentSnapshot();
      return `Added inbox lead: ${title} (${dom} / ${lvl})`;
    }
  }
  if (type === "remove-inbox-lead") {
    {
      const lid = String((action["leadId"] ?? ""));
      const kept = (readResearchInbox(repoRoot)).filter(((it: OpsSnapshot["inboxItems"][number]) => it.id !== lid));
      writeInboxItems(repoRoot, kept);
      latestSnap = await buildCurrentSnapshot();
      return `Removed inbox lead ${lid}`;
    }
  }
  if (type === "queue-scout-lead") {
    {
      const rawUrl = (String((action["url"] ?? ""))).trim();
      if (!(validateInboxUrl(rawUrl))) {
        throw new Error("Scout lead URL must be a valid http:// or https:// URL.");
      }
      const title = String((action["title"] ?? rawUrl));
      const dom = String((action["domain"] ?? "pl_compilers"));
      const lvl = String((action["level"] ?? "system"));
      const existing = readResearchInbox(repoRoot);
      const nextId = `inbox-${Date.now()}`;
      const nextItems = existing.concat([{ "addedAt": (new Date()).toISOString(), "domain": dom, "id": nextId, "level": lvl, "notes": "Promoted from Harvested Scout Leads in Mission Control", title, "url": rawUrl }]);
      writeInboxItems(repoRoot, nextItems);
      latestSnap = await buildCurrentSnapshot();
      return `Added scout lead to Research Inbox: ${title}`;
    }
  }
  if (type === "verify-models") {
    {
      proofChecks = runOpsFormalVerification(repoRoot, (action["force"] === true));
      const okCnt = (proofChecks.filter(((pr: OpsProofCheckResult) => pr.holds && pr.valid))).length;
      return `Verified ${okCnt}/${proofChecks.length} Lion formal proofs & TLA+ checks`;
    }
  }
  if (type === "start-worker") {
    {
      const d = uiState.drafts;
      const cmdArgs = ["run", "worker", "--concurrency", d.workerConcurrency, "--runner", d.workerRunner, "--print-timeout", `${d.workerTimeoutSec ?? "0"}s`];
      if (storePath !== undefined) {
        cmdArgs.push("--store", storePath);
      }
      if (d.workerStrictProcedure) {
        cmdArgs.push("--strict-procedure");
      }
      if (d.workerOnce) {
        cmdArgs.push("--once");
      }
      if (d.workerDrainMerge) {
        cmdArgs.push("--drain-merge-queue");
      }
      const proc = spawnManaged("worker", cmdArgs);
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started ${proc.id} (PID ${proc.pid ?? "?"})`;
    }
  }
  if (type === "run-research-cycle") {
    {
      const d = uiState.drafts;
      const proc = spawnManaged("research", ["run", "research-runner", "execute", "--runner", d.researchRunner, "--model", d.researchModel]);
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started autonomous deep research (${proc.id}) with ${d.researchRunner} / ${d.researchModel}`;
    }
  }
  if (type === "run-inbox-research") {
    {
      const d = uiState.drafts;
      const lid = String((action["leadId"] ?? ""));
      const execArgs = ["run", "research-runner", "execute", "--runner", d.researchRunner, "--model", d.researchModel];
      if (lid.length > 0) {
        execArgs.push("--lead-id", lid);
      }
      const proc = spawnManaged("research", execArgs);
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started autonomous deep research for ${lid} (${proc.id})`;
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
      latestSnap = await buildCurrentSnapshot();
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
      latestSnap = await buildCurrentSnapshot();
      return `Discarded staged research branch ${br}`;
    }
  }
  if (type === "run-scout-harvest") {
    {
      const proc = spawnManaged("scout", ["run", "research-scout", "harvest", "--limit", "5"]);
      uiState = { ...(uiState), "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started research scout harvest (${proc.id})`;
    }
  }
  if (type === "run-research-digest") {
    {
      const proc = spawnManaged("digest", ["run", "research-runner", "digest", "--cadence", "daily"]);
      uiState = { ...(uiState), "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started daily research digest (${proc.id})`;
    }
  }
  if (type === "run-merge-queue") {
    {
      const mqArgs = ["run", "merge-queue"];
      if (storePath !== undefined) {
        mqArgs.push("--store", storePath);
      }
      if (action["dryRun"] === true) {
        mqArgs.push("--dry-run");
      }
      const proc = spawnManaged("merge-queue", mqArgs);
      uiState = { ...(uiState), "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started merge-queue cycle (${proc.id})`;
    }
  }
  if (type === "stop-process") {
    {
      const pidTarget = String((action["processId"] ?? ""));
      const found = procs.find(((p: ManagedProcRecord) => p.id === pidTarget));
      if ((found !== undefined) && (found.child !== null)) {
        {
          found.status = "stopped";
          found.child.kill("SIGTERM");
        }
      }
      latestSnap = await buildCurrentSnapshot();
      return `Sent SIGTERM to ${pidTarget}`;
    }
  }
  return "OK";
};
  const localShellJs = join(repoRoot, "packages/ui/dist/live-shell.js");
  const shellJsPath = existsSync(localShellJs) ? localShellJs : join(REPOSITORY, "packages/ui/dist/live-shell.js");
  const localUiCss = join(repoRoot, "packages/ui/src/styles.css");
  const uiCssPath = existsSync(localUiCss) ? localUiCss : join(REPOSITORY, "packages/ui/src/styles.css");
  const server = createServer((async (req: IncomingMessage, res: ServerResponse) => {
  try {
    {
      const rawUrl = req.url ?? "/";
      const pathOnly = (rawUrl.split("?"))[0] ?? "/";
      const origin = (typeof req.headers["origin"]) === "string" ? (req.headers["origin"] as string) : undefined;
      if (req.method === "OPTIONS") {
        {
          sendJson(res, 204, { "ok": true }, origin);
          return;
        }
      }
      if ((req.method === "GET") && ((pathOnly === "/") || (pathOnly === "/index.html"))) {
        {
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(OPS_INDEX_HTML);
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/ops-shell.js")) {
        {
          if (!(existsSync(shellJsPath))) {
            {
              sendJson(res, 503, { "error": "Missing packages/ui/dist/live-shell.js — run bun run build first." }, origin);
              return;
            }
          }
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/javascript; charset=utf-8");
          res.end(readFileSync(shellJsPath, "utf8"));
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/ui-styles.css")) {
        {
          const baseCss = existsSync(uiCssPath) ? readFileSync(uiCssPath, "utf8") : "";
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/css; charset=utf-8");
          res.end(`${baseCss}${OPS_EXTRA_CSS}`);
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/api/ops/snapshot")) {
        {
          latestSnap = await buildCurrentSnapshot();
          sendJson(res, 200, latestSnap, origin);
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/api/ops/ui")) {
        {
          latestSnap = await buildCurrentSnapshot();
          sendJson(res, 200, { rev, "tree": buildOpsDashboardUi(latestSnap, uiState, proofChecks, repoRoot) }, origin);
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/api/ops/events")) {
        {
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          res.setHeader("Connection", "keep-alive");
          sseClients.add(res);
          res.write(`event: ui\ndata: ${JSON.stringify({ rev, "tree": buildOpsDashboardUi(latestSnap, uiState, proofChecks, repoRoot) })}\n\n`);
          req.on("close", (() => sseClients.delete(res)));
          return;
        }
      }
      if ((req.method === "POST") && (pathOnly === "/api/ops/action")) {
        {
          if (req.headers["x-lion-ops"] !== "1") {
            {
              sendJson(res, 403, { "error": "Missing X-Lion-Ops: 1 CSRF header." }, origin);
              return;
            }
          }
          const rawBody = await readRequestBody(req);
          const parsed = JSON.parse(rawBody) as { readonly action?: Record<string, unknown>; readonly value?: unknown };
          const act = parsed.action ?? {  };
          const actType = String((act["type"] ?? ""));
          try {
            {
              const msg = await handleAction(act, parsed.value);
              if ((actType === "update-draft") && (act["debounce"] === true)) {
                {
                  sendJson(res, 200, { "message": msg, "ok": true, rev }, origin);
                  return;
                }
              }
              if ((actType !== "update-draft") && (actType !== "set-tab") && (actType !== "select-run") && (actType !== "select-research-run") && (actType !== "select-process") && (actType !== "clear-toast")) {
                uiState = { ...(uiState), "toast": { "message": msg, "tone": "ok" } };
              }
              const tree = broadcastUi();
              sendJson(res, 200, { "message": msg, "ok": true, rev, tree }, origin);
            }
          } catch (actErr) {
            {
              const errText = actErr instanceof Error ? actErr.message : String(actErr);
              uiState = { ...(uiState), "toast": { "message": errText, "tone": "error" } };
              const tree = broadcastUi();
              sendJson(res, 400, { "error": errText, "ok": false, rev, tree }, origin);
            }
          }
          return;
        }
      }
      sendJson(res, 404, { "error": `Not found: ${pathOnly}` }, origin);
    }
  } catch (reqErr) {
    sendJson(res, 500, { "error": (reqErr instanceof Error ? reqErr.message : String(reqErr)) }, undefined);
  }
}));
  const pollTimer = pollMs > 0 ? setInterval((() => {
  if ((sseClients.size > 0) && !(pollInFlight)) {
    {
      pollInFlight = true;
      ((buildCurrentSnapshot()).then(((s: OpsSnapshot) => {
  latestSnap = s;
  const nextKey = snapFingerprint(s);
  if (nextKey !== lastSnapKey) {
    broadcastUi();
  }
}))).finally((() => {
  pollInFlight = false;
}));
    }
  }
}), pollMs) : undefined;
  await new Promise(((resolve, reject) => {
  server.once("error", reject);
  return server.listen(requestedPort, host, (() => resolve(undefined)));
}));
  const addr = server.address();
  const actualPort = (addr !== null) && ((typeof addr) === "object") ? addr.port : requestedPort;
  return { "close": (async () => {
  if (pollTimer !== undefined) {
    clearInterval(pollTimer);
  }
  for (const p of procs) {
    if (p.child !== null) {
      p.child.kill("SIGTERM");
    }
  }
  for (const c of sseClients) {
    try {
      c.end();
    } catch (endErr) {
      undefined;
    }
  }
  sseClients.clear();
  try {
    replicaHandle.close();
  } catch (repCloseErr) {
    undefined;
  }
  return await new Promise(((resolve) => server.close((() => resolve(undefined)))));
}), host, "port": actualPort, server, "url": `http://${host}:${actualPort}` };
};
