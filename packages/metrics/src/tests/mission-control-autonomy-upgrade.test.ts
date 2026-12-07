import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Effect, Schema } from "effect";
import {
  appendCoordAgentEvent,
  upsertCoordSession,
} from "../../../cli/src/agent-coord-sqlite.ts";
import { startOpsServer } from "../ops-server.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  resolveOpsActionMeta,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { resolveSharedQaMediaDir } from "../qa-video-capture.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { enqueueWorkTask, recordWorkQaArtifact } from "../work-queue.ts";

describe("Mission Control Autonomy Upgrade: pagination, QA video, goals, visibility & typed holes", () => {
  it.effect.prop(
    "serves paginated collections, HTTP 206 QA video ranges, goal steering, live agent events, typed-hole board eval, and valid UI trees across all 7 tabs",
    {
      pageSize: Schema.Int.check(
        Schema.isGreaterThanOrEqualTo(5),
        Schema.isLessThanOrEqualTo(12)
      ),
      taskCount: Schema.Int.check(
        Schema.isGreaterThanOrEqualTo(14),
        Schema.isLessThanOrEqualTo(22)
      ),
    },
    ({ pageSize, taskCount }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-ops-autonomy-"));
        const storePath = join(tmp, "project.sqlite");
        const token = "ops-autonomy-test-token-123456";
        let server: Awaited<ReturnType<typeof startOpsServer>> | undefined;
        try {
          const handle = await openSharedQueueSession(process.cwd(), storePath);
          try {
            for (let i = 0; i < taskCount; i += 1) {
              const id = `feat-pg-${String(i).padStart(2, "0")}`;
              await enqueueWorkTask(handle.session, {
                createdAtMs: 1_700_000_000_000 + i * 1000,
                id,
                magnitude: "S",
                provenance: {
                  enqueuedBy: "property-test",
                  goalId: "aligned-autonomy-100",
                  originKind: i % 2 === 0 ? "human" : "research",
                  originRef: `ref-${i}`,
                  rationale: `Property test task ${i}`,
                },
                title: `Task ${i} for pagination & provenance`,
              });
            }
            const mediaDir = resolveSharedQaMediaDir(process.cwd(), storePath);
            mkdirSync(mediaDir, { recursive: true });
            const videoFile = "qa-feat-pg-00-demo.webm";
            const videoBytes = Buffer.alloc(512, 0x42);
            writeFileSync(join(mediaDir, videoFile), videoBytes);
            await recordWorkQaArtifact(handle.session, {
              artifactId: "qa-art-feat-pg-00",
              commitSha: "abcdef123456",
              epoch: 1,
              kind: "video",
              passed: true,
              relFile: videoFile,
              summary: "0 console errors",
              taskId: "feat-pg-00",
            });
          } finally {
            handle.close();
          }

          upsertCoordSession(storePath, {
            agentId: "antigravity:test-session",
            branch: "mission_control_autonomy_upgrade",
            host: "antigravity",
            intent: "Testing full agent visibility in Mission Control",
            status: "active",
            taskId: "feat-pg-00",
            worktree: process.cwd(),
          });
          appendCoordAgentEvent(storePath, {
            agentId: "antigravity:test-session",
            branch: "mission_control_autonomy_upgrade",
            detail: "Running autonomy upgrade property suite",
            eventKind: "post_tool",
            host: "antigravity",
            pathOrTool: "vitest",
            taskId: "feat-pg-00",
          });

          server = await startOpsServer({
            authToken: token,
            includeInitialRoadmap: false,
            passiveMirror: true,
            port: 0,
            repoRoot: process.cwd(),
            storePath,
          });
          const headers = {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "X-Lion-Ops": "1",
          };

          // 1. Server-side paginated collection API
          const colRes = await fetch(
            `${server.url}/api/ops/collection?name=tasks&page=2&pageSize=${pageSize}`,
            { headers }
          );
          expect(colRes.status).toBe(200);
          const colJson = (await colRes.json()) as {
            readonly items: readonly unknown[];
            readonly page: number;
            readonly pageSize: number;
            readonly total: number;
            readonly totalPages: number;
          };
          expect(colJson.total).toBe(taskCount);
          expect(colJson.page).toBe(2);
          expect(colJson.pageSize).toBe(pageSize);
          expect(colJson.items.length).toBe(
            Math.min(pageSize, taskCount - pageSize)
          );

          // 2. QA Video HTTP 200 + HTTP 206 byte range + 403 traversal guard
          const fullMedia = await fetch(
            `${server.url}/api/ops/qa-media/qa-feat-pg-00-demo.webm`,
            { headers }
          );
          expect(fullMedia.status).toBe(200);
          expect(fullMedia.headers.get("content-type")).toBe("video/webm");
          expect((await fullMedia.arrayBuffer()).byteLength).toBe(512);

          const rangeMedia = await fetch(
            `${server.url}/api/ops/qa-media/qa-feat-pg-00-demo.webm`,
            { headers: { ...headers, Range: "bytes=0-63" } }
          );
          expect(rangeMedia.status).toBe(206);
          expect(rangeMedia.headers.get("content-range")).toBe(
            "bytes 0-63/512"
          );
          expect((await rangeMedia.arrayBuffer()).byteLength).toBe(64);

          const badMedia = await fetch(
            `${server.url}/api/ops/qa-media/..%2F..%2Fetc%2Fpasswd`,
            { headers }
          );
          expect(badMedia.status).toBe(403);

          // 3. Pagination UI actions (set-page, set-page-size)
          const pageAct = await fetch(
            `${server.url}/api/ops/action?tab=queue`,
            {
              body: JSON.stringify({
                action: {
                  page: 2,
                  tableKey: "ops-tasks-table",
                  type: "set-page",
                },
              }),
              headers,
              method: "POST",
            }
          );
          expect(pageAct.status).toBe(200);
          const pageJson = (await pageAct.json()) as {
            readonly ok: boolean;
            readonly tree: unknown;
          };
          expect(pageJson.ok).toBe(true);
          const treeJson = JSON.stringify(pageJson.tree);
          expect(treeJson).toContain("Page 2 /");
          expect(treeJson).toContain('"$ui":"pagination"');
          expect(treeJson).not.toContain("10/pg");
          expect(
            resolveOpsActionMeta("set-page", "queue", "queue").showToast
          ).toBe(false);
          expect(
            resolveOpsActionMeta("set-page-size", "queue", "queue").showToast
          ).toBe(false);

          // 4. Goal steering, feedback & hill-climbing action
          const fbAct = await fetch(
            `${server.url}/api/ops/action?tab=overview`,
            {
              body: JSON.stringify({
                action: {
                  feedbackAction: "steer_intent",
                  goalId: "aligned-autonomy-100",
                  note: "Keep every UI workflow video-verified",
                  type: "goal-feedback",
                },
              }),
              headers,
              method: "POST",
            }
          );
          expect(fbAct.status).toBe(200);
          const hcAct = await fetch(
            `${server.url}/api/ops/action?tab=overview`,
            {
              body: JSON.stringify({
                action: {
                  goalId: "aligned-autonomy-100",
                  metricName: "aligned_autonomy_index_pct",
                  title: "Reach 100% aligned autonomy",
                  type: "hill-climb-goal",
                },
              }),
              headers,
              method: "POST",
            }
          );
          expect(hcAct.status).toBe(200);

          // 5. Board Typed-Hole Live Incomplete Eval preset
          const holeAct = await fetch(
            `${server.url}/api/ops/action?tab=board`,
            {
              body: JSON.stringify({
                action: {
                  preset: "typed-hole-demo",
                  type: "board-eval-preset",
                },
              }),
              headers,
              method: "POST",
            }
          );
          expect(holeAct.status).toBe(200);
          const holePayload = (await holeAct.json()) as {
            readonly message: string;
            readonly ok: boolean;
            readonly tree: unknown;
          };
          expect(holePayload.ok).toBe(true);
          expect(holePayload.message).toContain("Typed-hole incomplete eval");
          expect(JSON.stringify(holePayload.tree)).toContain(
            "typed-hole-incomplete"
          );

          // Verify formal pagination proofs and TLA+ models are live
          const formalResults = runOpsFormalVerification(process.cwd());
          for (const proofName of [
            "pagination:slot_window_bounds",
            "pagination:range_invariants",
            "pagination:fixed_slot_width_smt",
            "pagination:active_pill_wcag_aa_bounds",
            "tla:pagination_state_safety",
            "tla:buggy_unclamped_page_size_counterexample",
            "tla:pagination_target_reachability_liveness",
            "tla:pagination_controls_refines",
          ]) {
            const match = formalResults.find((r) => r.name === proofName);
            expect(match?.holds).toBe(true);
            expect(match?.valid).toBe(true);
          }

          // 6. Snapshot visibility + verifyUiTree across ALL 7 tabs
          const snap = await collectOpsSnapshot({
            includeRoadmap: false,
            repoRoot: process.cwd(),
            storePath,
          });
          expect(snap.autonomyData).toBeDefined();
          expect(
            snap.autonomyData?.liveSessions.some(
              (s) => s.agentId === "antigravity:test-session"
            )
          ).toBe(true);
          expect(snap.autonomyData?.agentEvents.length).toBeGreaterThanOrEqual(
            1
          );
          expect(snap.autonomyData?.goalFeedback.length).toBeGreaterThanOrEqual(
            1
          );
          expect(snap.autonomyData?.qaMediaByTask["feat-pg-00"]?.videoUrl).toBe(
            "/api/ops/qa-media/qa-feat-pg-00-demo.webm"
          );

          const baseState = createDefaultOpsUiState();
          const tabs = [
            "overview",
            "queue",
            "workers",
            "researchers",
            "merge",
            "board",
            "proofs",
          ] as const;
          for (const tab of tabs) {
            const tree = buildOpsDashboardUi(
              snap,
              { ...baseState, activeTab: tab },
              [],
              process.cwd()
            );
            const verified = await Effect.runPromise(verifyUiTree(tree));
            expect(verified.hardPassed).toBe(true);
          }
        } finally {
          if (server !== undefined) {
            await server.close();
          }
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it("passes 100% of Mission Control + core typed-hole formal proofs and TLA+ models", () => {
    const checks = runOpsFormalVerification(process.cwd(), false);
    expect(checks.length).toBeGreaterThanOrEqual(220);
    const failed = checks.filter((c) => !(c.holds && c.valid));
    expect(failed).toEqual([]);
  });
});
