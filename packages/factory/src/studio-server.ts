import { inspectorProgram, serveInspector } from "./inspector.ts";
import { servePlan } from "./plan-studio.ts";
import { serveProject } from "./project-studio.ts";
import type { FactoryStudioServerHandle } from "./studio-types.ts";
/**
 * Local loopback HTTP + SSE server (`127.0.0.1`) for the Lion Software Factory console.
 * Serves Studio, planning, authenticated webhooks and task lifecycle endpoints.
 */

import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { dirname, join, resolve } from "node:path";
import type { CandidateVerifier } from "./acceptance.ts";
import type { AcpServerCommand } from "./acp-client.ts";
import {
  createFactoryOrchestrator,
  type FactoryAutonomyMode,
  type LiveFactoryTask,
} from "./factory-orchestrator.ts";
import { createFactoryScheduler } from "./scheduler.ts";
import {
  renderLiveShellPageHtml,
  resolveLionUiAssetPath,
} from "./studio-html.ts";
import {
  buildFactoryTelemetry,
  createPersistentDeliveryStore,
  createUiSessions,
  parseJsonBody,
  readRawBody,
  rejectBrowserCsrfIfMissingHeader,
  sendJson,
  verifyWebhookAuth,
} from "./studio-http.ts";
import {
  type FactoryConfigSnapshot,
  loadFactoryConfigSnapshot,
  refreshGuardrailsSnapshot,
} from "./studio-snapshot.ts";
import {
  createInitialUiState,
  dispatchFactoryUiAction,
  evaluateFactoryUiTree,
  type FactoryUiTab,
} from "./studio-ui.ts";
import { type WorkerLimits, workerLimits } from "./worker-clock.ts";

const TASK_ACTION_RE =
  /^\/api\/factory\/tasks\/([^/]+)\/(step|run|stop|retry|gate|verify-trace|merge|revert|worktree)$/;
const TASK_ITEM_RE = /^\/api\/factory\/tasks\/([^/]+)$/;
const WEBHOOK_RE = /^\/api\/webhooks\/([^/]+)$/;
const AUTOMATION_TRIGGER_RE = /^\/api\/automations\/([^/]+)\/trigger$/;

const VALID_TABS = new Set<FactoryUiTab>(["runs", "guardrails", "factory"]);

