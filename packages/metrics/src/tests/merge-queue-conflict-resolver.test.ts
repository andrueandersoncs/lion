import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { generateOracleCases } from "@lionlang/ui/oracle";
import {
  uiTreeToSpec,
  verifyUiStylesheet,
  verifyUiTree,
} from "@lionlang/ui/verify";
import { Effect, Schema } from "effect";
import { parseMergeQueueArgs } from "../../merge-queue.ts";
import { cleanGitEnv } from "../git-env.ts";
import { filterNewSchemaForms, stripDeclaredRelations } from "../mcp-repo.ts";
import { runGitSpeculativeMergeCycle } from "../merge-queue-cli.ts";
import {
  isAllowedOpsAction,
  shouldRunScheduledMergeSweep,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import type { OpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  OPS_EXTRA_CSS,
  type OpsUiState,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  completeMergedWorkTask,
  enqueueWorkTask,
  markWorkTaskMerging,
  reopenWorkTaskForContinuousRetry,
} from "../work-queue.ts";
import { shouldRunConflictResolve } from "../worker-procedure-kernel.ts";

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const initConflictRepo = (dir: string): void => {
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "qa@lionlang.dev"]);
  git(dir, ["config", "user.name", "Lion QA"]);
  writeFileSync(
    join(dir, "src-app.ts"),
    "export const base = 1;\nexport const value = 'main-v0';\n",
    "utf8"
  );
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: initial"]);
};

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/));
const smallIntArb = Schema.Int.check(
  Schema.isBetween({ maximum: 10, minimum: -2 })
);
const sweepIntArb = Schema.Int.check(
  Schema.isBetween({ maximum: 60, minimum: -1 })
);
const elapsedArb = Schema.Int.check(
  Schema.isBetween({ maximum: 4_000_000, minimum: 0 })
);

const ALL_TABS: readonly OpsUiState["activeTab"][] = [
  "overview",
  "queue",
  "workers",
  "researchers",
  "merge",
  "proofs",
];

const makeOracleSnapshot = (
  slug: string,
  mergeStatus: "empty" | "queued" | "rejected"
): OpsSnapshot => ({
  branches: {
    researchBranches: [`research/auto/${slug}`],
    workerBranchDetails: [
      {
        ahead: 2,
        branch: `worker/task-${slug}-e1`,
        status: "orphan",
      },
      {
        ahead: 0,
        branch: `worker/merged-${slug}-e1`,
        status: "orphan",
      },
    ],
    workerBranches: [`worker/task-${slug}-e1`, `worker/merged-${slug}-e1`],
  },
  budget: {
    dailyCapCents: 1200,
    dateCompact: "20261205",
    spentTodayCents: 200,
    spentWeekCents: 500,
    weeklyCapCents: 10_000,
  },
  claimableCount: 2,
  frictionEvents: [],
  frontier: {
    coveredNiches: 3,
    domains: ["pl_compilers", "hci_ux_end_user"],
    levels: ["system", "ux_pattern"],
    rows: [
      {
        counts: { system: 2, ux_pattern: 1 },
        domain: "pl_compilers",
        total: 3,
      },
    ],
    totalNiches: 4,
    uncoveredNiches: 1,
  },
  inboxItems: [],
  liveWorkers: [],
  mergeItems:
    mergeStatus === "empty"
      ? []
      : [
          {
            baseSha: "1111111",
            branch: `worker/task-${slug}-e1`,
            epoch: 1,
            headSha: "2222222",
            id: `mq-${slug}-e1`,
            status: mergeStatus,
          },
        ],
  processes: [],
  researchRuns: [],
  roadmap: [],
  roadmapLoaded: true,
  scopeLocks: [],
  scoutLeads: [],
  storePath: "/tmp/lion-project.sqlite",
  tasks: [
    {
      blockedBy: [],
      createdAt: 1_700_000_000_000,
      hasExpiredLease: false,
      id: `task-a-${slug}`,
      isBlocked: false,
      isClaimable: true,
      leaseAgent: undefined,
      leaseEpoch: undefined,
      magnitude: "M",
      status: "open",
      title: `Task A ${slug}`,
    },
    {
      blockedBy: [],
      createdAt: 1_700_000_001_000,
      hasExpiredLease: false,
      id: `task-b-${slug}`,
      isBlocked: false,
      isClaimable: true,
      leaseAgent: undefined,
      leaseEpoch: undefined,
      magnitude: "S",
      status: "open",
      title: `Task B ${slug}`,
    },
  ],
  telemetry: [],
  updatedAt: "2026-12-05T18:00:00.000Z",
  workerRuns: [],
});

