import { spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  createProjectionManager,
  type MaterializedEntityDocument,
  materializedEntityPath,
  type ProjectionDelivery,
  startLionServer,
} from "@lionlang/cli/runtime";
import { openJournal } from "@lionlang/core/logic/journal";
import {
  MemoryObjectStore,
  openObjectStoreJournal,
  readJsonObject,
} from "@lionlang/core/logic/object-store";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import { startOpsServer } from "../ops-server.ts";
import {
  buildQaMediaStem,
  captureQaVideoForTask,
  resolveSharedQaMediaDir,
  selectDefaultQaTargetUrl,
} from "../qa-video-capture.ts";
import { isQaMediaFilenameAllowed } from "../qa-video-kernel.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  parseScenarioSpec,
  type ScenarioCheckRecord,
  validateScenarioResult,
} from "../scenario-qa.ts";
import { REPOSITORY } from "../sources.ts";
import { queryWorkQaArtifacts } from "../work-queue.ts";

const TASK_ID = "res-durable-watermark-projections-and-dlq";
const COMMIT_SHA = "70c79476f0cf7d018f24f385707716b18a218725";
const WEBM_EXT_RE = /\.webm$/;
const PNG_EXT_RE = /\.png$/;
const HEX_SHA_RE = /^[0-9a-f]+$/;
const SAFE_SEGMENT_RE = /^[a-z0-9][a-z0-9_-]{0,20}$/;
const SERVE_LISTEN_RE = /listening at (http:\/\/[^\s]+)/;

const epochArb = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(25)
);

const shaArb = Schema.String.check(
  Schema.isMinLength(6),
  Schema.isMaxLength(16),
  Schema.isPattern(HEX_SHA_RE)
);

const segmentArb = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(20),
  Schema.isPattern(SAFE_SEGMENT_RE)
);

const allocateFreeLoopbackPort = (): Promise<number> =>
  new Promise((resolvePort, rejectPort) => {
    const srv = createNetServer();
    srv.once("error", rejectPort);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr !== null && typeof addr === "object") {
        const port = addr.port;
        srv.close(() => resolvePort(port));
      } else {
        srv.close(() =>
          rejectPort(new Error("Failed to allocate free loopback port"))
        );
      }
    });
  });

