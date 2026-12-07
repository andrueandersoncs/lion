import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { runGitSpeculativeMergeCycle } from "../merge-queue-cli.ts";
import {
  classifyBranchQaSurface,
  classifyPathsQaSurface,
  classifyTaskQaSurfacePreview,
  extractMentionedRepoPathsFromTitle,
  extractWriteScopePathsFromTitle,
} from "../ops-alignment.ts";
import {
  classifyQaSurfaceFromPath,
  mergeQaSurfaces,
  type OpsQaSurface,
  selectQaDiffMode,
  selectQaPreviewPathSource,
} from "../ops-kernel.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  enqueueMergeItem,
  enqueueWorkTask,
  markWorkTaskMerging,
  queryRows,
} from "../work-queue.ts";

const SLUG_RE = /^[a-z][a-z0-9]{2,8}$/;
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(SLUG_RE))
);
const surfaceArb = Arbitrary.schema(
  Schema.Literals(["internal", "user-facing", "cli", "ui"])
);
const boolArb = Arbitrary.schema(Schema.Boolean);
const nonNegIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 0 }))
);

const gitIn = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

const makeTempGitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "lion-qa-parity-"));
  gitIn(dir, ["init", "-b", "main"]);
  gitIn(dir, ["config", "user.email", "qa-parity@lionlang.dev"]);
  gitIn(dir, ["config", "user.name", "Lion QA Parity Test"]);
  writeFileSync(join(dir, "README.md"), "# parity test\n", "utf8");
  gitIn(dir, ["add", "README.md"]);
  gitIn(dir, ["commit", "-m", "chore: initial commit"]);
  return dir;
};

