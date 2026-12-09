import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  findMatchingMergeBaseSha,
  inspectLandedQaCommit,
  readQaCommitFullDiff,
  reconcileFalsePositivePendingQa,
} from "../ops-alignment.ts";
import {
  classifyQaSurfaceFromPath,
  isAllowedOpsAction,
  isSafeOpsDocRelPath,
  isValidGitCommitSha,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import type { OpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import { queryRows } from "../work-queue.ts";

const SLUG_RE = /^[a-z][a-z0-9-]{2,14}$/;
const HEX7_RE = /^[0-9a-f]{7,16}$/;

const gitIn = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

const makeTempGitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "lion-qa-inspector-"));
  gitIn(dir, ["init"]);
  gitIn(dir, ["config", "user.email", "qa-test@lionlang.dev"]);
  gitIn(dir, ["config", "user.name", "Lion QA Test"]);
  writeFileSync(join(dir, "README.md"), "# test\n", "utf8");
  gitIn(dir, ["add", "README.md"]);
  gitIn(dir, ["commit", "-m", "chore: initial commit"]);
  return dir;
};

const makeBaseSnapshot = (): OpsSnapshot => ({
  alignment: {
    alignedCount: 2,
    autoDoneCount: 5,
    autonomyRatePct: 71,
    confidence: "low",
    firstPassQaPct: 100,
    intentAlignmentPct: 100,
    interventionsPerLandedTask: 0.28,
    manualQaDoneCount: 1,
    mentalModelClarityPct: 100,
    misalignedCount: 0,
    mismatchBreakdown: {
      defectRegression: 0,
      mentalModelGap: 0,
      overengineeredScope: 0,
      wrongIntent: 0,
    },
    pendingQaCount: 1,
    pendingQaItems: [
      {
        blogPath: "blog/typed-hole-live-incomplete-eval.html",
        changedFiles: [
          "packages/repl/src/editor/editor.ts",
          "packages/repl/src/editor/moldable-inspector.ts",
        ],
        commitSha: "995ac9aa1234",
        commitSubject:
          "feat(repl): live typed-hole preview & moldable inspector",
        diffPreview:
          "diff --git a/packages/repl/src/editor/editor.ts b/packages/repl/src/editor/editor.ts\n+export const showTypedHole = true;",
        diffStat: "12 files changed, 412 insertions(+), 18 deletions(-)",
        epoch: 2,
        fileStat:
          " packages/repl/src/editor/editor.ts | 48 ++++\n packages/repl/src/editor/moldable-inspector.ts | 19 ++",
        landedMs: Date.now(),
        surface: "ui",
        taskId: "res-typed-hole-live-incomplete-eval",
        title: "Implement live typed-hole preview in REPL editor",
        touchedSummary: "packages/repl/src/editor/editor.ts",
        verifyTarget:
          "Run: bun run --cwd packages/repl dev (or open docs/playground.html)",
      },
    ],
    preventableInterventionPct: 0,
    principles: [],
    proposedPrinciples: [],
    proposedPrinciplesCount: 0,
    ratedDecisions: 2,
    recentReviews: [],
    recentSignals: [],
    totalLandedCount: 7,
  },
  boardPosts: [],
  branches: {
    researchBranches: [],
    workerBranches: [],
  },
  budget: {
    dailyCapCents: 2000,
    dateCompact: "20261206",
    spentTodayCents: 0,
    spentWeekCents: 0,
    weeklyCapCents: 10_000,
  },
  childApprovalDecisions: [],
  claimableCount: 0,
  frictionEvents: [],
  frontier: {
    coveredNiches: 10,
    domains: [],
    levels: [],
    rows: [],
    totalNiches: 10,
    uncoveredNiches: 0,
  },
  inboxItems: [],
  liveWorkers: [],
  mergeItems: [],
  milestones: [],
  pendingChildApprovals: [],
  processes: [],
  researchRuns: [],
  roadmap: [],
  roadmapLoaded: true,
  scopeLocks: [],
  scoutLeads: [],
  stalledTasks: [],
  storePath: "/tmp/test.sqlite",
  tasks: [
    {
      blockedBy: [],
      createdAt: Date.now(),
      hasExpiredLease: false,
      id: "res-typed-hole-live-incomplete-eval",
      isBlocked: false,
      isClaimable: false,
      leaseAgent: undefined,
      leaseEpoch: undefined,
      magnitude: "M",
      qaSurface: "ui",
      requiresManualQa: true,
      status: "awaiting_qa",
      title: "Implement live typed-hole preview in REPL editor",
    },
  ],
  telemetry: [],
  updatedAt: new Date().toISOString(),
  verificationGates: [],
  workBriefs: [],
  workerRuns: [],
});

