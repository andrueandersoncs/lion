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
import { parseWorkerArgs } from "../../worker.ts";
import { cleanGitEnv } from "../git-env.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { enqueueWorkTask, queryRows } from "../work-queue.ts";
import {
  buildWorkerPrompt,
  DEFAULT_WORKER_PRINT_TIMEOUT,
  DEFAULT_WORKER_VALIDATE_CMD,
  parsePorcelainZPaths,
  runWorkerPool,
} from "../worker-cli.ts";
import { extractFollowupTasks } from "../worker-followups.ts";
import {
  canEnqueueReconcile,
  clampMaxFollowups,
  collectMissingProcedureDeliverables,
  collectMissingProcedureDeliverablesForKind,
  computeWorkerAfi,
  extractBlogSlugsFromPaths,
  formatBlogLiveUrl,
  inferTaskKind,
  isFeatureMagnitude,
} from "../worker-procedure-kernel.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugPattern = /^[a-z]{3,10}$/;
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(slugPattern))
);

const magnitudeArb = Schema.Literals(["XS", "S", "M", "L", "P-N"]);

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
  return (res.stdout ?? "").trim();
};

describe("worker full Lion Procedure kernel, prompt, telemetry, and strict gating", () => {
  it.prop(
    "verifies magnitude partitioning, non-negative AFI, blog slug/URL extraction, and missing deliverable computation",
    {
      e: intBetween(-3, 8),
      hasBlog: Schema.Boolean,
      hasNote: Schema.Boolean,
      hasTest: Schema.Boolean,
      isResearch: Schema.Boolean,
      l: intBetween(-3, 8),
      mag: magnitudeArb,
      p: intBetween(-3, 8),
      qba: Schema.Boolean,
      slug: slugArb,
    },
    ({ e, hasBlog, hasNote, hasTest, isResearch, l, mag, p, qba, slug }) => {
      const featureMag = mag === "M" || mag === "L" || mag === "P-N";
      expect(isFeatureMagnitude(mag)).toBe(featureMag);

      const afi = computeWorkerAfi(e, p, l, qba);
      const expectedAfi =
        Math.max(0, e) + Math.max(0, p) + Math.max(0, l) + (qba ? 0 : 1);
      expect(afi).toBe(expectedAfi);
      expect(afi).toBeGreaterThanOrEqual(qba ? 0 : 1);

      const url = formatBlogLiveUrl(slug);
      expect(url).toBe(`https://lionlang.dev/blog/${slug}.html`);

      const slugs = extractBlogSlugsFromPaths([
        `docs-model/blog/${slug}.json`,
        `docs/blog/${slug}.html`,
        "docs-model/blog/.json",
        "packages/metrics/src/worker-cli.ts",
      ]);
      expect(slugs).toEqual([slug]);

      const missing = collectMissingProcedureDeliverables(
        mag,
        isResearch,
        hasNote,
        hasBlog,
        hasTest
      );
      if (featureMag || isResearch) {
        expect(missing.includes("history-note")).toBe(!hasNote);
        expect(missing.includes("blog-post")).toBe(!hasBlog);
        expect(missing.includes("property-tests")).toBe(!hasTest);
      } else {
        expect(missing).toEqual([]);
      }
    }
  );

  it.prop(
    "classifies fix-ceiling-* tasks as refactor so ceiling-split tasks omit blog-post requirements while preserving history-note and property-tests checks",
    {
      hasBlog: Schema.Boolean,
      hasNote: Schema.Boolean,
      hasTest: Schema.Boolean,
      mag: magnitudeArb,
      slug: slugArb,
    },
    ({ hasBlog, hasNote, hasTest, mag, slug }) => {
      const ceilingTaskId = `fix-ceiling-${slug}-ts`;
      const ceilingTitle = `Proactively split packages/metrics/src/${slug}.ts (760/770 lines, 98.7% ceiling) into cohesive helper module`;
      expect(inferTaskKind(ceilingTaskId, ceilingTitle)).toBe("refactor");

      const featureTaskId = `res-${slug}`;
      const featureTitle = `[metrics] Add ${slug} capability`;
      expect(inferTaskKind(featureTaskId, featureTitle)).toBe("feature");

      const featureMag = isFeatureMagnitude(mag);
      const ceilingMissing = collectMissingProcedureDeliverablesForKind(
        mag,
        false,
        inferTaskKind(ceilingTaskId, ceilingTitle),
        hasNote,
        hasBlog,
        hasTest
      );
      expect(ceilingMissing.includes("blog-post")).toBe(false);
      if (featureMag) {
        expect(ceilingMissing.includes("history-note")).toBe(!hasNote);
        expect(ceilingMissing.includes("property-tests")).toBe(!hasTest);
      } else {
        expect(ceilingMissing).toEqual([]);
      }

      const featureMissing = collectMissingProcedureDeliverablesForKind(
        mag,
        true,
        inferTaskKind(featureTaskId, featureTitle),
        hasNote,
        hasBlog,
        hasTest
      );
      expect(featureMissing.includes("blog-post")).toBe(!hasBlog);

      const strictPrompt = buildWorkerPrompt(
        ceilingTaskId,
        ceilingTitle,
        "worker-1",
        1,
        `worker/${ceilingTaskId}-e1`,
        mag,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        true
      );
      expect(strictPrompt).not.toContain("docs-model/blog/<slug>.json");
      if (featureMag) {
        expect(strictPrompt).toContain("`docs-model/` updates if user-facing.");
      }
    }
  );

  it.prop(
    "parses --strict-procedure and unlimited 0s default timeout, preserves dotfiles in parsePorcelainZPaths, and injects full Lion Procedure + resume context into buildWorkerPrompt",
    {
      isResearch: Schema.Boolean,
      mag: magnitudeArb,
      mergedCleanly: Schema.Boolean,
      slug: slugArb,
      strictProcedure: Schema.Boolean,
    },
    ({ isResearch, mag, mergedCleanly, slug, strictProcedure }) => {
      const argv = strictProcedure ? ["--strict-procedure"] : [];
      const parsed = parseWorkerArgs(argv);
      expect(DEFAULT_WORKER_PRINT_TIMEOUT).toBe("0s");
      expect(parsed.printTimeout).toBe("0s");
      expect(parsed.strictProcedure).toBe(strictProcedure);
      expect(parsed.unknownFlags).toEqual([]);

      // Porcelain -z parser preserves leading dots on dotfiles and skips rename source tokens
      const rawZ = ` M .${slug}rc\0?? .lion/${slug}.json\0R  src/${slug}-new.ts\0src/${slug}-old.ts\0A  nested/${slug}.ts\0`;
      expect(parsePorcelainZPaths(rawZ)).toEqual([
        `.${slug}rc`,
        `.lion/${slug}.json`,
        `src/${slug}-new.ts`,
        `nested/${slug}.ts`,
      ]);

      const taskId = isResearch ? `res-${slug}` : `task-${slug}`;
      const prompt = buildWorkerPrompt(
        taskId,
        `Implement ${slug}`,
        "worker-1",
        2,
        `worker/${taskId}-e2`,
        mag,
        {
          branch: `worker/${taskId}-e1`,
          changedFiles: [`.${slug}rc`, `src/${slug}.ts`],
          mergedCleanly,
          missingDeliverables: ["blog-post"],
        },
        undefined,
        undefined,
        undefined,
        undefined,
        strictProcedure
      );
      expect(prompt).toContain(`Implement ${slug}`);
      expect(prompt).toContain(`worker/${taskId}-e1`);
      if (mergedCleanly) {
        expect(prompt).toContain("already merged");
      } else {
        expect(prompt).toContain("conflicted with base");
      }
      const expectsFull =
        strictProcedure && (isFeatureMagnitude(mag) || isResearch);
      expect(prompt.includes("Strict Procedure deliverables")).toBe(
        expectsFull
      );
      expect(prompt.includes("Fast code-and-tests workflow:")).toBe(
        !strictProcedure
      );
      expect(prompt).toContain("bun run typecheck");
      if (!strictProcedure) {
        expect(prompt).toContain(DEFAULT_WORKER_VALIDATE_CMD);
      }
    }
  );

  it.prop(
    "clampMaxFollowups, canEnqueueReconcile, and extractFollowupTasks enforce strict bounds, dedup, and parent exclusion",
    {
      attempt: intBetween(-3, 6),
      limit: intBetween(-3, 8),
      maxAtt: intBetween(-2, 6),
      slug: slugArb,
    },
    ({ attempt, limit, maxAtt, slug }) => {
      const clamped = clampMaxFollowups(limit);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(3);

      const allowed = canEnqueueReconcile(attempt, maxAtt);
      const expectedAllowed =
        attempt >= 1 && (maxAtt <= 0 || attempt <= maxAtt);
      expect(allowed).toBe(expectedAllowed);

      const parentId = `self-${slug}`;
      const sampleOutput = [
        `Done with ${slug}.`,
        `- FOLLOWUP: self-${slug} | M | Should skip parent self reference`,
        `FOLLOWUP: alpha-${slug} | S | First real follow-up for ${slug}`,
        `* FOLLOWUP: alpha-${slug} | M | Duplicate slug must be ignored`,
        `1. FOLLOWUP: beta-${slug} | M | Second real follow-up for ${slug}`,
        `FOLLOWUP: gamma-${slug} | L | Third real follow-up for ${slug}`,
        `FOLLOWUP: delta-${slug} | S | Fourth follow-up must be capped`,
      ].join("\n");
      expect(
        extractFollowupTasks(sampleOutput, `followup-self-${slug}`, limit)
      ).toEqual([]);
      const extracted = extractFollowupTasks(sampleOutput, parentId, limit);
      expect(extracted.length).toBe(Math.min(3, Math.max(0, limit)));
      expect(extracted.some((f) => f.id === `followup-${parentId}`)).toBe(
        false
      );
      if (clamped >= 1) {
        expect(extracted[0]?.id).toBe(`followup-alpha-${slug}`);
        expect(extracted[0]?.magnitude).toBe("S");
      }
      if (clamped >= 3) {
        expect(extracted.map((f) => f.id)).toEqual([
          `followup-alpha-${slug}`,
          `followup-beta-${slug}`,
          `followup-gamma-${slug}`,
        ]);
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "enforces --strict-procedure fail-closed gating, persists .cache/worker-runs reports, logs work/telemetry + friction, and extracts live blog URLs",
    { seed: slugArb },
    ({ seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-worker-proc-"));
        const repoRoot = join(tmp, "repo");
        const storePath = join(tmp, "shared.sqlite");
        const taskId = `res-${seed}`;
        const blogSlug = `launch-${seed}`;
        try {
          git(tmp, ["init", "-b", "main", repoRoot]);
          git(repoRoot, ["config", "user.email", "worker@lion.dev"]);
          git(repoRoot, ["config", "user.name", "Lion Worker"]);
          writeFileSync(join(repoRoot, "README.md"), "base\n", "utf8");
          git(repoRoot, ["add", "README.md"]);
          git(repoRoot, ["commit", "-m", "init"]);

          const setup = await openSharedQueueSession(repoRoot, storePath);
          try {
            await enqueueWorkTask(setup.session, {
              createdAtMs: 1000,
              id: taskId,
              magnitude: "M",
              title: `[moldable-ux] Implement ${seed} (caveats: 1, live probes: 1)`,
            });
          } finally {
            setup.close();
          }

          // Pass 1 (epoch 1): omit history note, blog post, and test file -> strictProcedure MUST fail closed
          // AND MUST preserve partial edits (including a dotfile) as a wip(worker) checkpoint commit!
          const baseSha = git(repoRoot, ["rev-parse", "HEAD"]);
          const firstReport = await runWorkerPool({
            clockNowMs: 2000,
            concurrency: 1,
            drainMergeQueue: false,
            executeTask: ({ worktreeDir }) => {
              writeFileSync(
                join(worktreeDir, `${seed}.txt`),
                "partial work only\n",
                "utf8"
              );
              writeFileSync(
                join(worktreeDir, `.${seed}-wip`),
                "dotfile preserved\n",
                "utf8"
              );
              return Promise.resolve({ ok: true, turns: 2 });
            },
            once: true,
            repoRoot,
            storePath,
            strictProcedure: true,
            targetBranch: "main",
            ttlMs: 30_000,
            workerPrefix: `strict-${seed}`,
          });

          expect(firstReport.completed).toBe(0);
          expect(firstReport.failed).toBe(1);
          const firstOutcome = firstReport.outcomes[0];
          expect(firstOutcome?.ok).toBe(false);
          expect(firstOutcome?.mergedQueued).toBe(false);
          expect(firstOutcome?.wipSaved).toBe(true);
          expect(firstOutcome?.headSha).toBeDefined();
          expect(firstOutcome?.headSha).not.toBe(baseSha);
          expect(firstOutcome?.error).toBe(
            "procedure-missing:history-note,blog-post,property-tests"
          );
          expect(firstOutcome?.missingDeliverables).toEqual([
            "history-note",
            "blog-post",
            "property-tests",
          ]);
          expect(firstOutcome?.reportPath).toBeDefined();
          expect(
            firstOutcome?.reportPath
              ? existsSync(firstOutcome.reportPath)
              : false
          ).toBe(true);
          const firstSavedReport = JSON.parse(
            readFileSync(firstOutcome?.reportPath ?? "", "utf8")
          ) as {
            readonly changedFiles: readonly string[];
            readonly wipSaved: boolean;
          };
          expect(firstSavedReport.wipSaved).toBe(true);
          expect(firstSavedReport.changedFiles).toContain(`.${seed}-wip`);
          expect(firstSavedReport.changedFiles).toContain(`${seed}.txt`);

          // Pass 2 (epoch 2): MUST auto-resume epoch-1 WIP files in worktree, add remaining deliverables, and land!
          let sawPriorTxt = false;
          let sawPriorDotfile = false;
          const secondReport = await runWorkerPool({
            clockNowMs: 3000,
            concurrency: 1,
            drainMergeQueue: true,
            executeTask: ({ worktreeDir }) => {
              sawPriorTxt = existsSync(join(worktreeDir, `${seed}.txt`));
              sawPriorDotfile = existsSync(join(worktreeDir, `.${seed}-wip`));
              mkdirSync(join(worktreeDir, "history/notes"), {
                recursive: true,
              });
              mkdirSync(join(worktreeDir, "docs-model/blog"), {
                recursive: true,
              });
              mkdirSync(join(worktreeDir, "packages/metrics/src/tests"), {
                recursive: true,
              });
              writeFileSync(
                join(worktreeDir, `history/notes/${seed}.json`),
                "{}\n",
                "utf8"
              );
              writeFileSync(
                join(worktreeDir, `docs-model/blog/${blogSlug}.json`),
                "[]\n",
                "utf8"
              );
              writeFileSync(
                join(worktreeDir, `packages/metrics/src/tests/${seed}.test.ts`),
                "export {};\n",
                "utf8"
              );
              return Promise.resolve({
                finalText: [
                  `Completed ${seed}.`,
                  `FOLLOWUP: ${taskId} | M | Should skip parent self task`,
                  `FOLLOWUP: clean-${seed} | S | Follow-up cleanup for ${seed}`,
                  `FOLLOWUP: clean-${seed} | M | Duplicate follow-up skipped`,
                  `FOLLOWUP: harden-${seed} | M | Follow-up hardening for ${seed}`,
                ].join("\n"),
                ok: true,
                turns: 3,
              });
            },
            once: true,
            repoRoot,
            storePath,
            strictProcedure: true,
            targetBranch: "main",
            ttlMs: 30_000,
            workerPrefix: `strict-${seed}`,
          });

          expect(sawPriorTxt).toBe(true);
          expect(sawPriorDotfile).toBe(true);
          expect(secondReport.completed).toBe(1);
          expect(secondReport.failed).toBe(0);
          const secondOutcome = secondReport.outcomes[0];
          expect(secondOutcome?.ok).toBe(true);
          expect(secondOutcome?.epoch).toBe(2);
          expect(secondOutcome?.resumedFromBranch).toBe(`worker/${taskId}-e1`);
          expect(secondOutcome?.mergedQueued).toBe(true);
          expect(secondOutcome?.missingDeliverables).toEqual([]);
          expect(secondOutcome?.blogUrls).toEqual([
            `https://lionlang.dev/blog/${blogSlug}.html`,
          ]);
          expect(secondOutcome?.enqueuedFollowups).toEqual([
            `followup-clean-${seed}`,
            `followup-harden-${seed}`,
          ]);
          expect(existsSync(join(repoRoot, `${seed}.txt`))).toBe(true);
          expect(existsSync(join(repoRoot, `.${seed}-wip`))).toBe(true);
          expect(secondOutcome?.reportPath).toBeDefined();
          const savedReport = JSON.parse(
            readFileSync(secondOutcome?.reportPath ?? "", "utf8")
          ) as {
            readonly blogUrls: readonly string[];
            readonly ok: boolean;
          };
          expect(savedReport.ok).toBe(true);
          expect(savedReport.blogUrls).toEqual([
            `https://lionlang.dev/blog/${blogSlug}.html`,
          ]);

          // Verify SQLite WAL persisted BOTH work/telemetry runs and the epoch-1 procedure-missing friction event
          const check = await openSharedQueueSession(repoRoot, storePath);
          try {
            const telemetryRows = await queryRows(check.session, [
              "query",
              [
                "work/telemetry",
                "?run_id",
                "?agent",
                "?mag",
                "?turns",
                "?tokens",
                "?cost",
                "?afi",
                "?hfi",
                "?passed",
              ],
            ]);
            expect(telemetryRows.length).toBe(2);
            expect(
              telemetryRows.some(
                (r) => r.run_id === `${taskId}-e1` && r.passed === false
              )
            ).toBe(true);
            expect(
              telemetryRows.some(
                (r) => r.run_id === `${taskId}-e2` && r.passed === true
              )
            ).toBe(true);

            const frictionRows = await queryRows(check.session, [
              "query",
              [
                "work/friction_event",
                "?id",
                "?agent",
                "?source",
                "?category",
                "?summary",
                "?turn",
              ],
            ]);
            expect(
              frictionRows.some((r) => r.category === "procedure-missing")
            ).toBe(true);

            const taskRows = await queryRows(check.session, [
              "query",
              ["work/task", "?id", "?title", "?mag", "?status", "?_ts"],
            ]);
            expect(
              taskRows.some(
                (r) =>
                  r.id === `followup-clean-${seed}` &&
                  r.status === "open" &&
                  r.mag === "S"
              )
            ).toBe(true);
            expect(
              taskRows.some(
                (r) =>
                  r.id === `followup-harden-${seed}` &&
                  r.status === "open" &&
                  r.mag === "M"
              )
            ).toBe(true);
          } finally {
            check.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