const runCliJson = (
  args: readonly string[]
): Promise<Record<string, unknown>> =>
  new Promise((resolveJson, rejectJson) => {
    const child = spawn(
      "bun",
      ["run", join(REPOSITORY, "packages", "cli", "src", "bin.ts"), ...args],
      {
        cwd: REPOSITORY,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    let stdoutBuf = "";
    let stderrBuf = "";
    const deadline = AbortSignal.timeout(30_000);
    const onAbort = () => {
      child.kill("SIGKILL");
      rejectJson(
        new Error(
          `Timed out running lion CLI (${args.join(" ")}): stderr=${stderrBuf}`
        )
      );
    };
    deadline.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (chunk: unknown) => {
      stdoutBuf += String(chunk);
    });
    child.stderr?.on("data", (chunk: unknown) => {
      stderrBuf += String(chunk);
    });
    child.on("error", (err) => {
      deadline.removeEventListener("abort", onAbort);
      rejectJson(err);
    });
    child.on("close", (code) => {
      deadline.removeEventListener("abort", onAbort);
      if (code !== 0) {
        rejectJson(
          new Error(
            `lion CLI exited ${code ?? "signal"}: stdout=${stdoutBuf} stderr=${stderrBuf}`
          )
        );
        return;
      }
      try {
        resolveJson(JSON.parse(stdoutBuf.trim()) as Record<string, unknown>);
      } catch (err) {
        rejectJson(err);
      }
    });
  });

const spawnLiveLionServe = (
  port: number,
  authToken: string
): Promise<{ readonly close: () => Promise<void>; readonly url: string }> =>
  new Promise((resolveHandle, rejectHandle) => {
    const child = spawn(
      "bun",
      [
        "run",
        join(REPOSITORY, "packages", "cli", "src", "bin.ts"),
        "serve",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--auth-token",
        authToken,
      ],
      {
        cwd: REPOSITORY,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    let stdoutBuf = "";
    let stderrBuf = "";
    let settled = false;
    const deadline = AbortSignal.timeout(20_000);
    const close = () =>
      new Promise<void>((resolveClose) => {
        if (child.exitCode !== null || child.killed) {
          resolveClose();
          return;
        }
        const killSignal = AbortSignal.timeout(2000);
        const onKillTimeout = () => {
          if (child.exitCode === null) {
            child.kill("SIGKILL");
          }
          resolveClose();
        };
        killSignal.addEventListener("abort", onKillTimeout, { once: true });
        child.once("exit", () => {
          killSignal.removeEventListener("abort", onKillTimeout);
          resolveClose();
        });
        child.kill("SIGTERM");
      });
    const onAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill("SIGKILL");
      rejectHandle(
        new Error(
          `Timed out waiting for lion serve (stdout=${stdoutBuf}, stderr=${stderrBuf})`
        )
      );
    };
    deadline.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (chunk: unknown) => {
      stdoutBuf += String(chunk);
      const match = SERVE_LISTEN_RE.exec(stdoutBuf);
      if (!settled && match?.[1] !== undefined) {
        settled = true;
        deadline.removeEventListener("abort", onAbort);
        resolveHandle({ close, url: match[1] });
      }
    });
    child.stderr?.on("data", (chunk: unknown) => {
      stderrBuf += String(chunk);
    });
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        deadline.removeEventListener("abort", onAbort);
        rejectHandle(err);
      }
    });
    child.on("exit", (code) => {
      if (!settled) {
        settled = true;
        deadline.removeEventListener("abort", onAbort);
        rejectHandle(
          new Error(
            `lion serve exited early (${code ?? "signal"}): stdout=${stdoutBuf} stderr=${stderrBuf}`
          )
        );
      }
    });
  });