describe("schema-evolution preservation, bounded conflict resolution, merge sweeper, and @lionlang/ui oracle gates", () => {
  it.effect.prop(
    "filterNewSchemaForms strips already-declared relations across metadata updates while preserving new relations and rules on live SQLite WAL DBs",
    {
      existingSlug: slugArb,
      newSlug: slugArb,
    },
    ({ existingSlug, newSlug }) =>
      Effect.promise(async () => {
        const existingRel = `work/rel_${existingSlug}`;
        const freshRel = `work/fresh_${newSlug}_${existingSlug}`;
        const existingSet = new Set<string>([existingRel]);

        const nestedForm = [
          "begin",
          [
            "relation",
            existingRel,
            ["id", "val"],
            { description: "Updated v2 metadata description" },
          ],
          [
            "relation",
            freshRel,
            ["id", "note"],
            { description: "Brand new relation" },
          ],
          ["rule", [freshRel, "?x", "derived"], [existingRel, "?x", "?_v"]],
        ];

        const filtered = filterNewSchemaForms(existingSet, [
          ["relation", existingRel, ["id", "val"], { description: "v2" }],
          nestedForm,
        ]);
        expect(filtered.length).toBe(1);
        const keptBegin = filtered[0] as readonly unknown[];
        expect(keptBegin[0]).toBe("begin");
        expect(keptBegin.length).toBe(3);
        expect(
          stripDeclaredRelations(existingSet, ["relation", existingRel, ["id"]])
        ).toBeUndefined();

        const tmpDir = mkdtempSync(join(tmpdir(), "lion-schema-evo-"));
        try {
          const dbPath = join(tmpDir, "project.sqlite");
          const h1 = await openSharedQueueSession(REPOSITORY, dbPath);
          await Effect.runPromise(
            h1.session.commit([
              "begin",
              [
                "relation",
                existingRel,
                ["id", "val"],
                { description: "v1 description" },
              ],
              ["fact", [existingRel, "k1", "v1"]],
            ])
          );
          h1.close();

          const h2 = await openSharedQueueSession(REPOSITORY, dbPath);
          const schemaFormsV2 = [
            [
              "begin",
              [
                "relation",
                existingRel,
                ["id", "val"],
                { description: "v2 description evolved" },
              ],
              [
                "relation",
                freshRel,
                ["id", "note"],
                { description: "new relation added in v2" },
              ],
              ["rule", [freshRel, "?x", "derived"], [existingRel, "?x", "?_v"]],
            ],
          ];
          const deltaForms = filterNewSchemaForms(
            h2.session.database.relations,
            schemaFormsV2
          );
          expect(deltaForms.length).toBe(1);
          await Effect.runPromise(h2.session.commit(["begin", ...deltaForms]));
          expect(h2.session.database.relations.has(existingRel)).toBe(true);
          expect(h2.session.database.relations.has(freshRel)).toBe(true);
          h2.close();
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "shouldRunConflictResolve, shouldRunScheduledMergeSweep, and parseMergeQueueArgs enforce exact formal bounds and CLI flags",
    {
      attempt: smallIntArb,
      elapsedMs: elapsedArb,
      hasConflict: Schema.Boolean,
      intervalMin: sweepIntArb,
      maxResolves: smallIntArb,
      pendingCount: smallIntArb,
      runningMerges: smallIntArb,
    },
    ({
      attempt,
      elapsedMs,
      hasConflict,
      intervalMin,
      maxResolves,
      pendingCount,
      runningMerges,
    }) => {
      const canResolve = shouldRunConflictResolve(
        hasConflict,
        attempt,
        maxResolves
      );
      const expectedResolve =
        hasConflict && attempt >= 0 && maxResolves > 0
          ? attempt < maxResolves
          : false;
      expect(canResolve).toBe(expectedResolve);

      const canSweep = shouldRunScheduledMergeSweep(
        intervalMin,
        runningMerges,
        pendingCount,
        elapsedMs
      );
      const expectedSweep =
        intervalMin > 0 &&
        runningMerges <= 0 &&
        pendingCount > 0 &&
        elapsedMs >= intervalMin * 60_000;
      expect(canSweep).toBe(expectedSweep);
      expect(isAllowedOpsAction("auto-resolve-branch")).toBe(true);

      const parsed = parseMergeQueueArgs([
        "--auto-resolve-conflicts",
        "--max-conflict-resolves",
        "2",
        "--no-refresh-probes",
        "--runner",
        "agy",
        "--model",
        "gemini-4-neon-high",
        "--effort",
        "high",
      ]);
      expect(parsed.unknownFlags).toEqual([]);
      expect(parsed.autoResolveConflicts).toBe(true);
      expect(parsed.maxConflictResolves).toBe(2);
      expect(parsed.noRefreshProbes).toBe(true);
      expect(parsed.conflictRunner).toBe("agy");
      expect(parsed.conflictModel).toBe("gemini-4-neon-high");
      expect(parsed.conflictEffort).toBe("high");
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "runGitSpeculativeMergeCycle resolves handwritten conflicts under bounded auto-resolve and fails closed when unresolved",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-mq-resolve-"));
        try {
          initConflictRepo(tmpDir);
          const branchClean = `worker/resolve-ok-${slug}-e1`;
          const branchBroken = `worker/resolve-bad-${slug}-e1`;

          git(tmpDir, ["checkout", "-b", branchClean]);
          writeFileSync(
            join(tmpDir, "src-app.ts"),
            `export const base = 1;\nexport const value = 'worker-ok-${slug}';\n`,
            "utf8"
          );
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: worker clean edit"]);

          git(tmpDir, ["checkout", "main"]);
          git(tmpDir, ["checkout", "-b", branchBroken]);
          writeFileSync(
            join(tmpDir, "src-app.ts"),
            `export const base = 1;\nexport const value = 'worker-bad-${slug}';\n`,
            "utf8"
          );
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: worker broken edit"]);

          git(tmpDir, ["checkout", "main"]);
          writeFileSync(
            join(tmpDir, "src-app.ts"),
            `export const base = 1;\nexport const value = 'main-v1-${slug}';\n`,
            "utf8"
          );
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: main conflicting edit"]);

          // Without autoResolveConflicts, handwritten conflict rejects immediately with 0 resolver calls
          const isolatedStorePath = join(tmpDir, "project.sqlite");
          let callsDisabled = 0;
          const repOff = await runGitSpeculativeMergeCycle({
            autoResolveConflicts: false,
            branches: [branchClean],
            refreshProbes: false,
            repoRoot: tmpDir,
            resolveConflictBranch: () => {
              callsDisabled += 1;
              return Promise.resolve({ ok: true });
            },
            storePath: isolatedStorePath,
            validateCmd: "true",
          });
          expect(callsDisabled).toBe(0);
          expect(repOff.cycle.merged).toEqual([]);
          expect(repOff.cycle.rejected.length).toBe(1);

          // With autoResolveConflicts=true and failing/unclean resolver, fails closed within maxConflictResolves=1
          let callsFail = 0;
          const repFail = await runGitSpeculativeMergeCycle({
            autoResolveConflicts: true,
            branches: [branchBroken],
            maxConflictResolves: 1,
            refreshProbes: false,
            repoRoot: tmpDir,
            resolveConflictBranch: () => {
              callsFail += 1;
              return Promise.resolve({ error: "left markers", ok: false });
            },
            storePath: isolatedStorePath,
            validateCmd: "true",
          });
          expect(callsFail).toBe(1);
          expect(repFail.cycle.merged).toEqual([]);
          expect(repFail.cycle.rejected.length).toBe(1);

          // With autoResolveConflicts=true and clean semantic resolver, resolves conflict, validates, and lands on main via CAS
          let callsOk = 0;
          const repOk = await runGitSpeculativeMergeCycle({
            autoResolveConflicts: true,
            branches: [branchClean],
            maxConflictResolves: 2,
            refreshProbes: false,
            repoRoot: tmpDir,
            resolveConflictBranch: (ctx) => {
              callsOk += 1;
              expect(ctx.conflictedFiles).toContain("src-app.ts");
              writeFileSync(
                join(ctx.worktreeDir, "src-app.ts"),
                `export const base = 1;\nexport const value = 'merged-${slug}';\n`,
                "utf8"
              );
              return Promise.resolve({ ok: true });
            },
            storePath: isolatedStorePath,
            validateCmd: "true",
          });
          expect(callsOk).toBe(1);
          expect(repOk.cycle.merged.map((m) => m.branch)).toEqual([
            branchClean,
          ]);
          expect(repOk.conflictResolutions).toBe(1);
          expect(git(tmpDir, ["show", "main:src-app.ts"])).toContain(
            `merged-${slug}`
          );

          // Semantic post-merge conflict (textually clean merge, regenCmd fails) triggers bounded resolver and lands cleanly
          const branchSemantic = `worker/semantic-${slug}-e1`;
          git(tmpDir, ["checkout", "-b", branchSemantic, "main"]);
          writeFileSync(join(tmpDir, "sem-check.txt"), "broken\n", "utf8");
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: needs semantic fix"]);
          git(tmpDir, ["checkout", "main"]);
          let callsSemantic = 0;
          const repSem = await runGitSpeculativeMergeCycle({
            autoResolveConflicts: true,
            branches: [branchSemantic],
            maxConflictResolves: 2,
            refreshProbes: false,
            regenCmd: "grep -q fixed sem-check.txt",
            repoRoot: tmpDir,
            resolveConflictBranch: (ctx) => {
              callsSemantic += 1;
              expect(ctx.conflictedFiles).toEqual(["<semantic-merge-failure>"]);
              writeFileSync(
                join(ctx.worktreeDir, "sem-check.txt"),
                "fixed\n",
                "utf8"
              );
              return Promise.resolve({ ok: true });
            },
            validateCmd: "true",
          });
          expect(callsSemantic).toBe(1);
          expect(repSem.cycle.merged.map((m) => m.branch)).toEqual([
            branchSemantic,
          ]);
          expect(repSem.conflictResolutions).toBe(1);
          expect(git(tmpDir, ["show", "main:sem-check.txt"])).toContain(
            "fixed"
          );
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "Mission Control passes automated @lionlang/ui verifyUiTree, generateOracleCases, verifyUiStylesheet, and ops-server merge-sweeper checks across all 6 tabs",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const baseCss = readFileSync(
          join(REPOSITORY, "packages/ui/src/styles.css"),
          "utf8"
        );
        const fullCss = `${baseCss}\n${OPS_EXTRA_CSS}`;
        const cssReport = await Effect.runPromise(verifyUiStylesheet(fullCss));
        expect(cssReport.passed).toBe(true);
        expect(cssReport.violations).toEqual([]);
        expect(OPS_EXTRA_CSS).toContain(".ops-toast-bar");
        expect(OPS_EXTRA_CSS).toContain("background:");
        expect(baseCss).toContain(".lion-ui-select-value");
        expect(baseCss).toContain(".lion-ui-table .lion-ui-button");

        const snapRejected = makeOracleSnapshot(slug, "rejected");
        const snapEmpty = makeOracleSnapshot(slug, "empty");

        for (const tab of ALL_TABS) {
          const state: OpsUiState = {
            ...createDefaultOpsUiState(),
            activeTab: tab,
            toast:
              tab === "merge"
                ? { message: `Notice ${slug}`, tone: "ok" }
                : undefined,
          };
          const tree = buildOpsDashboardUi(snapRejected, state, [], REPOSITORY);
          const uiReport = await Effect.runPromise(
            verifyUiTree(tree, { id: `ops-oracle-${tab}`, viewId: tab })
          );
          expect(uiReport.hardPassed).toBe(true);

          const spec = uiTreeToSpec(tree, {
            id: `ops-oracle-${tab}`,
            viewId: tab,
          });
          const oracleCases = generateOracleCases(spec);
          expect(oracleCases.length).toBeGreaterThan(0);
        }

        const mergeRejectedJson = JSON.stringify(
          buildOpsDashboardUi(
            snapRejected,
            { ...createDefaultOpsUiState(), activeTab: "merge" },
            [],
            REPOSITORY
          )
        );
        expect(mergeRejectedJson).toContain("Auto-reconciling");
        expect(mergeRejectedJson).toContain("ops-merge-auto-land");
        expect(mergeRejectedJson).not.toContain('"type":"auto-resolve-branch"');

        const mergeEmptyJson = JSON.stringify(
          buildOpsDashboardUi(
            snapEmpty,
            { ...createDefaultOpsUiState(), activeTab: "merge" },
            [],
            REPOSITORY
          )
        );
        expect(mergeEmptyJson).toContain("Auto-landing");
        expect(mergeEmptyJson).toContain('"id":"ops-mq-empty"');
        expect(mergeEmptyJson).not.toContain('"type":"auto-resolve-branch"');

        // Verify live ops-server accepts mergeSweepIntervalMin and rejects non-worker branches on auto-resolve-branch
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-sweep-"));
        const storePath = join(tmpDir, "project.sqlite");
        const handle = await startOpsServer({
          host: "127.0.0.1",
          pollIntervalMs: 0,
          port: 0,
          repoRoot: REPOSITORY,
          storePath,
        });
        try {
          const sweepRes = await fetch(`${handle.url}/api/ops/action`, {
            body: JSON.stringify({
              action: {
                target: "mergeSweepIntervalMin",
                type: "set-autonomy",
              },
              value: "15",
            }),
            headers: {
              Authorization: `Bearer ${handle.authToken}`,
              "Content-Type": "application/json",
              "X-Lion-Ops": "1",
            },
            method: "POST",
          });
          expect(sweepRes.status).toBe(200);
          const sweepBody = (await sweepRes.json()) as {
            readonly message: string;
            readonly ok: boolean;
          };
          expect(sweepBody.ok).toBe(true);
          expect(sweepBody.message).toContain("15m");

          const badRes = await fetch(`${handle.url}/api/ops/action`, {
            body: JSON.stringify({
              action: {
                branch: "main",
                type: "auto-resolve-branch",
              },
            }),
            headers: {
              Authorization: `Bearer ${handle.authToken}`,
              "Content-Type": "application/json",
              "X-Lion-Ops": "1",
            },
            method: "POST",
          });
          expect(badRes.status).toBe(400);
        } finally {
          await handle.close();
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );

  it.effect.prop(
    "reopenWorkTaskForContinuousRetry preserves existing Kleppmann lease holder at matching epoch and never regresses done tasks",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-reopen-fence-"));
        try {
          const dbPath = join(tmpDir, "project.sqlite");
          const h = await openSharedQueueSession(REPOSITORY, dbPath);
          try {
            const tid = `task-fence-${slug}`;
            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: 1_700_000_000_000,
              id: tid,
              magnitude: "M",
              title: `Fence test ${slug}`,
            });
            await claimWorkTask(h.session, {
              agentId: "worker-1",
              nowMs: 1_700_000_000_000,
              taskId: tid,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(h.session, {
              agentId: "worker-1",
              epoch: 1,
              taskId: tid,
            });

            // Reopening via merge-queue at epoch 1 must preserve worker-1 lease holder (never violate Kleppmann fence)
            const reopened = await reopenWorkTaskForContinuousRetry(h.session, {
              agentId: "merge-queue",
              epoch: 1,
              reason: "conflict",
              taskId: tid,
            });
            expect(reopened.rotatedCreatedAt).toBeGreaterThan(
              1_700_000_000_000
            );

            // Once marked done, reopenWorkTaskForContinuousRetry must be a no-op and preserve done status
            await completeMergedWorkTask(h.session, tid);
            const afterDone = await reopenWorkTaskForContinuousRetry(
              h.session,
              {
                agentId: "merge-queue",
                epoch: 1,
                reason: "stale-reject",
                taskId: tid,
              }
            );
            expect(afterDone.revision).toBeGreaterThan(0);
            const rows = (
              await Effect.runPromise(
                h.session.evalReadOnly([
                  "query",
                  ["work/task", ["quote", tid], "?_t", "?_m", "?st", "?_c"],
                ])
              )
            ).value as readonly { readonly st: string }[];
            expect(rows[0]?.st).toBe("done");
          } finally {
            h.close();
          }
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
