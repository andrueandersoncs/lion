import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { archiveWorkerRunReport, startOpsServer } from "../ops-server.ts";
import {
  collectOpsSnapshot,
  isLocalPidAlive,
  type OpsSnapshot,
  readResearchInbox,
  readWorkerLogTail,
} from "../ops-snapshot.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import { withSharedQueueRetry } from "../queue-cli.ts";
import { resolveSharedResearchInboxPath } from "../research-execute-helpers.ts";
import {
  claimWorkTask,
  enqueueWorkTask,
  recordWorkerHeartbeat,
} from "../work-queue.ts";
import { recordSqliteWorkHeartbeat } from "../work-queue-sqlite.ts";
import {
  appendWorkerLogLine,
  buildWorkerRunTraceIngestProgram,
  formatAgentStreamLogLines,
  recordWorkerRunTrace,
} from "../worker-cli.ts";
import { LOOPBACK_ERR_RE, slugArb } from "./ops-control-plane-fixtures.ts";

describe("Lion Mission Control (ops-server, external workers, trace memory)", () => {
  it.effect.prop(
    "startOpsServer enforces loopback-only + CSRF, serves @lionlang/ui live-shell, and mutates SQLite WAL & research inbox live",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-test-"));
        const storePath = join(tmpDir, "lion-project.sqlite");
        let srv: Awaited<ReturnType<typeof startOpsServer>> | undefined;
        try {
          await expect(
            startOpsServer({
              host: "0.0.0.0",
              pollIntervalMs: 0,
              port: 0,
              repoRoot: tmpDir,
              storePath,
            })
          ).rejects.toThrow(LOOPBACK_ERR_RE);

          const activeSrv = await startOpsServer({
            host: "127.0.0.1",
            pollIntervalMs: 0,
            port: 0,
            repoRoot: tmpDir,
            storePath,
          });
          srv = activeSrv;
          const authHeaders = {
            Authorization: `Bearer ${activeSrv.authToken}`,
          };

          const indexRes = await fetch(activeSrv.launchUrl);
          expect(indexRes.status).toBe(200);
          expect(await indexRes.text()).toContain('id="lion-live-root"');

          const sessionCookieHeader = {
            Cookie: `lion_ops_session=${activeSrv.authToken}`,
          };
          const shellRes = await fetch(`${activeSrv.url}/ops-shell.js`, {
            headers: sessionCookieHeader,
          });
          expect(shellRes.status).toBe(200);
          expect((await shellRes.text()).length).toBeGreaterThan(1000);

          const cssRes = await fetch(`${activeSrv.url}/ui-styles.css`, {
            headers: sessionCookieHeader,
          });
          expect(cssRes.status).toBe(200);
          expect(await cssRes.text()).toContain(".ops-shell");

          const uiRes = await fetch(`${activeSrv.url}/api/ops/ui`, {
            headers: authHeaders,
          });
          expect(uiRes.status).toBe(200);
          const uiJson = (await uiRes.json()) as {
            readonly rev: number;
            readonly tree: { readonly $ui: string };
          };
          expect(uiJson.tree.$ui).toBe("stack");

          // CSRF rejection without X-Lion-Ops: 1 (even with valid Bearer token)
          const csrfRes = await fetch(`${activeSrv.url}/api/ops/action`, {
            body: JSON.stringify({ action: { type: "refresh" } }),
            headers: {
              ...authHeaders,
              "Content-Type": "application/json",
            },
            method: "POST",
          });
          expect(csrfRes.status).toBe(403);

          const postAction = async (
            action: Record<string, unknown>,
            value?: unknown
          ) =>
            fetch(`${activeSrv.url}/api/ops/action`, {
              body: JSON.stringify({ action, value }),
              headers: {
                ...authHeaders,
                "Content-Type": "application/json",
                "X-Lion-Ops": "1",
              },
              method: "POST",
            });

          // Disallowed action rejected with 400
          const badRes = await postAction({ type: "exec-arbitrary" });
          expect(badRes.status).toBe(400);

          // Enqueue task through drafts + enqueue-task and verify SWMR syncReplica reflects it immediately
          const taskId = `ops-task-${slug}`;
          expect(
            (
              await postAction(
                { field: "taskId", type: "update-draft" },
                taskId
              )
            ).status
          ).toBe(200);
          expect(
            (
              await postAction(
                { field: "taskTitle", type: "update-draft" },
                `Verify ${slug} live`
              )
            ).status
          ).toBe(200);
          expect(
            (
              await postAction(
                { field: "taskMagnitude", type: "update-draft" },
                "S"
              )
            ).status
          ).toBe(200);
          const enqRes = await postAction({ type: "enqueue-task" });
          expect(enqRes.status).toBe(200);

          const snapRes = await fetch(`${activeSrv.url}/api/ops/snapshot`, {
            headers: authHeaders,
          });
          expect(snapRes.status).toBe(200);
          const snap = (await snapRes.json()) as OpsSnapshot;
          expect(snap.tasks.some((t) => t.id === taskId)).toBe(true);
          expect(snap.claimableCount).toBe(1);

          // Advance work clock
          expect((await postAction({ type: "advance-clock" })).status).toBe(
            200
          );

          // Add & remove inbox lead in isolated temp repo
          const leadUrl = `https://example.org/papers/${slug}`;
          expect(
            (
              await postAction(
                { field: "inboxUrl", type: "update-draft" },
                leadUrl
              )
            ).status
          ).toBe(200);
          expect(
            (
              await postAction(
                { field: "inboxTitle", type: "update-draft" },
                `Paper ${slug}`
              )
            ).status
          ).toBe(200);
          expect((await postAction({ type: "add-inbox-lead" })).status).toBe(
            200
          );

          // Mutable runtime inbox state never creates or dirties git-tracked research/inbox.json
          expect(existsSync(join(tmpDir, "research/inbox.json"))).toBe(false);
          const runtimeInboxPath = resolveSharedResearchInboxPath(tmpDir);
          expect(existsSync(runtimeInboxPath)).toBe(true);
          const inboxItemsNow = readResearchInbox(tmpDir);
          expect(inboxItemsNow).toHaveLength(1);
          expect(inboxItemsNow[0]?.url).toBe(leadUrl);

          const leadId = inboxItemsNow[0]?.id ?? "";
          expect(
            (await postAction({ leadId, type: "remove-inbox-lead" })).status
          ).toBe(200);
          expect(existsSync(join(tmpDir, "research/inbox.json"))).toBe(false);
          expect(readResearchInbox(tmpDir)).toHaveLength(0);

          // Switch tabs across all 6 views cleanly + re-verify models & queue scout lead
          for (const tab of [
            "queue",
            "workers",
            "researchers",
            "merge",
            "proofs",
            "overview",
          ]) {
            const tabRes = await postAction({ tab, type: "set-tab" });
            expect(tabRes.status).toBe(200);
          }

          const debouncedRes = await postAction(
            { debounce: true, field: "taskId", type: "update-draft" },
            `deb-${slug}`
          );
          expect(debouncedRes.status).toBe(200);
          const debJson = (await debouncedRes.json()) as {
            readonly ok: boolean;
            readonly tree?: unknown;
          };
          expect(debJson.ok).toBe(true);
          expect(debJson.tree).toBeUndefined();

          const queueLeadRes = await postAction({
            domain: "pl_compilers",
            level: "system",
            title: `Scout ${slug}`,
            type: "queue-scout-lead",
            url: `https://arxiv.org/abs/2601.${slug}`,
          });
          expect(queueLeadRes.status).toBe(200);

          // Discard non-research branch must fail closed with 400
          const badDiscard = await postAction({
            branchName: "main",
            type: "discard-research-branch",
          });
          expect(badDiscard.status).toBe(400);

          const badMergeEnq = await postAction({
            branchName: "main",
            type: "enqueue-research-merge",
          });
          expect(badMergeEnq.status).toBe(400);

          const selResearchRes = await postAction({
            runId: `20261205-${slug}`,
            type: "select-research-run",
          });
          expect(selResearchRes.status).toBe(200);

          const verifyRes = await postAction({ type: "verify-models" });
          expect(verifyRes.status).toBe(200);

          // Multi-tab ?tab= isolation: /api/ops/ui?tab=queue and ?tab=proofs stay independent
          const qUi = (await (
            await fetch(`${activeSrv.url}/api/ops/ui?tab=queue`, {
              headers: authHeaders,
            })
          ).json()) as { readonly activeTab?: string; readonly tree: unknown };
          const pUi = (await (
            await fetch(`${activeSrv.url}/api/ops/ui?tab=proofs`, {
              headers: authHeaders,
            })
          ).json()) as { readonly activeTab?: string; readonly tree: unknown };
          expect(qUi.activeTab).toBe("queue");
          expect(JSON.stringify(qUi.tree)).toContain("ops-tab-queue");
          expect(pUi.activeTab).toBe("proofs");
          expect(JSON.stringify(pUi.tree)).toContain("ops-tab-proofs");

          // Autonomy schedule and auto-land branch toggles persist cleanly
          const autoOn = await postAction({ type: "set-autonomy" }, "60");
          expect(autoOn.status).toBe(200);
          const autoOff = await postAction({ type: "set-autonomy" }, "0");
          expect(autoOff.status).toBe(200);
          const landOff = await postAction({ type: "set-auto-land" }, false);
          expect(landOff.status).toBe(200);
          const landOn = await postAction({ type: "set-auto-land" }, true);
          expect(landOn.status).toBe(200);
          const mUi = (await (
            await fetch(`${activeSrv.url}/api/ops/ui?tab=merge`, {
              headers: authHeaders,
            })
          ).json()) as { readonly tree: unknown };
          expect(JSON.stringify(mUi.tree)).toContain("ops-merge-auto-land");

          // Non-destructive archive-run moves .json and .log to .cache/worker-runs/archived/
          const runsDir = join(tmpDir, ".cache/worker-runs");
          mkdirSync(runsDir, { recursive: true });
          const repFile = join(runsDir, `arch-${slug}-e1.json`);
          const logFile = join(runsDir, `arch-${slug}-e1.log`);
          writeFileSync(
            repFile,
            JSON.stringify({
              agentId: "worker-1",
              branch: `worker/arch-${slug}-e1`,
              epoch: 1,
              ok: false,
              taskId: `arch-${slug}`,
            })
          );
          appendWorkerLogLine(logFile, `started arch-${slug}`);
          expect(
            formatAgentStreamLogLines(
              "stdout",
              '{"type":"tool_use","name":"read_file"}\n'
            )
          ).toEqual(["tool: read_file"]);
          expect(readWorkerLogTail(tmpDir, `arch-${slug}`, 1)).toHaveLength(1);

          const archRes = await postAction({
            epoch: 1,
            taskId: `arch-${slug}`,
            type: "archive-run",
          });
          expect(archRes.status).toBe(200);
          expect(existsSync(repFile)).toBe(false);
          expect(existsSync(logFile)).toBe(false);
          expect(
            existsSync(join(runsDir, "archived", `arch-${slug}-e1.json`))
          ).toBe(true);
          expect(
            existsSync(join(runsDir, "archived", `arch-${slug}-e1.log`))
          ).toBe(true);
          expect(archiveWorkerRunReport(tmpDir, `missing-${slug}`, 9)).toBe(
            false
          );

          // Seed a dummy file just to ensure cleanup handles nested artifacts
          writeFileSync(join(tmpDir, "ok.txt"), "ok", "utf8");
        } finally {
          if (srv !== undefined) {
            await srv.close();
          }
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "collectOpsSnapshot and pure Lion UI surface external/surviving workers from SQLite heartbeats & active leases and filter stopped or dead PIDs",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        expect(isLocalPidAlive(process.pid)).toBe(true);
        expect(isLocalPidAlive(0)).toBe(false);
        expect(isLocalPidAlive(-5)).toBe(false);

        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-ext-worker-"));
        const storePath = join(tmpDir, "lion-project.sqlite");
        const taskId = `ext-${slug}`;
        const agentId = `worker-${slug}`;
        const nowMs = Date.now();
        try {
          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            await enqueueWorkTask(h.session, {
              createdAtMs: nowMs,
              id: taskId,
              magnitude: "M",
              title: `External task ${slug}`,
            });
            await claimWorkTask(h.session, {
              agentId,
              nowMs,
              taskId,
              ttlMs: 300_000,
            });
          });

          // 1. Lease-only fallback (pre-heartbeat external worker) surfaces immediately even with processes: []
          // Reset mirrored SQLite heartbeat_at_ms to 0 to simulate a pre-heartbeat lease row.
          recordSqliteWorkHeartbeat(storePath, {
            agentId,
            branch: "",
            epoch: 1,
            phase: "running",
            pid: 0,
            taskId,
            updatedAtMs: 0,
          });
          const leaseSnap = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmpDir,
            storePath,
          });
          expect(leaseSnap.liveWorkers).toHaveLength(1);
          expect(leaseSnap.liveWorkers[0]?.agentId).toBe(agentId);
          expect(leaseSnap.liveWorkers[0]?.source).toBe("lease");
          const ovTree = buildOpsDashboardUi(
            leaseSnap,
            createDefaultOpsUiState(),
            []
          );
          const ovJson = JSON.stringify(ovTree);
          expect(ovJson).toContain("ops-ov-live-workers-table");
          expect(ovJson).toContain("1 active (external)");

          // 2. Explicit live heartbeat with real PID overrides lease fallback with exact PID & branch
          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            await recordWorkerHeartbeat(h.session, {
              agentId,
              branch: `worker/${taskId}-e1`,
              epoch: 1,
              phase: "running",
              pid: process.pid,
              taskId,
              updatedAtMs: nowMs + 100,
            });
          });
          recordSqliteWorkHeartbeat(storePath, {
            agentId,
            branch: `worker/${taskId}-e1`,
            epoch: 1,
            phase: "running",
            pid: process.pid,
            taskId,
            updatedAtMs: nowMs + 100,
          });
          const hbSnap = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmpDir,
            storePath,
          });
          expect(hbSnap.liveWorkers).toHaveLength(1);
          expect(hbSnap.liveWorkers[0]?.source).toBe("heartbeat");
          expect(hbSnap.liveWorkers[0]?.pid).toBe(process.pid);
          const workersTree = buildOpsDashboardUi(
            hbSnap,
            { ...createDefaultOpsUiState(), activeTab: "workers" },
            []
          );
          expect(JSON.stringify(workersTree)).toContain(
            "ops-active-workers-table"
          );

          // 3. Stopped heartbeat + dead PID never leaves ghost worker rows once task isn't actively running
          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            await recordWorkerHeartbeat(h.session, {
              agentId,
              branch: `worker/${taskId}-e1`,
              epoch: 1,
              phase: "stopped",
              pid: process.pid,
              taskId,
              updatedAtMs: nowMs + 200,
            });
          });
          recordSqliteWorkHeartbeat(storePath, {
            agentId,
            branch: `worker/${taskId}-e1`,
            epoch: 1,
            phase: "stopped",
            pid: process.pid,
            taskId,
            updatedAtMs: nowMs + 200,
          });
          const stoppedSnap = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmpDir,
            storePath,
          });
          // Lease is still claimed so lease fallback still tracks the open lease until released,
          // and no duplicate heartbeat entry exists.
          expect(stoppedSnap.liveWorkers).toHaveLength(1);
          expect(stoppedSnap.liveWorkers[0]?.source).toBe("lease");

          // 4. Worker trace ingestion + Mission Control traceMemory summary & UI card
          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            const built = buildWorkerRunTraceIngestProgram({
              afi: 0,
              agentId,
              branch: `worker/${taskId}-e1`,
              changedFiles: ["packages/metrics/src/ops-snapshot.ts"],
              epoch: 1,
              finalText: `Completed ${taskId} with sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456 redacted`,
              missingDeliverables: [],
              ok: true,
              runId: `${taskId}-e1`,
              taskId,
              taskTitle: `Trace ${taskId}`,
              tokens: 900,
              turns: 3,
            });
            expect(JSON.stringify(built.program)).not.toContain(
              "sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456"
            );
            const okTrace = await recordWorkerRunTrace(h.session, {
              afi: 0,
              agentId,
              branch: `worker/${taskId}-e1`,
              changedFiles: ["packages/metrics/src/ops-snapshot.ts"],
              epoch: 1,
              finalText: `Completed ${taskId}`,
              missingDeliverables: [],
              ok: true,
              runId: `${taskId}-e1`,
              taskId,
              taskTitle: `Trace ${taskId}`,
              tokens: 900,
              turns: 3,
            });
            expect(okTrace).toBe(true);
          });
          const tmSnap = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmpDir,
            storePath,
          });
          expect(tmSnap.traceMemory?.traceCount).toBeGreaterThanOrEqual(1);
          expect(tmSnap.traceMemory?.cleanPassCount).toBeGreaterThanOrEqual(1);
          const tmTree = buildOpsDashboardUi(
            tmSnap,
            { ...createDefaultOpsUiState(), activeTab: "overview" },
            []
          );
          expect(JSON.stringify(tmTree)).toContain("ops-ov-trace-memory");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