/** Starts a loopback-only HTTP+SSE server hosting the Lion Software Factory operational console. */
export const startFactoryStudioServer = async (
  options: WorkerLimits & {
    readonly verifyCandidate?: CandidateVerifier;
    readonly acpCommand?: AcpServerCommand;
    readonly autoResume?: boolean;
    readonly autonomyMode?: FactoryAutonomyMode;
    readonly enableScheduler?: boolean;
    readonly factoryDir: string;
    readonly projectDbPath?: string;
    readonly maxConcurrentWorkers?: number;
    readonly port?: number;
    readonly repoRoot?: string;
    readonly runtimeDir?: string;
    readonly webhookSecrets?: Readonly<Record<string, string>>;
  }
): Promise<FactoryStudioServerHandle> => {
  const factoryDir = resolve(options.factoryDir);
  const repoRoot = resolve(options.repoRoot ?? dirname(factoryDir));
  const projectDbPath =
    options.projectDbPath === undefined
      ? undefined
      : resolve(options.projectDbPath);
  const snapshotOpts = {
    factoryDir,
    ...(projectDbPath === undefined ? {} : { projectDbPath }),
  };

  let cachedConfig = await loadFactoryConfigSnapshot(snapshotOpts);
  const runtimeDirResolved = resolve(
    options.runtimeDir ?? join(repoRoot, ".lion", "factory")
  );
  const pendingDeliveries = new Set<string>();
  const seenDeliveries = createPersistentDeliveryStore(
    join(runtimeDirResolved, "webhook-deliveries.json")
  );
  const webhookDeliveries: Record<
    string,
    { readonly count: number; readonly lastAt: string }
  > = {};
  const automationRuns: Record<
    string,
    { readonly lastAt: string; readonly lastTaskId: string }
  > = {};

  const buildTelemetry = () =>
    buildFactoryTelemetry(
      cachedConfig,
      automationRuns,
      webhookDeliveries,
      orchestrator.getMetrics(),
      options.webhookSecrets
    );
  const stylesCss = readFileSync(resolveLionUiAssetPath("styles.css"), "utf8");
  const liveShellJs = readFileSync(
    resolveLionUiAssetPath("live-shell.js"),
    "utf8"
  );

  const runtimeDir = runtimeDirResolved;
  const orchestrator = createFactoryOrchestrator({
    ...workerLimits(options),
    ...(options.verifyCandidate
      ? { verifyCandidate: options.verifyCandidate }
      : {}),
    ...(options.acpCommand === undefined
      ? {}
      : { acpCommand: options.acpCommand }),
    ...(options.autonomyMode === undefined
      ? {}
      : { autonomyMode: options.autonomyMode }),
    factoryDir,
    ...(projectDbPath === undefined ? {} : { projectDbPath }),
    ...(options.maxConcurrentWorkers === undefined
      ? {}
      : { maxConcurrentWorkers: options.maxConcurrentWorkers }),
    repoRoot,
    runtimeDir,
  });
  const scheduler = createFactoryScheduler({
    orchestrator,
    ...snapshotOpts,
    stateFile: join(runtimeDir, "scheduler-state.json"),
  });
  if (options.autoResume === true) {
    orchestrator.resumeInFlightTasks();
  }
  if (options.enableScheduler === true) {
    scheduler.start();
  }

  const ui = createUiSessions(
    () => createInitialUiState(cachedConfig),
    async (state, tab, rev) => {
      const activeTab = VALID_TABS.has(tab as FactoryUiTab)
        ? (tab as FactoryUiTab)
        : state.activeTab;
      const tree = await evaluateFactoryUiTree(
        cachedConfig,
        orchestrator.listTasks(),
        { ...state, activeTab },
        buildTelemetry()
      );
      return { activeTab, rev, tree };
    }
  );
  const taskSseClients = new Set<ServerResponse>();
  const broadcastUiUpdate = ui.broadcast;

  const reloadConfig = async (): Promise<FactoryConfigSnapshot> => {
    cachedConfig = await loadFactoryConfigSnapshot(snapshotOpts);
    broadcastUiUpdate();
    return cachedConfig;
  };

  const reloadGuardrails = async () => {
    cachedConfig =
      projectDbPath === undefined
        ? await loadFactoryConfigSnapshot(snapshotOpts)
        : await refreshGuardrailsSnapshot(cachedConfig, projectDbPath);
    broadcastUiUpdate();
    return cachedConfig;
  };

  const triggerAutomation = async (
    name: string,
    autoStart = true
  ): Promise<LiveFactoryTask | undefined> => {
    if (name === "health-scout") {
      const [id] = (await scheduler.observe(new Date(), autoStart))
        .enqueuedTaskIds;
      return id ? orchestrator.getTask(id) : undefined;
    }
    const auto = cachedConfig.automations.find((a) => a.name === name);
    if (auto === undefined) {
      throw new Error(`Unknown automation "${name}"`);
    }
    const goal =
      auto.prompt.length > 0
        ? auto.prompt
        : `Execute automation ${auto.displayName} (${auto.name}).`;
    const created = await orchestrator.createTask({
      autoStart,
      goal,
      recordIntent: false,
      title: auto.displayName,
    });
    automationRuns[name] = {
      lastAt: new Date().toISOString(),
      lastTaskId: created.id,
    };
    return created;
  };

  const unsubscribeTasks = orchestrator.subscribe((ev) => {
    const payload = `data: ${JSON.stringify(ev)}\n\n`;
    for (const client of taskSseClients) {
      client.write(payload);
    }
    broadcastUiUpdate();
  });

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    try {
      if (
        (req.method === "GET" && url.pathname.startsWith("/inspect/")) ||
        url.pathname.startsWith("/api/typesafe/")
      ) {
        await serveInspector(req, res, undefined, () =>
          inspectorProgram(cachedConfig.stages, orchestrator.listTasks())
        );
        return;
      }
      if (
        rejectBrowserCsrfIfMissingHeader(req, res, url.pathname) ||
        (await servePlan(req, res, url, factoryDir))
      ) {
        return;
      }
      if (req.method === "GET" && url.pathname === "/project/") {
        await serveProject(
          req,
          res,
          url,
          projectDbPath ?? join(factoryDir, "project.json"),
          runtimeDir
        );
        return;
      }
      if (
        req.method === "GET" &&
        (url.pathname === "/" || url.pathname === "/index.html")
      ) {
        res.writeHead(200, {
          "cache-control": "no-store",
          "content-type": "text/html; charset=utf-8",
        });
        res.end(renderLiveShellPageHtml());
        return;
      }
      if (req.method === "GET" && url.pathname === "/assets/styles.css") {
        res.writeHead(200, {
          "cache-control": "no-cache",
          "content-type": "text/css; charset=utf-8",
        });
        res.end(stylesCss);
        return;
      }
      if (req.method === "GET" && url.pathname === "/assets/live-shell.js") {
        res.writeHead(200, {
          "cache-control": "no-cache",
          "content-type": "application/javascript; charset=utf-8",
        });
        res.end(liveShellJs);
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/ops/ui") {
        sendJson(res, 200, await ui.get(url));
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/ops/events") {
        res.writeHead(200, {
          "cache-control": "no-cache",
          connection: "keep-alive",
          "content-type": "text/event-stream; charset=utf-8",
        });
        await ui.open(url, res);
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/ops/action") {
        if (req.headers["x-lion-ops"] !== "1") {
          sendJson(res, 403, { error: "Missing X-Lion-Ops CSRF header" });
          return;
        }
        const body = parseJsonBody(await readRawBody(req));
        const uiState = ui.getState(url);
        const tab = url.searchParams.get("tab") as FactoryUiTab;
        if (VALID_TABS.has(tab)) {
          uiState.activeTab = tab;
        }
        try {
          await dispatchFactoryUiAction({
            action: body.action,
            getConfig: () => cachedConfig,
            ...(projectDbPath === undefined ? {} : { projectDbPath }),
            orchestrator,
            reloadConfig,
            reloadGuardrails,
            triggerAutomation,
            ui: uiState,
            value: body.value,
          });
        } catch (err) {
          uiState.toast = {
            message: err instanceof Error ? err.message : String(err),
            title: "Action Error",
            tone: "error",
          };
        }
        sendJson(res, 200, await ui.update(uiState));
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/factory/reload") {
        sendJson(res, 200, { config: await reloadConfig() });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/factory/metrics") {
        sendJson(res, 200, {
          metrics: orchestrator.getMetrics(),
          schedules: scheduler.listSchedules(),
        });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/factory/scout") {
        const body = parseJsonBody(await readRawBody(req));
        const report = await scheduler.observe(
          new Date(),
          body.autoStart !== false,
          body.enqueue !== false
        );
        sendJson(res, 200, { report });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/factory/tasks") {
        sendJson(res, 200, { tasks: orchestrator.listTasks() });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/factory/tasks") {
        const body = parseJsonBody(await readRawBody(req));
        const title = String(body.title ?? "").trim();
        const goal = String(body.goal ?? "").trim();
        if (title.length === 0 || goal.length === 0) {
          throw new Error("Both 'title' and 'goal' are required.");
        }
        const task = await orchestrator.createTask({
          autoStart: body.autoStart !== false,
          goal,
          recordIntent: body.recordIntent === true,
          title,
        });
        sendJson(res, 201, { task });
        return;
      }
      const webhookMatch = url.pathname.match(WEBHOOK_RE);
      if (webhookMatch?.[1] !== undefined && req.method === "POST") {
        const name = decodeURIComponent(webhookMatch[1]);
        const hook = cachedConfig.webhooks.find((w) => w.name === name);
        if (hook === undefined || !hook.enabled) {
          sendJson(res, 404, {
            error: `Unknown or disabled webhook "${name}"`,
          });
          return;
        }
        const secret =
          options.webhookSecrets?.[hook.secretName] ??
          process.env[hook.secretName];
        if (secret === undefined || secret.length === 0) {
          sendJson(res, 503, {
            error: `Webhook secret env "${hook.secretName}" is not configured.`,
          });
          return;
        }
        const raw = await readRawBody(req);
        if (!verifyWebhookAuth(req, raw, hook.authMode, secret)) {
          sendJson(res, 401, { error: "Invalid webhook signature or token." });
          return;
        }
        const deliveryKey =
          hook.deliveryIdHeader.length > 0
            ? String(
                req.headers[hook.deliveryIdHeader.toLowerCase()] ?? ""
              ).trim()
            : "";
        const composite = `${name}:${deliveryKey}`;
        if (
          deliveryKey &&
          (seenDeliveries.has(composite) || pendingDeliveries.has(composite))
        ) {
          sendJson(res, 200, { deduplicated: true, deliveryId: deliveryKey });
          return;
        }
        const body = parseJsonBody(raw);
        const title = String(body.title ?? `Webhook: ${name}`).trim();
        const goal = String(
          body.goal ??
            body.summary ??
            `Handle inbound webhook "${name}" payload: ${raw.slice(0, 1000)}`
        ).trim();
        if (deliveryKey) {
          pendingDeliveries.add(composite);
        }
        const task = await orchestrator
          .createTask({
            autoStart: body.autoStart !== false,
            goal,
            recordIntent: false,
            title,
          })
          .finally(() => {
            pendingDeliveries.delete(composite);
          });
        if (deliveryKey) {
          seenDeliveries.add(composite);
        }
        const prev = webhookDeliveries[name];
        webhookDeliveries[name] = {
          count: (prev?.count ?? 0) + 1,
          lastAt: new Date().toISOString(),
        };
        sendJson(res, 201, { task });
        return;
      }
      const autoMatch = url.pathname.match(AUTOMATION_TRIGGER_RE);
      if (autoMatch?.[1] !== undefined && req.method === "POST") {
        const name = decodeURIComponent(autoMatch[1]);
        const body = parseJsonBody(await readRawBody(req));
        const task = await triggerAutomation(name, body.autoStart !== false);
        sendJson(res, task ? 201 : 200, { task: task ?? null });
        return;
      }
      const taskItemMatch = url.pathname.match(TASK_ITEM_RE);
      if (taskItemMatch?.[1] !== undefined && req.method === "DELETE") {
        const taskId = decodeURIComponent(taskItemMatch[1]);
        await orchestrator.deleteTask(taskId);
        sendJson(res, 200, { deleted: taskId });
        return;
      }
      const actionMatch = url.pathname.match(TASK_ACTION_RE);
      if (actionMatch?.[1] !== undefined && actionMatch[2] !== undefined) {
        const taskId = decodeURIComponent(actionMatch[1]);
        const action = actionMatch[2];
        if (action === "step" && req.method === "POST") {
          sendJson(res, 200, { task: await orchestrator.stepTask(taskId) });
          return;
        }
        if (action === "run" && req.method === "POST") {
          const task = orchestrator.getTask(taskId);
          if (task === undefined) {
            throw new Error(`Unknown task "${taskId}"`);
          }
          orchestrator.runTaskUntilPause(taskId).catch(() => undefined);
          sendJson(res, 200, { task });
          return;
        }
        if (action === "retry" && req.method === "POST") {
          const task = orchestrator.getTask(taskId);
          if (task === undefined) {
            throw new Error(`Unknown task "${taskId}"`);
          }
          orchestrator.retryTask(taskId).catch(() => undefined);
          sendJson(res, 200, { task });
          return;
        }
        if (action === "stop" && req.method === "POST") {
          sendJson(res, 200, { task: orchestrator.stopTask(taskId) });
          return;
        }
        if (action === "gate" && req.method === "POST") {
          const body = parseJsonBody(await readRawBody(req));
          const { decision, id, option } = body;
          if (decision === "answer") {
            if (typeof id !== "string" || typeof option !== "number") {
              throw new Error("Expected policy ID and option");
            }
            const task = await orchestrator.decideGate(taskId, {
              decision,
              id,
              option,
            });
            await reloadConfig();
            sendJson(res, 200, { task });
            return;
          }
          if (decision !== "revise" && decision !== "approved") {
            throw new Error("Expected an explicit gate decision");
          }
          const feedback =
            typeof body.feedback === "string" && body.feedback.trim().length > 0
              ? body.feedback.trim()
              : undefined;
          const task = await orchestrator.decideGate(taskId, {
            decision,
            ...(feedback === undefined ? {} : { feedback }),
            recordIntent: body.recordIntent === true,
          });
          sendJson(res, 200, { task });
          return;
        }
        if (action === "verify-trace" && req.method === "POST") {
          sendJson(res, 200, {
            task: await orchestrator.verifyTaskTrace(taskId),
          });
          return;
        }
        if (action === "merge" && req.method === "POST") {
          sendJson(res, 200, {
            task: await orchestrator.mergeTaskBranch(taskId),
          });
          return;
        }
        if (action === "revert" && req.method === "POST") {
          sendJson(res, 200, {
            task: orchestrator.recordRevert(taskId),
          });
          return;
        }
        if (action === "worktree" && req.method === "DELETE") {
          sendJson(res, 200, {
            task: await orchestrator.cleanupWorktree(taskId),
          });
          return;
        }
      }
      if (req.method === "GET" && url.pathname === "/api/factory/events") {
        res.writeHead(200, {
          "cache-control": "no-cache",
          connection: "keep-alive",
          "content-type": "text/event-stream; charset=utf-8",
        });
        res.write(
          `data: ${JSON.stringify({ tasks: orchestrator.listTasks(), type: "init" })}\n\n`
        );
        taskSseClients.add(res);
        req.on("close", () => {
          taskSseClients.delete(res);
        });
        return;
      }
      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const server = createServer((req, res) => {
    handleRequest(req, res).catch(() => undefined);
  });
  server.keepAliveTimeout = 0;

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const actualPort =
    addr !== null && typeof addr === "object" ? addr.port : (options.port ?? 0);

  return {
    close: () =>
      new Promise<void>((resolveClose) => {
        scheduler.stop();
        unsubscribeTasks();
        orchestrator.dispose();
        ui.close();
        for (const client of taskSseClients) {
          client.end();
        }
        taskSseClients.clear();
        server.closeIdleConnections();
        server.close(() => resolveClose());
      }),
    getConfig: () => cachedConfig,
    orchestrator,
    port: actualPort,
    reloadConfig,
    scheduler,
    server,
    url: `http://127.0.0.1:${actualPort}`,
  };
};