describe("QA verification & walkthrough video for res-durable-watermark-projections-and-dlq (70c79476)", () => {
  it.prop(
    "buildQaMediaStem produces valid QA media filenames and materializedEntityPath stays normalized without traversal across epochs, SHAs, and entity segments",
    {
      entityId: segmentArb,
      epoch: epochArb,
      graph: segmentArb,
      prefix: segmentArb,
      sha: shaArb,
    },
    ({ entityId, epoch, graph, prefix, sha }) => {
      const stem = buildQaMediaStem(TASK_ID, epoch, sha);
      expect(isQaMediaFilenameAllowed(`${stem}.webm`)).toBe(true);
      expect(isQaMediaFilenameAllowed(`${stem}.png`)).toBe(true);

      const entityPath = materializedEntityPath(prefix, graph, entityId);
      expect(entityPath).toBe(`${prefix}/${graph}/${entityId}.json`);
      expect(entityPath.includes("..")).toBe(false);
      expect(entityPath.includes("//")).toBe(false);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect(
    "verifies live CLI TLA+ fencing proof, live lion serve opt-in /v1/projections, HTTP DLQ & materialized tombstones, checkpoint chunk cursor durability, Playwright walkthrough videos, HTTP 206 playback, and scenario spec validation",
    () =>
      Effect.promise(async () => {
        const checks: ScenarioCheckRecord[] = [];
        const tmp = mkdtempSync(join(tmpdir(), "lion-proj-qa-walkthrough-"));
        const storePath = join(tmp, "lion-project.sqlite");

        try {
          // 1. Live `lion` CLI run of formal TLA+ fencing & negative bug-model spec
          const tlaResult = await runCliJson([
            join(
              REPOSITORY,
              "packages",
              "cli",
              "specs",
              "durable-projections-tla.lion.json"
            ),
          ]);
          expect(tlaResult.fencing_valid).toBe(true);
          expect(tlaResult.fencing_proved).toBe(true);
          expect(tlaResult.zombie_bug_caught).toBe(true);
          expect(tlaResult.stop_bug_caught).toBe(true);
          expect(tlaResult.chunk_bug_caught).toBe(true);
          const tlaProofFlags = Object.keys(tlaResult).sort().join(",");
          checks.push({
            evidence: `Live lion CLI verified durable-projections-tla.lion.json: ${tlaProofFlags} all true`,
            id: "cli-tla-fencing-proof-verified",
            status: "pass",
          });

          // 2. Live `lion serve` CLI opt-in fail-closed /v1/projections verification
          const servePort = await allocateFreeLoopbackPort();
          const serveToken = "proj-qa-cli-serve-token";
          const liveServe = await spawnLiveLionServe(servePort, serveToken);
          try {
            const healthRes = await fetch(`${liveServe.url}/health`);
            expect(healthRes.status).toBe(200);

            const unauthRes = await fetch(`${liveServe.url}/v1/projections`);
            expect(unauthRes.status).toBe(401);

            const optIn404Res = await fetch(`${liveServe.url}/v1/projections`, {
              headers: { authorization: `Bearer ${serveToken}` },
            });
            expect(optIn404Res.status).toBe(404);
            const optInBody = (await optIn404Res.json()) as {
              readonly code?: string;
              readonly error?: string;
            };
            expect(optInBody.code).toBe("not_found");
            expect(optInBody.error).toContain("No durable projections");

            checks.push({
              evidence: `Live lion serve at ${liveServe.url}: /health=200, unauth /v1/projections=401, opt-in unconfigured /v1/projections=404`,
              id: "cli-serve-projections-opt-in-404",
              status: "pass",
            });
          } finally {
            await liveServe.close();
          }

          // 3. Live startLionServer HTTP /v1/projections control plane + DLQ + materialized ObjectStore tombstone
          const stateStore = new MemoryObjectStore();
          const exportStore = new MemoryObjectStore();
          const httpToken = "proj-qa-http-token";
          let failCallback = true;
          const callbackDelivered: ProjectionDelivery[] = [];
          const verifiedRoutes = new Set<string>();

          const projServer = await startLionServer({
            authToken: httpToken,
            host: "127.0.0.1",
            port: 0,
            projectionObjectStore: stateStore,
            projections: [
              {
                name: "dlq-hook",
                retry: {
                  deadLetter: true,
                  initialBackoffMs: 1,
                  maxAttempts: 1,
                },
                select: { relations: ["item"] },
                sink: {
                  handler: (batch) => {
                    if (failCallback) {
                      throw new Error("simulated downstream webhook failure");
                    }
                    callbackDelivered.push(batch);
                  },
                  kind: "callback",
                },
              },
              {
                graph: "qa",
                name: "entities-export",
                select: { relations: ["item"] },
                sink: {
                  graph: "qa",
                  kind: "object-store",
                  objectStore: exportStore,
                  prefix: "entities/",
                },
              },
            ],
          });

          try {
            const apiReq = (
              path: string,
              opts: { body?: unknown; method?: string; token?: string } = {}
            ) =>
              fetch(`${projServer.url}${path}`, {
                ...(opts.body === undefined
                  ? {}
                  : { body: JSON.stringify(opts.body) }),
                headers: {
                  ...(opts.token === undefined
                    ? {}
                    : { authorization: `Bearer ${opts.token}` }),
                  "content-type": "application/json",
                },
                method: opts.method ?? "GET",
              });

            expect((await apiReq("/v1/projections")).status).toBe(401);

            const listRes = await apiReq("/v1/projections", {
              token: httpToken,
            });
            expect(listRes.status).toBe(200);
            verifiedRoutes.add("GET /v1/projections");
            const listJson = (await listRes.json()) as {
              readonly projections: readonly { readonly name: string }[];
            };
            expect(listJson.projections.map((p) => p.name)).toEqual([
              "dlq-hook",
              "entities-export",
            ]);

            const commit1 = await apiReq("/v1/commit", {
              body: {
                program: [
                  "begin",
                  ["relation", "item", ["id", "val"], { key: ["id"] }],
                  ["fact", ["item", "e1", "v1"]],
                ],
              },
              method: "POST",
              token: httpToken,
            });
            expect(commit1.status).toBe(200);

            const tickAll = await apiReq("/v1/projections/tick", {
              method: "POST",
              token: httpToken,
            });
            expect(tickAll.status).toBe(200);
            verifiedRoutes.add("POST /v1/projections/tick");

            const e1Path = materializedEntityPath("entities/", "qa", "e1");
            const matDoc = await Effect.runPromise(
              readJsonObject<MaterializedEntityDocument>(
                exportStore,
                e1Path,
                "qa-entity"
              )
            );
            expect(matDoc?.id).toBe("e1");
            expect(matDoc?.tombstone).toBe(false);
            expect(matDoc?.facts).toEqual([
              { relation: "item", tuple: ["e1", "v1"] },
            ]);

            const dlRes = await apiReq(
              "/v1/projections/dlq-hook/dead-letters",
              {
                token: httpToken,
              }
            );
            expect(dlRes.status).toBe(200);
            verifiedRoutes.add("GET /v1/projections/:name/dead-letters");
            const dlJson = (await dlRes.json()) as {
              readonly deadLetters: readonly { readonly deliveryId: string }[];
            };
            expect(dlJson.deadLetters).toHaveLength(1);

            failCallback = false;
            const replayDlRes = await apiReq(
              "/v1/projections/dlq-hook/replay",
              {
                body: { mode: "dead-letters" },
                method: "POST",
                token: httpToken,
              }
            );
            expect(replayDlRes.status).toBe(200);
            verifiedRoutes.add(
              "POST /v1/projections/:name/replay(dead-letters)"
            );

            const tickHookRes = await apiReq("/v1/projections/dlq-hook/tick", {
              method: "POST",
              token: httpToken,
            });
            expect(tickHookRes.status).toBe(200);
            verifiedRoutes.add("POST /v1/projections/:name/tick");
            expect(callbackDelivered).toHaveLength(1);
            expect(callbackDelivered[0]?.entities).toEqual(["e1"]);
            expect(callbackDelivered[0]?.reason).toBe("replay");

            // Retract e1 -> materialized ObjectStore snapshot remains as empty-facts tombstone
            const commitRetract = await apiReq("/v1/commit", {
              body: { program: ["retract", ["item", "e1", "v1"]] },
              method: "POST",
              token: httpToken,
            });
            expect(commitRetract.status).toBe(200);
            const tickExport = await apiReq(
              "/v1/projections/entities-export/tick",
              { method: "POST", token: httpToken }
            );
            expect(tickExport.status).toBe(200);
            const tombstoneDoc = await Effect.runPromise(
              readJsonObject<MaterializedEntityDocument>(
                exportStore,
                e1Path,
                "qa-tombstone"
              )
            );
            expect(tombstoneDoc?.tombstone).toBe(true);
            expect(tombstoneDoc?.facts).toEqual([]);

            // Inspect status + control routes + unknown projection 404
            expect(
              (await apiReq("/v1/projections/dlq-hook", { token: httpToken }))
                .status
            ).toBe(200);
            verifiedRoutes.add("GET /v1/projections/:name");

            expect(
              (
                await apiReq("/v1/projections/dlq-hook/stop", {
                  method: "POST",
                  token: httpToken,
                })
              ).status
            ).toBe(200);
            verifiedRoutes.add("POST /v1/projections/:name/stop");

            expect(
              (
                await apiReq("/v1/projections/dlq-hook/start", {
                  method: "POST",
                  token: httpToken,
                })
              ).status
            ).toBe(200);
            verifiedRoutes.add("POST /v1/projections/:name/start");

            expect(
              (
                await apiReq("/v1/projections/dlq-hook/backfill", {
                  method: "POST",
                  token: httpToken,
                })
              ).status
            ).toBe(200);
            verifiedRoutes.add("POST /v1/projections/:name/backfill");

            expect(
              (
                await apiReq("/v1/projections/dlq-hook/replay", {
                  body: { mode: "from-start" },
                  method: "POST",
                  token: httpToken,
                })
              ).status
            ).toBe(200);
            verifiedRoutes.add("POST /v1/projections/:name/replay(from-start)");

            expect(
              (
                await apiReq("/v1/projections/dlq-hook/dead-letters/discard", {
                  body: {},
                  method: "POST",
                  token: httpToken,
                })
              ).status
            ).toBe(200);
            verifiedRoutes.add(
              "POST /v1/projections/:name/dead-letters/discard"
            );

            expect(
              (
                await apiReq("/v1/projections/does-not-exist", {
                  token: httpToken,
                })
              ).status
            ).toBe(404);
            verifiedRoutes.add("GET /v1/projections/:unknown(404)");

            checks.push({
              evidence: `Live HTTP ${projServer.url}/v1/projections verified ${verifiedRoutes.size} routes, DLQ replay delivery, and materialized ObjectStore JSON snapshot + tombstone`,
              id: "http-projections-watermark-dlq-lifecycle",
              status: "pass",
            });
          } finally {
            await projServer.close();
          }

          // 4. Checkpoint-mode multi-entry WAL chunk cursor + restart durability
          const cpStore = new MemoryObjectStore();
          const osj = await Effect.runPromise(
            openObjectStoreJournal(cpStore, "qa-cp/")
          );
          const journal = await Effect.runPromise(
            openJournal(osj, { ...safeStdlib })
          );
          const cpDelivered: ProjectionDelivery[] = [];
          const cpSource = {
            get database() {
              return journal.database;
            },
            environment: { ...safeStdlib },
            journalStore: osj,
            objectStoreJournal: osj,
            get revision() {
              return journal.revision;
            },
          };

          const cpManager = await createProjectionManager({
            objectStore: cpStore,
            projections: [
              {
                graph: "qa-cp",
                name: "cp-chunked",
                select: { relations: ["item"] },
                sink: {
                  handler: (b) => {
                    cpDelivered.push(b);
                  },
                  kind: "callback",
                },
                watermarkMode: "checkpoint",
              },
            ],
            source: cpSource,
          });

          await Effect.runPromise(
            journal.commitBatch([
              {
                program: [
                  "begin",
                  ["relation", "item", ["id", "val"], { key: ["id"] }],
                  ["fact", ["item", "c1", 1]],
                ],
              },
              { program: ["fact", ["item", "c2", 2]] },
              { program: ["fact", ["item", "c3", 3]] },
            ])
          );

          await cpManager.tick("cp-chunked");
          expect(cpDelivered).toHaveLength(0);

          await Effect.runPromise(
            osj.saveCheckpoint({
              revision: 2,
              snapshot: [
                "begin",
                ["relation", "item", ["id", "val"], { key: ["id"] }],
                ["fact", ["item", "c1", 1]],
                ["fact", ["item", "c2", 2]],
              ],
              timestampMs: Date.now(),
            })
          );
          await cpManager.tick("cp-chunked");
          expect(cpDelivered).toHaveLength(1);
          expect(cpDelivered[0]?.entities).toEqual(["c1", "c2"]);
          const midCpStatus = await cpManager.getProjectionStatus("cp-chunked");
          expect(midCpStatus.walCursor.lastSeq).toBe(2);
          expect(midCpStatus.walCursor.lastChunkKey).toBe("");

          await Effect.runPromise(journal.compact());
          await cpManager.tick("cp-chunked");
          expect(cpDelivered).toHaveLength(2);
          expect(cpDelivered[1]?.entities).toEqual(["c3"]);

          const reopenedCp = await createProjectionManager({
            objectStore: cpStore,
            projections: [
              {
                graph: "qa-cp",
                name: "cp-chunked",
                select: { relations: ["item"] },
                sink: {
                  handler: (b) => {
                    cpDelivered.push(b);
                  },
                  kind: "callback",
                },
                watermarkMode: "checkpoint",
              },
            ],
            source: cpSource,
          });
          const restartedStatus =
            await reopenedCp.getProjectionStatus("cp-chunked");
          expect(restartedStatus.cursorWatermark).toBe(3);
          expect(restartedStatus.walCursor.lastSeq).toBe(3);
          expect(restartedStatus.walCursor.lastChunkKey).toContain(
            "00000000000000000003.json"
          );
          expect(restartedStatus.lag).toBe(0);

          checks.push({
            evidence:
              "Checkpoint-mode projection gated mid-chunk rev 2 without advancing lastChunkKey, resumed c3 on compact rev 3, and restored cursorWatermark=3 across restart",
            id: "checkpoint-chunk-cursor-and-restart-durability",
            status: "pass",
          });

          // 5. Live Mission Control ops-server UI Playwright walkthrough video + HTTP 206 streaming
          let opsVideoFile = "";
          let opsPosterFile = "";
          let docsVideoFile = "";

          const ops = await startOpsServer({
            authToken: "proj-qa-ops-token",
            autoDrainWorkers: false,
            autoLandBranches: false,
            autoUpgradeOnCodeChange: false,
            includeInitialRoadmap: false,
            passiveMirror: true,
            pollIntervalMs: 0,
            port: 0,
            repoRoot: REPOSITORY,
            researchIntervalMin: 0,
            storePath,
            tokenPath: join(tmp, "ops.token"),
          });
          try {
            const qaHandle = await openSharedQueueSession(
              REPOSITORY,
              storePath
            );
            try {
              const opsQa = await captureQaVideoForTask(qaHandle.session, {
                authToken: ops.authToken,
                commitSha: COMMIT_SHA,
                epoch: 1,
                opsBaseUrl: ops.url,
                repoRoot: REPOSITORY,
                storePath,
                surface: "ops",
                targetUrl: ops.url,
                taskId: TASK_ID,
              });
              expect(opsQa.passed).toBe(true);
              expect(opsQa.consoleErrors).toEqual([]);
              expect(opsQa.pageErrors).toEqual([]);
              expect(opsQa.oraclePassed).toBe(true);
              expect(opsQa.oracleViolations).toBe(0);
              expect(opsQa.videoFile).toMatch(WEBM_EXT_RE);
              expect(opsQa.posterFile).toMatch(PNG_EXT_RE);

              const mediaDir = resolveSharedQaMediaDir(REPOSITORY, storePath);
              opsVideoFile = opsQa.videoFile as string;
              opsPosterFile = opsQa.posterFile as string;
              const opsVidPath = join(mediaDir, opsVideoFile);
              const opsPosterPath = join(mediaDir, opsPosterFile);
              expect(existsSync(opsVidPath)).toBe(true);
              expect(statSync(opsVidPath).size).toBeGreaterThan(1000);
              expect(existsSync(opsPosterPath)).toBe(true);
              expect(statSync(opsPosterPath).size).toBeGreaterThan(1000);

              const artifacts = await queryWorkQaArtifacts(qaHandle.session);
              expect(
                artifacts.some(
                  (a) => a.taskId === TASK_ID && a.kind === "video" && a.passed
                )
              ).toBe(true);
              expect(
                artifacts.some(
                  (a) => a.taskId === TASK_ID && a.kind === "poster" && a.passed
                )
              ).toBe(true);

              const rangeRes = await fetch(
                `${ops.url}/api/ops/qa-media/${encodeURIComponent(opsVideoFile)}`,
                {
                  headers: {
                    Authorization: `Bearer ${ops.authToken}`,
                    Range: "bytes=0-1023",
                  },
                }
              );
              expect(rangeRes.status).toBe(206);
              expect(rangeRes.headers.get("content-range")).toContain(
                "bytes 0-"
              );

              checks.push({
                evidence: `${opsQa.summary}; video=${opsVideoFile} (${statSync(opsVidPath).size}B), poster=${opsPosterFile} (${statSync(opsPosterPath).size}B), HTTP 206 verified`,
                id: "ops-server-ui-walkthrough-video-and-http206",
                status: "pass",
              });

              // 6. Live docs/updates.html loopback static HTTP Playwright walkthrough video
              const updatesUrl = selectDefaultQaTargetUrl(
                REPOSITORY,
                "docs",
                "updates"
              );
              const docsQa = await captureQaVideoForTask(qaHandle.session, {
                commitSha: COMMIT_SHA,
                epoch: 1,
                repoRoot: REPOSITORY,
                storePath,
                surface: "docs",
                targetUrl: updatesUrl,
                taskId: `${TASK_ID}-docs`,
              });
              expect(docsQa.passed).toBe(true);
              expect(docsQa.consoleErrors).toEqual([]);
              expect(docsQa.pageErrors).toEqual([]);
              expect(docsQa.oraclePassed).toBe(true);
              expect(docsQa.oracleViolations).toBe(0);
              expect(docsQa.videoFile).toMatch(WEBM_EXT_RE);
              expect(docsQa.posterFile).toMatch(PNG_EXT_RE);

              docsVideoFile = docsQa.videoFile as string;
              const docsVidPath = join(mediaDir, docsVideoFile);
              const docsPosterPath = join(
                mediaDir,
                docsQa.posterFile as string
              );
              expect(existsSync(docsVidPath)).toBe(true);
              expect(statSync(docsVidPath).size).toBeGreaterThan(1000);
              expect(existsSync(docsPosterPath)).toBe(true);
              expect(statSync(docsPosterPath).size).toBeGreaterThan(1000);

              checks.push({
                evidence: `${docsQa.summary}; video=${docsVideoFile} (${statSync(docsVidPath).size}B), poster=${docsQa.posterFile} (${statSync(docsPosterPath).size}B)`,
                id: "docs-updates-ui-walkthrough-video-clean",
                status: "pass",
              });
            } finally {
              qaHandle.close();
            }
          } finally {
            await ops.close();
          }

          // 7. Verify QA media stem safety
          const stem = buildQaMediaStem(TASK_ID, 1, COMMIT_SHA);
          expect(isQaMediaFilenameAllowed(`${stem}.webm`)).toBe(true);
          expect(isQaMediaFilenameAllowed(`${stem}.png`)).toBe(true);
          checks.push({
            evidence: `${stem}.webm and ${stem}.png passed isQaMediaFilenameAllowed`,
            id: "qa-media-stem-safe",
            status: "pass",
          });

          // Validate complete scenario spec against recorded checks & metadata
          const scenarioMd = readFileSync(
            join(REPOSITORY, "qa", "durable-watermark-projections-and-dlq.md"),
            "utf8"
          );
          const spec = parseScenarioSpec(scenarioMd);
          expect(spec.expectIds).toHaveLength(7);
          expect(spec.recordIds).toEqual([
            "commit-sha",
            "tla-proof-flags",
            "http-projection-routes-verified",
            "ops-video-file",
            "ops-poster-file",
            "docs-video-file",
          ]);

          const validation = validateScenarioResult(spec, {
            checks,
            recorded: {
              "commit-sha": COMMIT_SHA,
              "docs-video-file": docsVideoFile,
              "http-projection-routes-verified": verifiedRoutes.size,
              "ops-poster-file": opsPosterFile,
              "ops-video-file": opsVideoFile,
              "tla-proof-flags": tlaProofFlags,
            },
          });
          expect(validation.problems).toEqual([]);
          expect(validation.missingExpectIds).toEqual([]);
          expect(validation.missingRecordIds).toEqual([]);
          expect(validation.ok).toBe(true);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      })
  );
});