describe("Pre-land #queue QA Gate preview and post-land merge-queue classification parity", () => {
  it.prop(
    "classifyQaSurfaceFromPath keeps CLI plumbing, kernels, manifests, tests, and proofs internal while supporting bare visual directory prefixes",
    {
      internalPlumbing: Arbitrary.schema(
        Schema.Literals([
          "packages/cli/src/mcp-protocol.ts",
          "packages/cli/src/mcp-tools.json",
          "specs/cli/mcp-protocol.lion.json",
          "packages/cli/src/s3-object-store.ts",
          "specs/cli/s3-object-store.lion.json",
          "packages/cli/src/vector-ann-codec.ts",
          "specs/cli/vector-ann-codec.lion.json",
          "packages/cli/src/arch-ops.ts",
          "packages/cli/src/ast-tools.ts",
          "packages/cli/src/execution-limits-kernel.ts",
          "specs/cli/execution-limits-kernel.lion.json",
          "packages/rex/package.json",
          "packages/repl/tsconfig.json",
          "packages/metrics/src/ops-kernel.ts",
          "specs/metrics/ops-alignment.lion.json",
          "specs/metrics/merge-queue-cli.lion.json",
        ])
      ),
      slug: slugArb,
      visualCli: Arbitrary.schema(
        Schema.Literals([
          "packages/cli",
          "packages/cli/",
          "specs/cli",
          "packages/cli/src/index.ts",
          "packages/cli/src/runtime-commands.ts",
          "packages/rex",
          "packages/rex/src/canvas-controller.ts",
        ])
      ),
      visualUi: Arbitrary.schema(
        Schema.Literals([
          "packages/ui",
          "packages/ui/",
          "specs/ui",
          "packages/repl",
          "packages/repl/src/editor/editor.ts",
          "packages/metrics/ops/app.lion.json",
          "specs/metrics/ops-ui.lion.json",
          "packages/metrics/src/ops-ui.ts",
        ])
      ),
    },
    ({ internalPlumbing, slug, visualCli, visualUi }) => {
      expect(classifyQaSurfaceFromPath(internalPlumbing)).toBe("internal");
      expect(
        classifyQaSurfaceFromPath(`packages/cli/src/${slug}-kernel.ts`)
      ).toBe("internal");
      expect(
        classifyQaSurfaceFromPath(`packages/ui/src/tests/${slug}.test.ts`)
      ).toBe("internal");
      expect(
        classifyQaSurfaceFromPath(
          `packages/metrics/ops/proofs/${slug}.formal.lion.json`
        )
      ).toBe("internal");
      expect(classifyQaSurfaceFromPath(visualUi)).toBe("ui");
      expect(classifyQaSurfaceFromPath(visualCli)).toBe("cli");
      expect(classifyQaSurfaceFromPath("packages/site-runtime")).toBe(
        "user-facing"
      );
      expect(
        classifyQaSurfaceFromPath(`packages/site-runtime/src/${slug}.ts`)
      ).toBe("user-facing");
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "mergeQaSurfaces forms a join-semilattice and selectQaDiffMode / selectQaPreviewPathSource satisfy all boundary invariants",
    {
      a: surfaceArb,
      b: surfaceArb,
      baseEqHead: boolArb,
      c: surfaceArb,
      explicitScopes: nonNegIntArb,
      hasBase: boolArb,
      hasExplicitPaths: boolArb,
      hasHead: boolArb,
      inlineScopes: nonNegIntArb,
      mentionedPaths: nonNegIntArb,
    },
    ({
      a,
      b,
      baseEqHead,
      c,
      explicitScopes,
      hasBase,
      hasExplicitPaths,
      hasHead,
      inlineScopes,
      mentionedPaths,
    }) => {
      // Commutative, associative, idempotent, bounded lattice
      expect(mergeQaSurfaces(a, b)).toBe(mergeQaSurfaces(b, a));
      expect(mergeQaSurfaces(a, a)).toBe(a);
      expect(mergeQaSurfaces(mergeQaSurfaces(a, b), c)).toBe(
        mergeQaSurfaces(a, mergeQaSurfaces(b, c))
      );
      expect(mergeQaSurfaces(a, "internal")).toBe(a);
      expect(mergeQaSurfaces(a, "ui")).toBe("ui");

      // Contamination-free diff mode selection
      const mode = selectQaDiffMode(
        hasExplicitPaths,
        hasBase,
        hasHead,
        baseEqHead
      );
      if (hasExplicitPaths) {
        expect(mode).toBe("explicit_paths");
      } else if (hasBase && hasHead && baseEqHead) {
        expect(mode).toBe("empty");
      } else if (hasBase && hasHead) {
        expect(mode).toBe("three_dot_diff");
      } else if (hasHead) {
        expect(mode).toBe("head_show");
      } else {
        expect(mode).toBe("empty");
      }

      // Preview path source precedence
      const src = selectQaPreviewPathSource(
        explicitScopes,
        inlineScopes,
        mentionedPaths
      );
      if (explicitScopes > 0 || inlineScopes > 0) {
        expect(src).toBe("scope_paths");
      } else if (mentionedPaths > 0) {
        expect(src).toBe("mentioned_paths");
      } else {
        expect(src).toBe("none");
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "pre-land classifyTaskQaSurfacePreview matches post-land classifyPathsQaSurface identically across declared scopes, misleading prose keywords, and [qa:*] overrides",
    {
      misleadingPhrase: Arbitrary.schema(
        Schema.Literals([
          "Mission Control backend fix",
          "Dashboard telemetry refactor",
          "Viewer cache cleanup",
          "Playground metrics audit",
          "CLI MCP schema check",
        ])
      ),
      overrideTag: Arbitrary.schema(
        Schema.Literals(["", " [qa:auto]", " [qa:manual]"])
      ),
      pathBundle: Arbitrary.schema(
        Schema.Literals([
          "internal-ops",
          "internal-cli-plumbing",
          "visual-ui",
          "visual-cli",
          "visual-site",
          "mixed-ui-and-internal",
        ])
      ),
      slug: slugArb,
    },
    ({ misleadingPhrase, overrideTag, pathBundle, slug }) => {
      const pathsByBundle: Record<string, readonly string[]> = {
        "internal-cli-plumbing": [
          "packages/cli/src/mcp-protocol.ts",
          "packages/cli/src/mcp-tools.json",
          "packages/cli/src/s3-object-store.ts",
          "packages/cli/src/vector-ann-codec.ts",
        ],
        "internal-ops": [
          "specs/metrics/ops-kernel.lion.json",
          "specs/metrics/ops-alignment.lion.json",
          "specs/metrics/merge-queue-cli.lion.json",
          "packages/metrics/src/tests",
        ],
        "mixed-ui-and-internal": [
          "specs/metrics/ops-kernel.lion.json",
          "packages/metrics/ops/app.lion.json",
        ],
        "visual-cli": ["packages/cli/src/runtime-commands.ts"],
        "visual-site": ["packages/site-runtime/src/render-blog.ts"],
        "visual-ui": [
          "specs/ui/live-shell.lion.json",
          "packages/metrics/ops/app.lion.json",
        ],
      };
      const paths = pathsByBundle[pathBundle] ?? [];
      const plainTitle = `${misleadingPhrase} (${slug})${overrideTag}`;
      const inlineTitle = `${plainTitle} [scope:write:${paths.join(",")},read:packages/ui/src/read-only.ts]`;

      expect(extractWriteScopePathsFromTitle(inlineTitle)).toEqual(paths);

      const postLand = classifyPathsQaSurface(paths, inlineTitle);
      const previewInline = classifyTaskQaSurfacePreview(inlineTitle, []);
      const previewExplicit = classifyTaskQaSurfacePreview(plainTitle, paths);

      expect(previewInline).toEqual({
        requiresManualQa: postLand.requiresManualQa,
        surface: postLand.surface,
      });
      expect(previewExplicit).toEqual({
        requiresManualQa: postLand.requiresManualQa,
        surface: postLand.surface,
      });

      const expectedSurface: Record<string, OpsQaSurface> = {
        "internal-cli-plumbing": "internal",
        "internal-ops": "internal",
        "mixed-ui-and-internal": "ui",
        "visual-cli": "cli",
        "visual-site": "user-facing",
        "visual-ui": "ui",
      };
      expect(previewInline.surface).toBe(expectedSurface[pathBundle]);

      // Unscoped backend Mission Control title mentioning only internal paths stays Auto-Done
      const unscopedInternal = `Fix Mission Control dashboard queue in specs/metrics/ops-kernel.lion.json (${slug})`;
      expect(extractMentionedRepoPathsFromTitle(unscopedInternal)).toEqual([
        "specs/metrics/ops-kernel.lion.json",
      ]);
      expect(classifyTaskQaSurfacePreview(unscopedInternal, [])).toEqual({
        requiresManualQa: false,
        surface: "internal",
      });

      // Unscoped visual UI title mentioning app.lion.json predicts Manual (ui)
      const unscopedUi = `Polish Mission Control badge in packages/metrics/ops/app.lion.json (${slug})`;
      expect(classifyTaskQaSurfacePreview(unscopedUi, [])).toEqual({
        requiresManualQa: true,
        surface: "ui",
      });
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "merge-queue-cli settles diverged internal/CLI-plumbing branches to done without 2-dot main UI contamination, gates genuine visual UI branches in awaiting_qa, and auto-graduates legacy plumbing false positives",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const repoDir = makeTempGitRepo();
        const storeDir = mkdtempSync(join(tmpdir(), "lion-qa-parity-db-"));
        const storePath = join(storeDir, "project.sqlite");
        const slotDir = join(storeDir, "slots");
        try {
          const baseM0 = gitIn(repoDir, ["rev-parse", "HEAD"]);

          // Worker branch 1: forked from M0, touches ONLY internal CLI plumbing
          const internalTaskId = `fix-cli-plumbing-${slug}`;
          const internalBranch = `worker/${internalTaskId}-e1`;
          const internalTitle = `Mission Control CLI codec and MCP schema cleanup ${slug} [scope:write:packages/cli/src/s3-object-store.ts,packages/cli/src/mcp-protocol.ts,packages/cli/src/mcp-tools.json]`;
          gitIn(repoDir, ["checkout", "-b", internalBranch, "main"]);
          mkdirSync(join(repoDir, "packages/cli/src"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/cli/src/s3-object-store.ts"),
            `export const bucketTag = "${slug}";\n`,
            "utf8"
          );
          writeFileSync(
            join(repoDir, "packages/cli/src/mcp-protocol.ts"),
            `export const protoVersion = "${slug}";\n`,
            "utf8"
          );
          writeFileSync(
            join(repoDir, "packages/cli/src/mcp-tools.json"),
            `{"slug":"${slug}"}\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `chore(cli): plumbing ${slug}`]);
          const internalHeadSha = gitIn(repoDir, ["rev-parse", "HEAD"]);

          // Worker branch 2: forked from M0, touches genuine visual UI (app.lion.json)
          const uiTaskId = `fix-ui-badge-${slug}`;
          const uiBranch = `worker/${uiTaskId}-e1`;
          const uiTitle = `Update Mission Control queue badge ${slug} [scope:write:packages/metrics/ops/app.lion.json]`;
          gitIn(repoDir, ["checkout", "-b", uiBranch, "main"]);
          mkdirSync(join(repoDir, "packages/metrics/ops"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/metrics/ops/app.lion.json"),
            `["quote", "ui-${slug}"]\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `feat(ops): ui badge ${slug}`]);
          const uiHeadSha = gitIn(repoDir, ["rev-parse", "HEAD"]);

          // Advance main to M1 with an unrelated visual UI commit (previously caused 2-dot contamination!)
          gitIn(repoDir, ["checkout", "main"]);
          mkdirSync(join(repoDir, "packages/ui/src"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/ui/src/unrelated-banner.ts"),
            `export const banner = "${slug}";\n`,
            "utf8"
          );
          gitIn(repoDir, ["add", "."]);
          gitIn(repoDir, ["commit", "-m", `feat(ui): unrelated main ${slug}`]);
          const mainM1 = gitIn(repoDir, ["rev-parse", "HEAD"]);

          // Direct 3-dot check: even with baseSha=M1 (ahead of fork M0), internalBranch is NOT contaminated
          const directCls = classifyBranchQaSurface(
            repoDir,
            mainM1,
            internalHeadSha,
            internalTitle
          );
          expect(directCls.surface).toBe("internal");
          expect(directCls.requiresManualQa).toBe(false);

          // Pre-land #queue preview agrees with both tasks
          const intPreview = classifyTaskQaSurfacePreview(internalTitle, []);
          expect(intPreview).toEqual({
            requiresManualQa: false,
            surface: "internal",
          });
          const uiPreview = classifyTaskQaSurfacePreview(uiTitle, []);
          expect(uiPreview).toEqual({ requiresManualQa: true, surface: "ui" });

          // Also seed a legacy false-positive awaiting_qa task pointing to internalHeadSha
          const legacyFpId = `legacy-fp-${slug}`;
          const handle = await openSharedQueueSession(repoDir, storePath);
          try {
            await enqueueWorkTask(handle.session, {
              id: internalTaskId,
              magnitude: "S",
              title: internalTitle,
            });
            await enqueueWorkTask(handle.session, {
              id: uiTaskId,
              magnitude: "M",
              title: uiTitle,
            });
            const cInt = await claimWorkTask(handle.session, {
              agentId: "worker-1",
              nowMs: 1000,
              taskId: internalTaskId,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(handle.session, {
              agentId: "worker-1",
              epoch: cInt.epoch,
              taskId: internalTaskId,
            });
            await enqueueMergeItem(handle.session, {
              baseSha: mainM1,
              branch: internalBranch,
              epoch: cInt.epoch,
              headSha: internalHeadSha,
              id: `mq-${internalTaskId}-e${cInt.epoch}`,
              status: "queued",
            });

            const cUi = await claimWorkTask(handle.session, {
              agentId: "worker-2",
              nowMs: 1000,
              taskId: uiTaskId,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(handle.session, {
              agentId: "worker-2",
              epoch: cUi.epoch,
              taskId: uiTaskId,
            });
            await enqueueMergeItem(handle.session, {
              baseSha: baseM0,
              branch: uiBranch,
              epoch: cUi.epoch,
              headSha: uiHeadSha,
              id: `mq-${uiTaskId}-e${cUi.epoch}`,
              status: "queued",
            });

            await Effect.runPromise(
              handle.session.commit([
                "begin",
                [
                  "fact",
                  [
                    "work/task",
                    ["quote", legacyFpId],
                    ["quote", `Legacy plumbing FP ${slug}`],
                    ["quote", "M"],
                    ["quote", "awaiting_qa"],
                    500,
                  ],
                  [
                    "work/qa_gate",
                    ["quote", legacyFpId],
                    1,
                    ["quote", internalHeadSha],
                    ["quote", "cli"],
                    ["quote", "packages/cli/src/mcp-protocol.ts"],
                    ["quote", "manual_qa"],
                    501,
                  ],
                ],
              ])
            );
          } finally {
            handle.close();
          }

          const report = await runGitSpeculativeMergeCycle({
            dryRun: false,
            noDefaultValidate: true,
            refreshProbes: false,
            repoRoot: repoDir,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
            validateWorktree: () => Promise.resolve({ ok: true }),
            window: 4,
          });
          expect(report.cycle.merged.length).toBe(2);

          const verifyH = await openSharedQueueSession(repoDir, storePath, {
            readOnly: true,
          });
          try {
            const rows = await queryRows(verifyH.session, [
              "query",
              ["work/task", "?id", "?_t", "?_m", "?st", "?_c"],
            ]);
            const byId = new Map(rows.map((r) => [String(r.id), String(r.st)]));
            expect(byId.get(internalTaskId)).toBe("done");
            expect(byId.get(uiTaskId)).toBe("awaiting_qa");
            expect(byId.get(legacyFpId)).toBe("done");
          } finally {
            verifyH.close();
          }
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
          rmSync(storeDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it("modular formal and TLA+ proof shards for QA gate classification parity hold and pass proof/valid?", () => {
    const checks = runOpsFormalVerification(REPOSITORY);
    const required = [
      "qa_parity_single_classifier_soundness",
      "qa_parity_scope_blocks_prose_override",
      "qa_parity_diff_mode_no_contamination",
      "qa_parity_cli_plumbing_auto_done_smt",
      "qa_parity_badge_divergence_zero_smt",
      "qa_gate_parity_tla_safety",
      "qa_gate_two_dot_contamination_bug_caught",
      "qa_gate_parity_tla_liveness",
      "qa_gate_parity_tla_refines",
    ];
    for (const name of required) {
      const found = checks.find((c) => c.name === name);
      expect(found, `Missing formal/TLA+ proof ${name}`).toBeDefined();
      expect(found?.holds, `Proof ${name} did not hold`).toBe(true);
      expect(found?.valid, `Proof ${name} failed proof/valid?`).toBe(true);
    }
  });
});
