import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { createSqliteSharedBoard } from "../../../agent/src/board-sqlite.ts";
import { parseBoardArgs } from "../../board.ts";
import {
  formatBoardStatusHuman,
  loadBoardBriefingForWorker,
} from "../board-cli.ts";
import {
  openRepoBrain,
  projectDbPermissionsForRole,
  queryWorkPreflight,
} from "../mcp-repo.ts";
import { ALLOWED_OPS_ACTIONS, isAllowedOpsAction } from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  normalizeOpsTabValue,
} from "../ops-ui.ts";
import { withSharedQueueRetry } from "../queue-cli.ts";
import { enqueueWorkTask } from "../work-queue.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const intArb = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const allTabsArb = Arbitrary.schema(
  Schema.Literals([
    "overview",
    "queue",
    "workers",
    "researchers",
    "board",
    "merge",
    "proofs",
  ])
);

describe("Shared Lion Messaging Board: Project DB, CLI, and Mission Control properties", () => {
  it.prop(
    "parses bun run board flags with strict unknown-flag rejection and allowlists all board ops actions",
    {
      channel: slugArb,
      limit: intArb(1, 150),
      slug: slugArb,
    },
    ({ channel, limit, slug }) => {
      const parsed = parseBoardArgs([
        "post",
        "--author",
        `agent-${slug}`,
        "--channel",
        channel,
        "--kind",
        "blocker",
        "--body",
        `hello ${slug}`,
        "--mention",
        "worker-1,all",
        "--limit",
        String(limit),
        "--require-proof",
        "--json",
      ]);
      expect(parsed.command).toBe("post");
      expect(parsed.author).toBe(`agent-${slug}`);
      expect(parsed.channel).toBe(channel);
      expect(parsed.mentions).toEqual(["worker-1", "all"]);
      expect(parsed.limit).toBe(limit);
      expect(parsed.requireProof).toBe(true);
      expect(parsed.json).toBe(true);
      expect(parsed.unknownFlags).toEqual([]);

      const bad = parseBoardArgs(["status", `--unknown-${slug}`]);
      expect(bad.unknownFlags).toContain(`unknown-${slug}`);

      for (const act of [
        "board-post",
        "board-eval",
        "board-eval-preset",
        "board-ack",
        "board-resolve",
      ]) {
        expect(isAllowedOpsAction(act)).toBe(true);
        expect(ALLOWED_OPS_ACTIONS.includes(act)).toBe(true);
      }
      expect(normalizeOpsTabValue("board")).toBe("board");

      const workerPerms = projectDbPermissionsForRole("worker");
      const workerWritable = Array.from(workerPerms.writableRelations ?? []);
      expect(workerWritable.includes("board/message")).toBe(true);
      expect(workerWritable.includes("board/ack")).toBe(true);
      expect(workerWritable.includes("board/proof")).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "joins shared SQLite WAL board/* messages into work/preflight board_notice and board/task_blocker, and injects live worker briefings",
    {
      slug: slugArb,
      val: intArb(5, 50),
    },
    ({ slug, val }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), `lion-ops-board-join-${slug}-`));
        try {
          const storePath = join(dir, "lion-project.sqlite");
          const taskId = `task-${slug}`;
          const targetPath = `packages/agent/src/${slug}.ts`;

          // Initialize Unified Project DB & enqueue a work/task
          await withSharedQueueRetry(process.cwd(), storePath, async (h) => {
            await enqueueWorkTask(h.session, {
              id: taskId,
              magnitude: "M",
              title: `Implement ${slug}`,
            });
          });

          // Post a blocker via @lionlang/agent's SQLite board adapter onto the EXACT same SQLite WAL
          const board = createSqliteSharedBoard({ storePath });
          const postRes = await board.post({
            author: `agent-${slug}`,
            body: `Blocked on invariant ${val}`,
            channel: "blockers",
            kind: "blocker",
            mentions: [`worker-${slug}`],
            path: targetPath,
            proofProgramJson: JSON.stringify([
              "proof/smt",
              {
                formula: [
                  "quote",
                  [
                    "and",
                    ["number/greaterThanOrEqualTo", "k", 0],
                    ["number/lessThan", "k", 0],
                  ],
                ],
                sorts: ["quote", { k: "int" }],
              },
            ]),
            requireValidProof: true,
            taskId,
          });
          expect(postRes.ok).toBe(true);
          expect(postRes.proof?.holds).toBe(true);
          expect(postRes.proof?.valid).toBe(true);

          // Query Unified Project DB: cross-domain work/preflight + board/task_blocker must derive it!
          await withSharedQueueRetry(process.cwd(), storePath, async (h) => {
            const findings = await Effect.runPromise(
              queryWorkPreflight(h.session, [targetPath], process.cwd())
            );
            expect(
              findings.some(
                (f) =>
                  f.kind === "board_notice" &&
                  f.ref === postRes.messageId &&
                  f.path === targetPath
              )
            ).toBe(true);

            const taskBlockersRes = await Effect.runPromise(
              h.session.evalReadOnly([
                "query",
                ["board/task_blocker", ["quote", taskId], "?mid", "?au", "?b"],
              ])
            );
            const rows = (taskBlockersRes.value ?? []) as readonly Record<
              string,
              unknown
            >[];
            expect(rows.some((r) => r.mid === postRes.messageId)).toBe(true);
          });

          // Worker briefing renders unread mentions & open blockers without fencing writers
          const briefing = await loadBoardBriefingForWorker(
            process.cwd(),
            storePath,
            `worker-${slug}`,
            taskId
          );
          expect(briefing).toContain("Shared Lion Messaging Board");
          expect(briefing).toContain(postRes.messageId ?? "");

          const snap = await board.snapshot({ agentId: `worker-${slug}` });
          const human = formatBoardStatusHuman(snap);
          expect(human).toContain("[proof:verified:proof/smt]");

          // Also confirm ephemeral openRepoBrain declares board/* relations cleanly
          const eph = await Effect.runPromise(
            openRepoBrain({
              fast: true,
              includeDocs: false,
              includeHistory: false,
              includeImprovement: false,
              includeMessageRules: false,
              includePolicyFacts: false,
              includeReach: false,
              includeResearch: false,
            })
          );
          expect(eph.database.relations.has("board/message")).toBe(true);
          expect(eph.database.relations.has("board/task_blocker")).toBe(true);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "Mission Control serves live board-post (with SMT proof), board-eval-preset, board-ack, board-resolve and passes verifyUiTree across all 7 tabs",
    {
      slug: slugArb,
      tab: allTabsArb,
    },
    ({ slug, tab }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), `lion-ops-board-srv-${slug}-`));
        let handle: Awaited<ReturnType<typeof startOpsServer>> | undefined;
        try {
          const storePath = join(dir, "lion-project.sqlite");
          handle = await startOpsServer({
            autoLandBranches: false,
            pollIntervalMs: 0,
            port: 0,
            repoRoot: process.cwd(),
            storePath,
            tokenPath: join(dir, "token"),
          });
          const headers = {
            Authorization: `Bearer ${handle.authToken}`,
            "Content-Type": "application/json",
            "X-Lion-Ops": "1",
          };

          const postHttp = await fetch(
            `${handle.url}/api/ops/action?tab=board`,
            {
              body: JSON.stringify({
                action: {
                  author: "operator",
                  body: `Blocker from Mission Control ${slug}`,
                  channel: "blockers",
                  claimTopic: slug,
                  kind: "blocker",
                  mentions: "worker-1",
                  proofProgramJson: JSON.stringify([
                    "proof/smt",
                    {
                      formula: [
                        "quote",
                        [
                          "and",
                          ["number/greaterThanOrEqualTo", "m", 0],
                          ["number/lessThan", "m", 0],
                        ],
                      ],
                      sorts: ["quote", { m: "int" }],
                    },
                  ]),
                  requireValidProof: true,
                  type: "board-post",
                },
              }),
              headers,
              method: "POST",
            }
          );
          expect(postHttp.status).toBe(200);
          const postPayload = (await postHttp.json()) as {
            readonly activeTab: string;
            readonly ok: boolean;
          };
          expect(postPayload.ok).toBe(true);
          expect(postPayload.activeTab).toBe("board");

          const evalHttp = await fetch(
            `${handle.url}/api/ops/action?tab=board`,
            {
              body: JSON.stringify({
                action: {
                  preset: "smt-unread-check",
                  type: "board-eval-preset",
                },
              }),
              headers,
              method: "POST",
            }
          );
          expect(evalHttp.status).toBe(200);
          const evalPayload = (await evalHttp.json()) as {
            readonly ok: boolean;
            readonly tree: unknown;
          };
          expect(evalPayload.ok).toBe(true);

          const snap = await collectOpsSnapshot({
            repoRoot: process.cwd(),
            storePath,
          });
          expect(snap.board?.stats.totalMessages).toBe(1);
          expect(snap.board?.stats.verifiedProofs).toBe(1);
          const msgId = snap.board?.messages[0]?.id ?? "";
          expect(msgId.length).toBeGreaterThan(0);

          const ackHttp = await fetch(
            `${handle.url}/api/ops/action?tab=board`,
            {
              body: JSON.stringify({
                action: { msgId, type: "board-ack" },
              }),
              headers,
              method: "POST",
            }
          );
          expect(ackHttp.status).toBe(200);

          const resolveHttp = await fetch(
            `${handle.url}/api/ops/action?tab=board`,
            {
              body: JSON.stringify({
                action: { msgId, type: "board-resolve" },
              }),
              headers,
              method: "POST",
            }
          );
          expect(resolveHttp.status).toBe(200);

          const snapAfter = await collectOpsSnapshot({
            repoRoot: process.cwd(),
            storePath,
          });
          expect(snapAfter.board?.openItems.length).toBe(0);

          const uiState = {
            ...createDefaultOpsUiState(),
            activeTab: tab,
            boardEvalResult: {
              engine: "proof/smt",
              holds: true,
              ok: true,
              outputJson: '{"satisfiable":false}',
              queryJson: '["proof/smt", ...]',
              revision: snapAfter.board?.revision ?? 1,
              summary: "SMT UNSAT proved",
              valid: true,
            },
          };
          const tree = buildOpsDashboardUi(snapAfter, uiState, []);
          const verified = await Effect.runPromise(verifyUiTree(tree));
          expect(verified.hardPassed).toBe(true);
        } finally {
          if (handle !== undefined) {
            await handle.close();
          }
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
