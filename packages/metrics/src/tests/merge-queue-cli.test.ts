import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseMergeQueueArgs } from "../../merge-queue.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  buildReconcileSlug,
  clampMergeWindow,
  DEFAULT_MERGE_REGEN_CMD,
  extractFailureDiagnostic,
  formatRegenFailedReason,
  isCapabilityAtlasTriggerPath,
  listBranchTouchedPaths,
  resolveGitSha,
  runGitSpeculativeMergeCycle,
  shouldRunBatchRegen,
} from "../merge-queue-cli.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  claimWorkTask,
  completeWorkTask,
  enqueueMergeItem,
  queryRows,
} from "../work-queue.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

const git = (cwd: string, args: readonly string[]): string => {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${res.stderr || res.stdout}`
    );
  }
  return res.stdout.trim();
};

describe("bun run merge-queue live git-worktree speculative conductor", () => {
  it.prop(
    "clampMergeWindow bounds window in [1, 16] and parseMergeQueueArgs flags unknown options",
    {
      w: intBetween(-10, 64),
    },
    ({ w }) => {
      const clamped = clampMergeWindow(w);
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clamped).toBeLessThanOrEqual(16);

      const parsed = parseMergeQueueArgs([
        "--branches",
        "feat/a,feat/b",
        "--target",
        "main",
        "--dry-run",
        "--bogus-flag",
      ]);
      expect(parsed.branches).toEqual(["feat/a", "feat/b"]);
      expect(parsed.targetBranch).toBe("main");
      expect(parsed.dryRun).toBe(true);
      expect(parsed.unknownFlags).toContain("bogus-flag");
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "merges all innocent disjoint branches into main via atomic CAS update-ref, bisects out any failing culprit, defers overlapping paths, and cleans up temp worktrees",
    {
      branchCount: intBetween(3, 5),
      culpritSeed: intBetween(0, 50),
    },
    ({ branchCount, culpritSeed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-mq-cli-"));
        const repo = join(tmp, "repo");
        const slotDir = join(tmp, "slots");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "base.txt"), "root\n", "utf8");
          git(repo, ["add", "base.txt"]);
          git(repo, ["commit", "-m", "init"]);
          const baseSha = resolveGitSha(repo, "main");

          const culpritIdx = culpritSeed % branchCount;
          const branches: string[] = [];
          for (let i = 0; i < branchCount; i += 1) {
            const name = `feat/worker-${i}`;
            git(repo, ["checkout", "-b", name, "main"]);
            writeFileSync(
              join(repo, `mod-${i}.txt`),
              i === culpritIdx ? "FAIL_ME\n" : `ok-${i}\n`,
              "utf8"
            );
            git(repo, ["add", `mod-${i}.txt`]);
            git(repo, ["commit", "-m", `feat ${i}`]);
            branches.push(name);
          }

          // Create an extra branch overlapping mod-0.txt to test path-disjoint deferral.
          // The queue breaks priority ties by id, so the name sorts after every worker branch.
          const overlapBranch = "feat/worker-overlap-0";
          git(repo, ["checkout", "-b", overlapBranch, "main"]);
          writeFileSync(join(repo, "mod-0.txt"), "overlap\n", "utf8");
          git(repo, ["add", "mod-0.txt"]);
          git(repo, ["commit", "-m", "overlap 0"]);
          git(repo, ["checkout", "main"]);

          expect(listBranchTouchedPaths(repo, "main", "feat/worker-0")).toEqual(
            ["mod-0.txt"]
          );

          // Dry-run validates without advancing main
          const dry = await runGitSpeculativeMergeCycle({
            branches: ["feat/worker-0"],
            dryRun: true,
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
            validateWorktree: () => Promise.resolve({ ok: true }),
            window: 2,
          });
          expect(dry.finalTargetSha).toBe(baseSha);
          expect(resolveGitSha(repo, "main")).toBe(baseSha);

          // Live cycle: disjoint batch with culprit bisection + regen + atomic CAS update-ref
          const report = await runGitSpeculativeMergeCycle({
            branches: [...branches, overlapBranch],
            dryRun: false,
            maxWindow: 8,
            regenCmd: "echo regenerated > regen.stamp",
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
            validateWorktree: (wtDir) => {
              for (let i = 0; i < branchCount; i += 1) {
                const file = join(wtDir, `mod-${i}.txt`);
                if (
                  existsSync(file) &&
                  readFileSync(file, "utf8").includes("FAIL_ME")
                ) {
                  return Promise.resolve({
                    error: `culprit-mod-${i}`,
                    ok: false,
                  });
                }
              }
              return Promise.resolve({ ok: true });
            },
            window: branchCount + 1,
          });

          expect(report.finalTargetSha).not.toBe(baseSha);
          expect(resolveGitSha(repo, "main")).toBe(report.finalTargetSha);
          expect(report.cycle.merged.map((m) => m.branch).sort()).toEqual(
            branches.filter((_, i) => i !== culpritIdx).sort()
          );
          expect(report.cycle.rejected.map((r) => r.item.branch)).toEqual([
            `feat/worker-${culpritIdx}`,
          ]);
          expect(report.cycle.deferred.map((d) => d.branch)).toEqual([
            overlapBranch,
          ]);

          // Verify real files landed on main and culprit did NOT land
          for (let i = 0; i < branchCount; i += 1) {
            expect(existsSync(join(repo, `mod-${i}.txt`))).toBe(
              i !== culpritIdx
            );
          }
          expect(existsSync(join(repo, "regen.stamp"))).toBe(true);

          // Verify zero leaked detached worktrees
          const wtList = git(repo, ["worktree", "list", "--porcelain"])
            .split("\n")
            .filter((line) => line.startsWith("worktree "));
          expect(wtList.length).toBe(1);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "auto-resolves generated-artifact conflicts via regen and auto-enqueues continuous reconcile waves on handwritten conflicts",
    { seed: slugArb },
    ({ seed }) =>
      Effect.promise(async () => {
        expect(buildReconcileSlug(`worker/feat-${seed}-e3`)).toBe(
          `feat-${seed}`
        );
        expect(buildReconcileSlug(`worker/reconcile-feat-${seed}-r1-e2`)).toBe(
          `feat-${seed}`
        );

        const tmp = mkdtempSync(join(tmpdir(), "lion-mq-auto-"));
        const repo = join(tmp, "repo");
        const slotDir = join(tmp, "slots");
        const storePath = join(tmp, "shared.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          mkdirSync(join(repo, "src"), { recursive: true });
          writeFileSync(join(repo, "CHANGELOG.md"), "base changelog\n", "utf8");
          writeFileSync(
            join(repo, "src/app.ts"),
            "export const v = 0;\n",
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "init"]);
          const baseSha = resolveGitSha(repo, "main");

          // Branch A collides ONLY on generated CHANGELOG.md + adds a new file
          const genBranch = `worker/gen-${seed}-e1`;
          git(repo, ["checkout", "-b", genBranch, "main"]);
          writeFileSync(
            join(repo, "CHANGELOG.md"),
            `branch-a changelog ${seed}\n`,
            "utf8"
          );
          writeFileSync(join(repo, `clean-${seed}.txt`), "ok\n", "utf8");
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "branch-a generated touch"]);

          // Branch B collides on handwritten src/app.ts
          const hwBranch = `worker/hw-${seed}-e1`;
          git(repo, ["checkout", "-b", hwBranch, "main"]);
          writeFileSync(
            join(repo, "src/app.ts"),
            `export const v = "${seed}-branch";\n`,
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "branch-b handwritten edit"]);

          // Advance main on BOTH CHANGELOG.md and src/app.ts so both branches conflict with main
          git(repo, ["checkout", "main"]);
          writeFileSync(
            join(repo, "CHANGELOG.md"),
            `main changelog ${seed}\n`,
            "utf8"
          );
          writeFileSync(
            join(repo, "src/app.ts"),
            `export const v = "${seed}-main";\n`,
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "advance main"]);

          // 1. Generated-only conflict branch MUST auto-resolve via regenCmd and land on main!
          const genReport = await runGitSpeculativeMergeCycle({
            branches: [genBranch],
            dryRun: false,
            regenCmd: `echo "regenerated-${seed}" > CHANGELOG.md`,
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
          });
          expect(genReport.cycle.merged.map((m) => m.branch)).toEqual([
            genBranch,
          ]);
          expect(genReport.cycle.rejected).toEqual([]);
          expect(existsSync(join(repo, `clean-${seed}.txt`))).toBe(true);
          expect(readFileSync(join(repo, "CHANGELOG.md"), "utf8").trim()).toBe(
            `regenerated-${seed}`
          );

          // 2. Handwritten conflict branch MUST abort cleanly and auto-enqueue bounded reconcile-hw-<seed>-r1
          const hwHead = resolveGitSha(repo, hwBranch);
          const h1 = await openSharedQueueSession(repo, storePath);
          try {
            await enqueueMergeItem(h1.session, {
              baseSha,
              branch: hwBranch,
              epoch: 1,
              headSha: hwHead,
              id: `mq-hw-${seed}-e1`,
              status: "queued",
            });
          } finally {
            h1.close();
          }

          const hwReport1 = await runGitSpeculativeMergeCycle({
            dryRun: false,
            repoRoot: repo,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
          });
          expect(hwReport1.cycle.rejected).toHaveLength(1);
          expect(hwReport1.cycle.rejected[0]?.reason).toContain("src/app.ts");
          expect(hwReport1.enqueuedReconciles).toEqual([
            `reconcile-hw-${seed}-r1`,
          ]);

          // Second rejection while r1 is still open MUST NOT enqueue duplicate r2
          const hwReportDup = await runGitSpeculativeMergeCycle({
            branches: [hwBranch],
            dryRun: false,
            repoRoot: repo,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
          });
          expect(hwReportDup.enqueuedReconciles).toEqual([]);

          // Complete r1, trigger attempt 2 (allowed), complete r2, trigger attempt 3 (MUST be capped at 2!)
          const h2 = await openSharedQueueSession(repo, storePath);
          try {
            const c1 = await claimWorkTask(h2.session, {
              agentId: "rec-agent",
              nowMs: Date.now(),
              taskId: `reconcile-hw-${seed}-r1`,
            });
            await completeWorkTask(h2.session, {
              agentId: "rec-agent",
              epoch: c1.epoch,
              taskId: c1.taskId,
            });
          } finally {
            h2.close();
          }

          const hwReport2 = await runGitSpeculativeMergeCycle({
            branches: [hwBranch],
            dryRun: false,
            repoRoot: repo,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
          });
          expect(hwReport2.enqueuedReconciles).toEqual([
            `reconcile-hw-${seed}-r2`,
          ]);

          const h3 = await openSharedQueueSession(repo, storePath);
          try {
            const c2 = await claimWorkTask(h3.session, {
              agentId: "rec-agent",
              nowMs: Date.now(),
              taskId: `reconcile-hw-${seed}-r2`,
            });
            await completeWorkTask(h3.session, {
              agentId: "rec-agent",
              epoch: c2.epoch,
              taskId: c2.taskId,
            });
          } finally {
            h3.close();
          }

          const hwReport3 = await runGitSpeculativeMergeCycle({
            branches: [hwBranch],
            dryRun: false,
            repoRoot: repo,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
          });
          expect(hwReport3.enqueuedReconciles).toEqual([
            `reconcile-hw-${seed}-r3`,
          ]);

          const verifyDb = await openSharedQueueSession(repo, storePath);
          try {
            const rows = await queryRows(verifyDb.session, [
              "query",
              ["work/task", "?id", "?_title", "?_mag", "?_st", "?_ts"],
            ]);
            const recIds = rows
              .map((r) => String(r.id ?? ""))
              .filter((id) => id.startsWith(`reconcile-hw-${seed}-r`))
              .sort();
            expect(recIds).toEqual([
              `reconcile-hw-${seed}-r1`,
              `reconcile-hw-${seed}-r2`,
              `reconcile-hw-${seed}-r3`,
            ]);
          } finally {
            verifyDb.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "extractFailureDiagnostic and formatRegenFailedReason prioritize failing ✗ lines over trailing informational lines and fall back to trailing slice without ✗ lines",
    {
      failSlug: slugArb,
      infoLineCount: intBetween(10, 22),
      infoSlug: slugArb,
      maxChars: intBetween(160, 400),
      witnessCount: intBetween(1, 5),
      witnessSlug: slugArb,
    },
    ({
      failSlug,
      infoLineCount,
      infoSlug,
      maxChars,
      witnessCount,
      witnessSlug,
    }) => {
      const witnesses = Array.from(
        { length: witnessCount },
        (_, i) => `    ["${witnessSlug}-${i}"]`
      );
      const trailingInfo = Array.from(
        { length: infoLineCount },
        (_, i) =>
          `• Informational note ${infoSlug}-${i}: trailing context line padded beyond 400 chars`
      );
      const historyFailureOutput = [
        "$ bun run history write",
        `✗ First check ${failSlug} (${witnessCount})`,
        ...witnesses,
        `  ✗ Second check ${failSlug}`,
        ...trailingInfo,
        "The model does not hold.",
      ].join("\n");

      const diag = extractFailureDiagnostic(historyFailureOutput, maxChars);
      expect(diag.length).toBeLessThanOrEqual(maxChars);
      expect(diag.startsWith(`✗ First check ${failSlug}`)).toBe(true);
      expect(diag).toContain(`    ["${witnessSlug}-0"]`);
      expect(diag).toContain(`✗ Second check ${failSlug}`);
      if (witnessCount > 2) {
        expect(diag).not.toContain(`["${witnessSlug}-2"]`);
      }
      expect(diag).not.toContain(`Informational note ${infoSlug}-`);
      expect(diag).not.toContain("The model does not hold.");

      const reason = formatRegenFailedReason(historyFailureOutput, maxChars);
      expect(reason).toBe(`regen-failed:${diag}`);

      // Legend lines containing ✗ mid-line do not trigger ✗ extraction; fallback takes trailing slice
      const plainOutput = [
        "  ✓ like plain code, ✗ refused",
        ...Array.from({ length: 12 }, (_, i) => `step-${i}-${infoSlug}`),
        `ERROR: syntax failure ${failSlug}`,
      ].join("\n");
      expect(extractFailureDiagnostic(plainOutput, maxChars)).toBe(
        plainOutput.slice(-maxChars)
      );
      expect(formatRegenFailedReason(plainOutput, maxChars)).toBe(
        `regen-failed:${plainOutput.slice(-maxChars)}`
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "runGitSpeculativeMergeCycle reports failing ✗ lines instead of trailing informational • lines on regen-failed rejection",
    {
      failSlug: slugArb,
      infoSlug: slugArb,
    },
    ({ failSlug, infoSlug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-mq-regen-diag-"));
        const repo = join(tmp, "repo");
        const slotDir = join(tmp, "slots");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "base.txt"), "root\n", "utf8");
          git(repo, ["add", "base.txt"]);
          git(repo, ["commit", "-m", "init"]);

          const branch = `worker/regen-diag-${failSlug}-e1`;
          git(repo, ["checkout", "-b", branch, "main"]);
          writeFileSync(
            join(repo, `feat-${failSlug}.txt`),
            "feature\n",
            "utf8"
          );
          git(repo, ["add", `feat-${failSlug}.txt`]);
          git(repo, ["commit", "-m", "add feature"]);
          git(repo, ["checkout", "main"]);

          const scriptPath = join(tmp, "fail-regen.mjs");
          const lines = [
            `✗ Missing claim for ${failSlug} (1)`,
            `    ["${failSlug}", "missing-step"]`,
            ...Array.from(
              { length: 12 },
              (_, i) =>
                `• Trailing informational note ${infoSlug}-${i}: padding text to push past four hundred characters`
            ),
            "The model does not hold.",
          ];
          writeFileSync(
            scriptPath,
            `console.log(${JSON.stringify(lines.join("\n"))}); process.exit(1);\n`,
            "utf8"
          );

          const report = await runGitSpeculativeMergeCycle({
            branches: [branch],
            dryRun: false,
            regenCmd: `node ${JSON.stringify(scriptPath)}`,
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
          });

          expect(report.cycle.merged).toEqual([]);
          expect(report.cycle.rejected).toHaveLength(1);
          const reason = report.cycle.rejected[0]?.reason ?? "";
          expect(reason).toContain(
            `regen-failed:✗ Missing claim for ${failSlug} (1)`
          );
          expect(reason).toContain(`["${failSlug}", "missing-step"]`);
          expect(reason).not.toContain(
            `Trailing informational note ${infoSlug}-`
          );
          expect(reason).not.toContain("The model does not hold.");
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "DEFAULT_MERGE_REGEN_CMD syncs site-runtime artifacts after docs and before history write, and shouldRunBatchRegen triggers single-batch regen on spec/atlas inputs",
    {
      batchSize: intBetween(1, 5),
      isLionRepo: Arbitrary.schema(Schema.Boolean),
      needsGeneratedRegen: Arbitrary.schema(Schema.Boolean),
      pkgSlug: slugArb,
      specSlug: slugArb,
    },
    ({ batchSize, isLionRepo, needsGeneratedRegen, pkgSlug, specSlug }) => {
      const stages = DEFAULT_MERGE_REGEN_CMD.split("&&").map((s) => s.trim());
      const extractIdx = stages.indexOf("bun run extract --changed");
      const docsIdx = stages.indexOf("bun run docs");
      const artifactsIdx = stages.indexOf(
        "bun run --cwd packages/site-runtime artifacts"
      );
      const historyIdx = stages.indexOf("bun run history write");
      expect(extractIdx).toBeGreaterThanOrEqual(0);
      expect(docsIdx).toBeGreaterThan(extractIdx);
      expect(artifactsIdx).toBeGreaterThan(docsIdx);
      expect(historyIdx).toBeGreaterThan(artifactsIdx);

      const triggerPaths = [
        `specs/${pkgSlug}/${specSlug}.lion.json`,
        "policy/spec-targets.json",
        `policy/invariants/${specSlug}.json`,
        "packages/cli/src/index.ts",
        `packages/core/src/${specSlug}.ts`,
        `packages/ui/src/${specSlug}.ts`,
        "packages/site-runtime/src/site-catalog.ts",
        "packages/examples/capability-atlas.json",
        "docs/artifacts/capability-atlas.html",
      ];
      const unrelatedPaths = [
        `packages/metrics/src/tests/${specSlug}.test.ts`,
        `docs-model/blog/${specSlug}.json`,
        `specs/${specSlug}.md`,
      ];

      for (const p of triggerPaths) {
        expect(isCapabilityAtlasTriggerPath(p)).toBe(true);
        expect(
          shouldRunBatchRegen(isLionRepo, false, 1, [
            unrelatedPaths[0] ?? "",
            p,
          ])
        ).toBe(isLionRepo);
      }

      for (const p of unrelatedPaths) {
        expect(isCapabilityAtlasTriggerPath(p)).toBe(false);
      }

      expect(
        shouldRunBatchRegen(
          isLionRepo,
          needsGeneratedRegen,
          batchSize,
          unrelatedPaths
        )
      ).toBe(isLionRepo && (needsGeneratedRegen || batchSize > 1));
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "single-batch merge-queue regen automatically syncs packages/examples/capability-atlas.json and docs/artifacts/capability-atlas.html when spec counts change without conflicts",
    {
      addCount: intBetween(1, 3),
      baseCount: intBetween(1, 3),
      seed: slugArb,
    },
    ({ addCount, baseCount, seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-mq-atlas-sync-"));
        const repo = join(tmp, "repo");
        const slotDir = join(tmp, "slots");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);

          mkdirSync(join(repo, "policy"), { recursive: true });
          mkdirSync(join(repo, "specs/metrics"), { recursive: true });
          mkdirSync(join(repo, "packages/examples"), { recursive: true });
          mkdirSync(join(repo, "docs/artifacts"), { recursive: true });
          mkdirSync(join(repo, "packages/site-runtime"), { recursive: true });
          mkdirSync(join(repo, "packages/metrics/src/tests"), {
            recursive: true,
          });

          const syncScript = [
            'import { readdirSync, writeFileSync } from "node:fs";',
            'import { join } from "node:path";',
            'const root = join(import.meta.dirname, "../..");',
            'const specs = readdirSync(join(root, "specs/metrics")).filter((f) => f.endsWith(".lion.json")).sort();',
            'writeFileSync(join(root, "packages/examples/capability-atlas.json"), JSON.stringify({ specCount: specs.length, specs }, null, 2) + "\\n");',
            'writeFileSync(join(root, "docs/artifacts/capability-atlas.html"), "<html><body>" + specs.length + " Specs</body></html>\\n");',
          ].join("\n");

          writeFileSync(
            join(repo, "packages/site-runtime/sync-atlas.mjs"),
            `${syncScript}\n`,
            "utf8"
          );
          writeFileSync(
            join(repo, "packages/site-runtime/package.json"),
            `${JSON.stringify(
              {
                name: "@lionlang/site-runtime",
                private: true,
                scripts: {
                  artifacts: "node sync-atlas.mjs",
                },
              },
              null,
              2
            )}\n`,
            "utf8"
          );
          writeFileSync(
            join(repo, "package.json"),
            `${JSON.stringify(
              {
                name: "lion-atlas-regen-fixture",
                private: true,
                scripts: {
                  docs: "sh -c true --",
                  extract: "sh -c true --",
                  history: "sh -c true --",
                },
              },
              null,
              2
            )}\n`,
            "utf8"
          );
          writeFileSync(
            join(repo, "policy/spec-targets.json"),
            '{"entries":[]}\n',
            "utf8"
          );

          const baseSpecs: string[] = [];
          for (let i = 0; i < baseCount; i += 1) {
            const name = `base-${seed}-${i}.lion.json`;
            baseSpecs.push(name);
            writeFileSync(
              join(repo, "specs/metrics", name),
              `{"module":"base-${seed}-${i}"}\n`,
              "utf8"
            );
          }
          baseSpecs.sort();
          writeFileSync(
            join(repo, "packages/examples/capability-atlas.json"),
            `${JSON.stringify({ specCount: baseCount, specs: baseSpecs }, null, 2)}\n`,
            "utf8"
          );
          writeFileSync(
            join(repo, "docs/artifacts/capability-atlas.html"),
            `<html><body>${baseCount} Specs</body></html>\n`,
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "init fixture"]);

          // Single-item branch adds new specs WITHOUT updating capability-atlas files (zero merge conflicts).
          const specBranch = `worker/add-specs-${seed}-e1`;
          git(repo, ["checkout", "-b", specBranch, "main"]);
          for (let i = 0; i < addCount; i += 1) {
            writeFileSync(
              join(repo, "specs/metrics", `added-${seed}-${i}.lion.json`),
              `{"module":"added-${seed}-${i}"}\n`,
              "utf8"
            );
          }
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", `add ${addCount} specs`]);

          // Second unrelated single-item branch touches only a test file (should NOT trigger single-batch regen).
          const unrelatedBranch = `worker/test-only-${seed}-e1`;
          git(repo, ["checkout", "-b", unrelatedBranch, "main"]);
          writeFileSync(
            join(repo, `packages/metrics/src/tests/note-${seed}.test.ts`),
            `export const note = "${seed}";\n`,
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "test only"]);
          git(repo, ["checkout", "main"]);

          const expectedTotal = baseCount + addCount;
          const specReport = await runGitSpeculativeMergeCycle({
            branches: [specBranch],
            dryRun: false,
            noDefaultValidate: true,
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
            validateWorktree: (wtDir) => {
              const atlasJson = JSON.parse(
                readFileSync(
                  join(wtDir, "packages/examples/capability-atlas.json"),
                  "utf8"
                )
              ) as { readonly specCount: number };
              const atlasHtml = readFileSync(
                join(wtDir, "docs/artifacts/capability-atlas.html"),
                "utf8"
              );
              if (
                atlasJson.specCount !== expectedTotal ||
                !atlasHtml.includes(`${expectedTotal} Specs`)
              ) {
                return Promise.resolve({
                  error: `stale-atlas:json=${atlasJson.specCount}:html=${atlasHtml.trim()}`,
                  ok: false,
                });
              }
              return Promise.resolve({ ok: true });
            },
          });

          expect(specReport.cycle.rejected).toEqual([]);
          expect(specReport.cycle.merged.map((m) => m.branch)).toEqual([
            specBranch,
          ]);
          expect(git(repo, ["log", "-1", "--pretty=%s", "main"])).toBe(
            "chore: single-batch merge-queue regen"
          );
          const landedAtlas = JSON.parse(
            readFileSync(
              join(repo, "packages/examples/capability-atlas.json"),
              "utf8"
            )
          ) as { readonly specCount: number };
          expect(landedAtlas.specCount).toBe(expectedTotal);
          expect(
            readFileSync(
              join(repo, "docs/artifacts/capability-atlas.html"),
              "utf8"
            )
          ).toContain(`${expectedTotal} Specs`);

          // Unrelated single-batch merge does NOT run DEFAULT_MERGE_REGEN_CMD
          const unrelatedReport = await runGitSpeculativeMergeCycle({
            branches: [unrelatedBranch],
            dryRun: false,
            noDefaultValidate: true,
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
            validateWorktree: () => Promise.resolve({ ok: true }),
          });
          expect(unrelatedReport.cycle.merged.map((m) => m.branch)).toEqual([
            unrelatedBranch,
          ]);
          expect(git(repo, ["log", "-1", "--pretty=%s", "main"])).not.toBe(
            "chore: single-batch merge-queue regen"
          );
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