describe("Live QA Change Inspector, fail-closed diff/doc endpoints, and ops surface precision", () => {
  it.prop(
    "classifyQaSurfaceFromPath keeps backend ops plumbing and formal/TLA+ proofs internal while gating visual UI files",
    {
      backendOpsFile: Arbitrary.schema(
        Schema.Literals([
          "packages/metrics/src/ops-proof-cache.ts",
          "packages/metrics/src/ops-proof-merge.ts",
          "packages/metrics/src/ops-conductor.ts",
          "packages/metrics/src/ops-server.ts",
          "packages/metrics/src/ops-server-helpers.ts",
          "packages/metrics/src/ops-snapshot.ts",
          "packages/metrics/src/ops-kernel.ts",
          "packages/metrics/src/ops-alignment.ts",
          "specs/metrics/ops-kernel.lion.json",
          "specs/metrics/ops-server.lion.json",
          "specs/metrics/ops-alignment.lion.json",
          "packages/metrics/ops/formal-spec.lion.json",
          "packages/metrics/ops/tla-model.lion.json",
        ])
      ),
      slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
      visualUiFile: Arbitrary.schema(
        Schema.Literals([
          "packages/metrics/ops/app.lion.json",
          "specs/metrics/ops-ui.lion.json",
          "packages/metrics/src/ops-ui.ts",
          "packages/repl/src/editor/editor.ts",
          "packages/ui/src/render-rich.ts",
        ])
      ),
    },
    ({ backendOpsFile, slug, visualUiFile }) => {
      expect(classifyQaSurfaceFromPath(backendOpsFile)).toBe("internal");
      expect(
        classifyQaSurfaceFromPath(
          `packages/metrics/ops/proofs/${slug}.formal.lion.json`
        )
      ).toBe("internal");
      expect(
        classifyQaSurfaceFromPath(
          `packages/metrics/ops/proofs/${slug}.tla.lion.json`
        )
      ).toBe("internal");
      expect(
        classifyQaSurfaceFromPath(`packages/repl/${slug}/formal-spec.lion.json`)
      ).toBe("internal");
      expect(
        classifyQaSurfaceFromPath(`packages/repl/${slug}/tla-model.lion.json`)
      ).toBe("internal");

      expect(classifyQaSurfaceFromPath(visualUiFile)).toBe("ui");
      expect(isAllowedOpsAction("select-qa-item")).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "isValidGitCommitSha and isSafeOpsDocRelPath accept valid hex SHAs/doc assets and reject traversal, flags, or non-hex inputs",
    {
      hexSha: Arbitrary.schema(Schema.String.check(Schema.isPattern(HEX7_RE))),
      slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
    },
    ({ hexSha, slug }) => {
      expect(isValidGitCommitSha(hexSha)).toBe(true);
      expect(isValidGitCommitSha(`--${hexSha}`)).toBe(false);
      expect(isValidGitCommitSha(`${hexSha} && echo pwn`)).toBe(false);
      expect(isValidGitCommitSha("abc12")).toBe(false);
      expect(isValidGitCommitSha("")).toBe(false);

      expect(isSafeOpsDocRelPath(`blog/${slug}.html`)).toBe(true);
      expect(isSafeOpsDocRelPath("playground.html")).toBe(true);
      expect(isSafeOpsDocRelPath("styles.css")).toBe(true);
      expect(isSafeOpsDocRelPath(`../${slug}.html`)).toBe(false);
      expect(isSafeOpsDocRelPath(`blog/../../${slug}.html`)).toBe(false);
      expect(isSafeOpsDocRelPath(`/${slug}.html`)).toBe(false);
      expect(isSafeOpsDocRelPath(`https://evil.test/${slug}.html`)).toBe(false);
      expect(isSafeOpsDocRelPath(`${slug}.json`)).toBe(false);
      expect(isSafeOpsDocRelPath(`blog\\${slug}.html`)).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "inspectLandedQaCommit ranks UI/CLI files ahead of root boilerplate, extracts diffPreview/fileStat/blogPath, and reconcileFalsePositivePendingQa graduates backend-only tasks",
    {
      slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const repoDir = makeTempGitRepo();
        const storeDir = mkdtempSync(join(tmpdir(), "lion-qa-rec-store-"));
        const storePath = join(storeDir, "project.sqlite");
        try {
          for (const rootFile of [
            ".gitattributes",
            "AGENTS.md",
            "CHANGELOG.md",
            "CLAUDE.md",
            "DECISIONS.md",
            "biome.jsonc",
          ]) {
            writeFileSync(join(repoDir, rootFile), `# ${slug}\n`, "utf8");
          }
          mkdirSync(join(repoDir, "packages/repl/src/editor"), {
            recursive: true,
          });
          mkdirSync(join(repoDir, "docs/blog"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/repl/src/editor", `${slug}.ts`),
            `export const feature_${slug.replaceAll("-", "_")} = "${slug}";\n`,
            "utf8"
          );
          writeFileSync(
            join(repoDir, "docs/blog", `${slug}.html`),
            `<!doctype html><html><body><h1>${slug}</h1></body></html>\n`,
            "utf8"
          );
          mkdirSync(join(repoDir, "docs/artifacts"), { recursive: true });
          writeFileSync(
            join(repoDir, "docs/artifacts/huge-generated.html"),
            `<!-- ${slug} -->\n${"x".repeat(1_300_000)}\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `feat(repl): add ${slug} inspector`]);
          const uiSha = gitIn(repoDir, ["rev-parse", "HEAD"]);

          mkdirSync(join(repoDir, "packages/metrics/src"), { recursive: true });
          mkdirSync(join(repoDir, "packages/metrics/ops"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/metrics/src/ops-proof-cache.ts"),
            `export const cacheTag = "${slug}";\n`,
            "utf8"
          );
          writeFileSync(
            join(repoDir, "packages/metrics/ops/formal-spec.lion.json"),
            `["begin", "${slug}"]\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `chore(ops): cache ${slug}`]);
          const backendSha = gitIn(repoDir, ["rev-parse", "HEAD"]);

          const info = inspectLandedQaCommit(repoDir, uiSha, "ui", "", 3040);
          expect(info.changedFiles[0]).toBe(
            `packages/repl/src/editor/${slug}.ts`
          );
          expect(info.blogPath).toBe(`blog/${slug}.html`);
          expect(info.commitSubject).toBe(`feat(repl): add ${slug} inspector`);
          expect(info.verifyTarget).toContain("packages/repl");
          expect(info.fileStat).toContain(
            `packages/repl/src/editor/${slug}.ts`
          );
          expect(info.diffPreview).toContain(slug);

          const fullDiff = readQaCommitFullDiff(repoDir, uiSha);
          expect(fullDiff.status).toBe(200);
          expect(fullDiff.diff).toContain(
            `packages/repl/src/editor/${slug}.ts`
          );
          expect(readQaCommitFullDiff(repoDir, "--flag").status).toBe(400);

          const handle = await openSharedQueueSession(repoDir, storePath);
          try {
            await Effect.runPromise(
              handle.session.commit([
                "begin",
                [
                  "fact",
                  [
                    "work/task",
                    ["quote", `ui-${slug}`],
                    ["quote", `UI feature ${slug}`],
                    ["quote", "M"],
                    ["quote", "awaiting_qa"],
                    1000,
                  ],
                ],
                [
                  "fact",
                  [
                    "work/qa_gate",
                    ["quote", `ui-${slug}`],
                    1,
                    ["quote", uiSha],
                    ["quote", "ui"],
                    ["quote", `packages/repl/src/editor/${slug}.ts`],
                    ["quote", "manual_qa"],
                    1001,
                  ],
                ],
                [
                  "fact",
                  [
                    "work/task",
                    ["quote", `ops-fp-${slug}`],
                    ["quote", `Backend proof cache ${slug}`],
                    ["quote", "M"],
                    ["quote", "awaiting_qa"],
                    1002,
                  ],
                ],
                [
                  "fact",
                  [
                    "work/qa_gate",
                    ["quote", `ops-fp-${slug}`],
                    1,
                    ["quote", backendSha],
                    ["quote", "ui"],
                    ["quote", "packages/metrics/src/ops-proof-cache.ts"],
                    ["quote", "manual_qa"],
                    1003,
                  ],
                ],
              ])
            );

            const rec = await reconcileFalsePositivePendingQa(
              handle.session,
              repoDir
            );
            expect(rec.checked).toBe(2);
            expect(rec.graduated).toEqual([`ops-fp-${slug}`]);

            const rows = await queryRows(handle.session, [
              "query",
              ["work/task", "?id", "?_t", "?_m", "?st", "?_c"],
            ]);
            const byId = new Map(rows.map((r) => [String(r.id), String(r.st)]));
            expect(byId.get(`ops-fp-${slug}`)).toBe("done");
            expect(byId.get(`ui-${slug}`)).toBe("awaiting_qa");
          } finally {
            await handle.close();
          }
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
          rmSync(storeDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "Pure-Lion Mission Control #queue renders the Live QA Change Inspector with diff/walkthrough links and passes verifyUiTree with 0 violations, and HTTP routes serve /api/ops/qa-diff and /api/ops/doc/* fail-closed",
    {
      slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
    },
    ({ slug }) =>
      Effect.gen(function* () {
        const snap = makeBaseSnapshot();
        const uiState = {
          ...createDefaultOpsUiState(),
          activeTab: "queue" as const,
        };
        const tree = buildOpsDashboardUi(snap, uiState, []);
        const verified = yield* verifyUiTree(tree, {
          id: `ops-qa-inspector-${slug}`,
          viewId: "queue",
        });
        expect(verified.violations).toEqual([]);
        expect(verified.hardPassed).toBe(true);
        const ser = JSON.stringify(tree);
        expect(ser).toContain("ops-qa-inspector");
        expect(ser).toContain("ops-qa-diff-code");
        expect(ser).toContain("ops-qa-files-code");
        expect(ser).toContain("/api/ops/qa-diff?sha=995ac9aa1234");
        expect(ser).toContain(
          "/api/ops/doc/blog/typed-hole-live-incomplete-eval.html"
        );
        expect(ser).toContain("/api/ops/doc/playground.html");
        expect(ser).toContain("select-qa-item");

        yield* Effect.promise(async () => {
          const repoDir = makeTempGitRepo();
          const storeDir = mkdtempSync(join(tmpdir(), "lion-ops-qa-http-"));
          const storePath = join(storeDir, "project.sqlite");
          try {
            mkdirSync(join(repoDir, "docs/blog"), { recursive: true });
            writeFileSync(
              join(repoDir, "docs/blog", `${slug}.html`),
              `<!doctype html><html><body>walkthrough-${slug}</body></html>\n`,
              "utf8"
            );
            gitIn(repoDir, ["add", "."]);
            gitIn(repoDir, ["commit", "-m", `docs: ${slug}`]);
            const sha = gitIn(repoDir, ["rev-parse", "HEAD"]);

            const srv = await startOpsServer({
              authToken: "qa-inspector-test-token-1234567890",
              host: "127.0.0.1",
              pollIntervalMs: 0,
              port: 0,
              repoRoot: repoDir,
              storePath,
            });
            try {
              const authHdr = { Authorization: `Bearer ${srv.authToken}` };
              const unauthRes = await fetch(
                `${srv.url}/api/ops/qa-diff?sha=${sha}`
              );
              expect(unauthRes.status).toBe(401);

              const diffRes = await fetch(
                `${srv.url}/api/ops/qa-diff?sha=${sha}`,
                { headers: authHdr }
              );
              expect(diffRes.status).toBe(200);
              expect(await diffRes.text()).toContain(`walkthrough-${slug}`);

              const badShaRes = await fetch(
                `${srv.url}/api/ops/qa-diff?sha=--evil`,
                { headers: authHdr }
              );
              expect(badShaRes.status).toBe(400);

              const docRes = await fetch(
                `${srv.url}/api/ops/doc/blog/${slug}.html`,
                { headers: authHdr }
              );
              expect(docRes.status).toBe(200);
              expect(await docRes.text()).toContain(`walkthrough-${slug}`);

              const travRes = await fetch(
                `${srv.url}/api/ops/doc/..%2FREADME.md`,
                { headers: authHdr }
              );
              expect(travRes.status).toBe(400);

              const selectRes = await fetch(
                `${srv.url}/api/ops/action?tab=queue`,
                {
                  body: JSON.stringify({
                    action: {
                      taskId: `task-${slug}`,
                      type: "select-qa-item",
                    },
                  }),
                  headers: {
                    ...authHdr,
                    "Content-Type": "application/json",
                    "X-Lion-Ops": "1",
                  },
                  method: "POST",
                }
              );
              expect(selectRes.status).toBe(200);
              const selJson = (await selectRes.json()) as {
                readonly message: string;
                readonly ok: boolean;
              };
              expect(selJson.ok).toBe(true);
              expect(selJson.message).toContain(`task-${slug}`);
            } finally {
              await srv.close();
            }
          } finally {
            rmSync(repoDir, { force: true, recursive: true });
            rmSync(storeDir, { force: true, recursive: true });
          }
        });
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "findMatchingMergeBaseSha selects matching task/head/merged base_sha and never cross-matches distinct tasks",
    {
      baseA: Arbitrary.schema(Schema.String.check(Schema.isPattern(HEX7_RE))),
      baseB: Arbitrary.schema(Schema.String.check(Schema.isPattern(HEX7_RE))),
      baseUntagged: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(HEX7_RE))
      ),
      epoch: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 2 }))
      ),
      headSha: Arbitrary.schema(Schema.String.check(Schema.isPattern(HEX7_RE))),
      slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
    },
    ({ baseA, baseB, baseUntagged, epoch, headSha, slug }) => {
      const taskId = `task-${slug}`;
      const otherTaskId = `other-${slug}`;
      const distinctBaseA = baseA === headSha ? `${baseA}0` : baseA;
      const distinctBaseB = baseB === headSha ? `${baseB}1` : baseB;
      const distinctUntagged =
        baseUntagged === headSha ? `${baseUntagged}2` : baseUntagged;

      // Never cross-match a distinct task even when headSha and epoch match
      expect(
        findMatchingMergeBaseSha(
          [
            {
              baseSha: distinctBaseB,
              epoch,
              headSha,
              status: "merged",
              taskId: otherTaskId,
            },
          ],
          taskId,
          headSha,
          epoch
        )
      ).toBe("");

      // Prefer exact task + headSha + merged + matching epoch over older/rejected/untagged/invalid rows
      expect(
        findMatchingMergeBaseSha(
          [
            {
              baseSha: "--not-a-sha",
              epoch,
              headSha,
              status: "merged",
              taskId,
            },
            {
              baseSha: distinctUntagged,
              epoch,
              headSha,
              status: "merged",
              taskId: undefined,
            },
            {
              baseSha: distinctBaseB,
              epoch: epoch - 1,
              headSha,
              status: "rejected",
              taskId,
            },
            {
              baseSha: distinctBaseA,
              epoch,
              headSha,
              status: "merged",
              taskId,
            },
          ],
          taskId,
          headSha,
          epoch
        )
      ).toBe(distinctBaseA);

      // Untagged merge items still match by headSha when no task-owned item exists
      expect(
        findMatchingMergeBaseSha(
          [
            {
              baseSha: distinctUntagged,
              epoch,
              headSha,
              status: "merged",
              taskId: undefined,
            },
          ],
          taskId,
          headSha,
          epoch
        )
      ).toBe(distinctUntagged);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "reconcileFalsePositivePendingQa passes matching work/merge_item base_sha to classifyBranchQaSurface so multi-commit branches inspect full branch diff and stay fail-closed on empty/missing commits",
    {
      slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
      visualSurface: Arbitrary.schema(Schema.Literals(["ui", "ops-ui", "cli"])),
    },
    ({ slug, visualSurface }) =>
      Effect.promise(async () => {
        const repoDir = makeTempGitRepo();
        const storeDir = mkdtempSync(join(tmpdir(), "lion-qa-multi-rec-"));
        const storePath = join(storeDir, "project.sqlite");
        try {
          const baseM0 = gitIn(repoDir, ["rev-parse", "HEAD"]);

          // Multi-commit branch 1: Commit 1 touches visual UI/CLI, Commit 2 (tip) touches ONLY internal file
          const multiUiTaskId = `multi-ui-${slug}`;
          const multiUiBranch = `worker/${multiUiTaskId}-e1`;
          gitIn(repoDir, ["checkout", "-b", multiUiBranch, baseM0]);
          const visualPaths: Record<"cli" | "ops-ui" | "ui", string> = {
            cli: `packages/cli/src/${slug}-command.ts`,
            "ops-ui": "packages/metrics/ops/app.lion.json",
            ui: `packages/ui/src/${slug}.ts`,
          };
          const visualPath = visualPaths[visualSurface];
          mkdirSync(join(repoDir, visualPath, ".."), { recursive: true });
          writeFileSync(
            join(repoDir, visualPath),
            `export const visual_${slug.replaceAll("-", "_")} = "${slug}";\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `feat: visual change ${slug}`]);

          mkdirSync(join(repoDir, "packages/metrics/src"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/metrics/src/ops-kernel.ts"),
            `export const internalTip = "${slug}";\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `chore: internal tip ${slug}`]);
          const multiUiTipSha = gitIn(repoDir, ["rev-parse", "HEAD"]);

          // Advance main to M1 with an unrelated visual UI commit to verify 3-dot diff avoids 2-dot contamination
          gitIn(repoDir, ["checkout", "main"]);
          mkdirSync(join(repoDir, "packages/ui/src"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/ui/src/unrelated-main-ui.ts"),
            `export const mainUi = "${slug}";\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `feat(ui): unrelated main ${slug}`]);
          const mainM1 = gitIn(repoDir, ["rev-parse", "HEAD"]);

          // Multi-commit branch 2: forked from M0, BOTH commits touch ONLY internal plumbing
          const multiIntTaskId = `multi-int-${slug}`;
          const multiIntBranch = `worker/${multiIntTaskId}-e1`;
          gitIn(repoDir, ["checkout", "-b", multiIntBranch, baseM0]);
          mkdirSync(join(repoDir, "packages/cli/src"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/cli/src/mcp-protocol.ts"),
            `export const mcpTag = "${slug}";\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `chore(cli): plumbing 1 ${slug}`]);

          mkdirSync(join(repoDir, "packages/metrics/src"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/metrics/src/ops-proof-cache.ts"),
            `export const cacheTag = "${slug}";\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `chore(ops): plumbing 2 ${slug}`]);
          const multiIntTipSha = gitIn(repoDir, ["rev-parse", "HEAD"]);

          const missingShaTaskId = `missing-sha-${slug}`;
          const equalBaseTaskId = `equal-base-${slug}`;
          const missingCommitSha = "deadbeef0123456789abcdef0123456789abcdef";

          const handle = await openSharedQueueSession(repoDir, storePath);
          try {
            await Effect.runPromise(
              handle.session.commit([
                "begin",
                [
                  "fact",
                  [
                    "work/task",
                    ["quote", multiUiTaskId],
                    ["quote", `Multi-commit visual feature ${slug}`],
                    ["quote", "M"],
                    ["quote", "awaiting_qa"],
                    2000,
                  ],
                  [
                    "work/qa_gate",
                    ["quote", multiUiTaskId],
                    1,
                    ["quote", multiUiTipSha],
                    ["quote", "ui"],
                    ["quote", visualPath],
                    ["quote", "manual_qa"],
                    2001,
                  ],
                  [
                    "work/merge_item",
                    ["quote", `mq-${multiUiTaskId}-e1`],
                    ["quote", multiUiBranch],
                    ["quote", baseM0],
                    ["quote", multiUiTipSha],
                    1,
                    ["quote", "merged"],
                  ],
                  [
                    "work/task",
                    ["quote", multiIntTaskId],
                    ["quote", `Multi-commit internal plumbing ${slug}`],
                    ["quote", "S"],
                    ["quote", "awaiting_qa"],
                    2002,
                  ],
                  [
                    "work/qa_gate",
                    ["quote", multiIntTaskId],
                    1,
                    ["quote", multiIntTipSha],
                    ["quote", "cli"],
                    ["quote", "packages/cli/src/mcp-protocol.ts"],
                    ["quote", "manual_qa"],
                    2003,
                  ],
                  [
                    "work/merge_item",
                    ["quote", `mq-${multiIntTaskId}-e1`],
                    ["quote", multiIntBranch],
                    ["quote", mainM1],
                    ["quote", multiIntTipSha],
                    1,
                    ["quote", "merged"],
                  ],
                  [
                    "work/task",
                    ["quote", missingShaTaskId],
                    ["quote", `Uninspectable missing commit ${slug}`],
                    ["quote", "S"],
                    ["quote", "awaiting_qa"],
                    2004,
                  ],
                  [
                    "work/qa_gate",
                    ["quote", missingShaTaskId],
                    1,
                    ["quote", missingCommitSha],
                    ["quote", "ui"],
                    ["quote", "packages/ui/src/unknown.ts"],
                    ["quote", "manual_qa"],
                    2005,
                  ],
                  [
                    "work/task",
                    ["quote", equalBaseTaskId],
                    ["quote", `Degenerate equal base/head ${slug}`],
                    ["quote", "S"],
                    ["quote", "awaiting_qa"],
                    2006,
                  ],
                  [
                    "work/qa_gate",
                    ["quote", equalBaseTaskId],
                    1,
                    ["quote", multiIntTipSha],
                    ["quote", "ui"],
                    ["quote", "packages/ui/src/unknown.ts"],
                    ["quote", "manual_qa"],
                    2007,
                  ],
                  [
                    "work/merge_item",
                    ["quote", `mq-${equalBaseTaskId}-e1`],
                    ["quote", `worker/${equalBaseTaskId}-e1`],
                    ["quote", multiIntTipSha],
                    ["quote", multiIntTipSha],
                    1,
                    ["quote", "merged"],
                  ],
                ],
              ])
            );

            const rec = await reconcileFalsePositivePendingQa(
              handle.session,
              repoDir
            );
            expect(rec.checked).toBe(4);
            expect(rec.graduated).toEqual([multiIntTaskId]);

            const rows = await queryRows(handle.session, [
              "query",
              ["work/task", "?id", "?_t", "?_m", "?st", "?_c"],
            ]);
            const byId = new Map(rows.map((r) => [String(r.id), String(r.st)]));
            expect(byId.get(multiUiTaskId)).toBe("awaiting_qa");
            expect(byId.get(multiIntTaskId)).toBe("done");
            expect(byId.get(missingShaTaskId)).toBe("awaiting_qa");
            expect(byId.get(equalBaseTaskId)).toBe("awaiting_qa");
          } finally {
            await handle.close();
          }
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
          rmSync(storeDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it("modular formal and TLA+ proof shards for QA inspector & surface precision hold and pass proof/valid?", () => {
    const checks = runOpsFormalVerification(REPOSITORY);
    const names = [
      "qa_surface_precision_visual_only",
      "qa_diff_and_doc_route_fail_closed",
      "qa_reconcile_never_graduates_ui_smt",
      "qa_diff_sha_length_bounds_smt",
      "qa_inspector_selection_tla_safety",
      "qa_inspector_stale_selection_bug_caught",
      "qa_inspector_workflow_tla_liveness",
      "qa_inspector_settlement_tla_refines",
    ];
    for (const name of names) {
      const found = checks.find((c) => c.name === name);
      expect(found, `Missing formal/TLA+ proof ${name}`).toBeDefined();
      expect(found?.holds, `Proof ${name} did not hold`).toBe(true);
      expect(found?.valid, `Proof ${name} failed proof/valid?`).toBe(true);
    }
  });
});
