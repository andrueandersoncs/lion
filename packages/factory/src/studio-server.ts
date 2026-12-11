/**
 * Local loopback HTTP + SSE server (`127.0.0.1`) for the live Lion Software Factory.
 * Serves the declarative Lion @lionlang/ui program (`src/lion/factory-ui.json`) via
 * `@lionlang/ui/live-shell.js` (`/api/ops/ui`, `/api/ops/action`, `/api/ops/events`),
 * backed by the real FactoryOrchestrator (agy / claude-code / codex in isolated git
 * worktrees, SHA-pinned gates, proof/trace certificates, and fail-closed branch merge).
 */

import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { dirname, resolve } from "node:path";
import {
  createFactoryOrchestrator,
  type FactoryOrchestrator,
} from "./factory-orchestrator.ts";
import type { WorkerHarnessKind } from "./runtime-kernel.ts";
import {
  renderLiveShellPageHtml,
  resolveLionUiAssetPath,
} from "./studio-html.ts";
import {
  buildFactoryStudioSnapshot,
  runStudioMutation,
  runStudioRuntimeDemo,
  type StudioMutationRequest,
} from "./studio-snapshot.ts";
import {
  createInitialUiState,
  dispatchFactoryUiAction,
  evaluateFactoryUiTree,
  type FactoryUiTab,
} from "./studio-ui.ts";

export interface FactoryStudioServerHandle {
  readonly close: () => Promise<void>;
  readonly orchestrator: FactoryOrchestrator;
  readonly port: number;
  readonly server: Server;
  readonly url: string;
}

const readJsonBody = async (
  req: IncomingMessage
): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  return text.length === 0 ? {} : (JSON.parse(text) as Record<string, unknown>);
};

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(body));
};

const parseMutationRequest = (
  body: Record<string, unknown>
): StudioMutationRequest => {
  const kind = body.kind;
  if (kind === "add_edge" || kind === "remove_edge") {
    const from = String(body.from ?? "").trim();
    const to = String(body.to ?? "").trim();
    if (from.length === 0 || to.length === 0) {
      throw new Error("Both 'from' and 'to' stage names are required.");
    }
    return { from, kind, to };
  }
  if (kind === "grant_secret") {
    const worker = String(body.worker ?? "").trim();
    const secret = String(body.secret ?? "").trim();
    if (worker.length === 0 || secret.length === 0) {
      throw new Error("Both 'worker' and 'secret' are required.");
    }
    return { kind, secret, worker };
  }
  throw new Error(`Unsupported mutation kind: ${String(kind)}`);
};

const TASK_ACTION_RE =
  /^\/api\/factory\/tasks\/([^/]+)\/(step|run|stop|gate|verify-trace|merge|worktree)$/;

const VALID_TABS = new Set<FactoryUiTab>([
  "workbench",
  "blueprint",
  "proofs",
  "workers",
  "intent",
]);

/** Starts a loopback-only local HTTP+SSE server hosting the live @lionlang/ui Lion Software Factory. */
export const startFactoryStudioServer = async (options: {
  readonly factoryDir: string;
  readonly intentDbPath?: string;
  readonly port?: number;
  readonly repoRoot?: string;
  readonly runtimeDir?: string;
  readonly specsDir?: string;
}): Promise<FactoryStudioServerHandle> => {
  const factoryDir = resolve(options.factoryDir);
  const repoRoot = resolve(options.repoRoot ?? dirname(factoryDir));
  const snapshotOpts = {
    factoryDir,
    ...(options.intentDbPath === undefined
      ? {}
      : { intentDbPath: resolve(options.intentDbPath) }),
    ...(options.specsDir === undefined
      ? {}
      : { specsDir: resolve(options.specsDir) }),
  };

  let cachedSnapshot = await buildFactoryStudioSnapshot(snapshotOpts);
  const uiState = createInitialUiState(cachedSnapshot);
  let uiRev = 1;

  const stylesCss = readFileSync(resolveLionUiAssetPath("styles.css"), "utf8");
  const liveShellJs = readFileSync(
    resolveLionUiAssetPath("live-shell.js"),
    "utf8"
  );

  const orchestrator = createFactoryOrchestrator({
    factoryDir,
    ...(options.intentDbPath === undefined
      ? {}
      : { intentDbPath: resolve(options.intentDbPath) }),
    repoRoot,
    ...(options.runtimeDir === undefined
      ? {}
      : { runtimeDir: resolve(options.runtimeDir) }),
  });

  const buildLivePayload = async (tabOverride?: string) => {
    const tabCandidate = (tabOverride ?? "") as FactoryUiTab;
    if (VALID_TABS.has(tabCandidate)) {
      uiState.activeTab = tabCandidate;
    }
    const tree = await evaluateFactoryUiTree(
      cachedSnapshot,
      orchestrator.listTasks(),
      uiState
    );
    return { activeTab: uiState.activeTab, rev: uiRev, tree };
  };

  const uiSseClients = new Set<ServerResponse>();
  let broadcastQueued = false;
  const broadcastUiNow = (): void => {
    uiRev += 1;
    if (uiSseClients.size === 0 || broadcastQueued) {
      return;
    }
    broadcastQueued = true;
    setTimeout(() => {
      broadcastQueued = false;
      buildLivePayload()
        .then((payload) => {
          const frame = `event: ui\ndata: ${JSON.stringify(payload)}\n\n`;
          for (const client of uiSseClients) {
            client.write(frame);
          }
        })
        .catch(() => undefined);
    }, 60);
  };

  const unsubscribe = orchestrator.subscribe(() => {
    broadcastUiNow();
  });

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, {
          "cache-control": "no-store",
          "content-type": "text/html; charset=utf-8",
        });
        res.end(renderLiveShellPageHtml("dark"));
        return;
      }
      if (req.method === "GET" && url.pathname === "/assets/styles.css") {
        res.writeHead(200, {
          "cache-control": "no-store",
          "content-type": "text/css; charset=utf-8",
        });
        res.end(stylesCss);
        return;
      }
      if (req.method === "GET" && url.pathname === "/assets/live-shell.js") {
        res.writeHead(200, {
          "cache-control": "no-store",
          "content-type": "application/javascript; charset=utf-8",
        });
        res.end(liveShellJs);
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/ops/ui") {
        const tabParam = url.searchParams.get("tab") ?? undefined;
        sendJson(res, 200, await buildLivePayload(tabParam));
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/ops/events") {
        res.writeHead(200, {
          "cache-control": "no-store",
          connection: "keep-alive",
          "content-type": "text/event-stream; charset=utf-8",
        });
        const initial = await buildLivePayload(
          url.searchParams.get("tab") ?? undefined
        );
        res.write(`event: ui\ndata: ${JSON.stringify(initial)}\n\n`);
        uiSseClients.add(res);
        req.once("close", () => {
          uiSseClients.delete(res);
        });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/ops/action") {
        if (req.headers["x-lion-ops"] !== "1") {
          sendJson(res, 403, { error: "Missing X-Lion-Ops CSRF header" });
          return;
        }
        const body = await readJsonBody(req);
        try {
          await dispatchFactoryUiAction({
            action: body.action,
            factoryDir,
            orchestrator,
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
        uiRev += 1;
        const payload = await buildLivePayload();
        const frame = `event: ui\ndata: ${JSON.stringify(payload)}\n\n`;
        for (const client of uiSseClients) {
          client.write(frame);
        }
        sendJson(res, 200, payload);
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/factory/tasks") {
        sendJson(res, 200, { tasks: orchestrator.listTasks() });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/factory/tasks") {
        const body = await readJsonBody(req);
        const title = String(body.title ?? "").trim();
        const goal = String(body.goal ?? "").trim();
        if (title.length === 0 || goal.length === 0) {
          throw new Error("Both 'title' and 'goal' are required.");
        }
        const rawHarness = String(body.harness ?? "agy") as WorkerHarnessKind;
        const shellCommand =
          typeof body.shellCommand === "string" &&
          body.shellCommand.trim().length > 0
            ? body.shellCommand.trim()
            : undefined;
        const task = await orchestrator.createTask({
          autoStart: body.autoStart !== false,
          goal,
          harness: rawHarness,
          recordIntent: body.recordIntent === true,
          ...(shellCommand === undefined ? {} : { shellCommand }),
          title,
        });
        sendJson(res, 201, { task });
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
        if (action === "stop" && req.method === "POST") {
          sendJson(res, 200, { task: orchestrator.stopTask(taskId) });
          return;
        }
        if (action === "gate" && req.method === "POST") {
          const body = await readJsonBody(req);
          const decision =
            body.decision === "revise" ? "revise" : ("approved" as const);
          const feedback =
            typeof body.feedback === "string" ? body.feedback : undefined;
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
        if (action === "worktree" && req.method === "DELETE") {
          sendJson(res, 200, {
            task: await orchestrator.cleanupWorktree(taskId),
          });
          return;
        }
      }
      if (req.method === "GET" && url.pathname === "/api/snapshot") {
        if (url.searchParams.get("refresh") === "1") {
          cachedSnapshot = await buildFactoryStudioSnapshot(snapshotOpts);
        }
        sendJson(res, 200, cachedSnapshot);
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/simulate") {
        const body = await readJsonBody(req);
        const mutation = parseMutationRequest(body);
        const scenario = await runStudioMutation(factoryDir, mutation, {
          description: `Live mutation (${mutation.kind}) executed against ${factoryDir}.`,
          id: "custom",
          label:
            mutation.kind === "grant_secret"
              ? `Live: Grant ${mutation.secret} -> ${mutation.worker}`
              : `Live: ${mutation.kind} (${mutation.from} -> ${mutation.to})`,
          mutationKind: "custom",
        });
        sendJson(res, 200, scenario);
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/runtime") {
        const body = await readJsonBody(req);
        const runtimeSnapshot = await runStudioRuntimeDemo({
          rejectReviewOnce: body.rejectReviewOnce === true,
          skipGateApproval: body.skipGateApproval === true,
        });
        sendJson(res, 200, runtimeSnapshot);
        return;
      }
      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 400, { error: message });
    }
  };

  const server = createServer((req, res) => {
    handleRequest(req, res).catch(() => undefined);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port ?? 4177, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const actualPort =
    addr !== null && typeof addr === "object"
      ? addr.port
      : (options.port ?? 4177);
  const url = `http://127.0.0.1:${actualPort}`;
  return {
    close: () => {
      unsubscribe();
      orchestrator.dispose();
      for (const client of uiSseClients) {
        client.end();
      }
      uiSseClients.clear();
      return new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err === undefined) {
            resolveClose();
          } else {
            rejectClose(err);
          }
        });
      });
    },
    orchestrator,
    port: actualPort,
    server,
    url,
  };
};
