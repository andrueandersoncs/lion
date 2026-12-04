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
  runWorkerPool,
} from "../worker-cli.ts";
import {
  collectMissingProcedureDeliverables,
  computeWorkerAfi,
  extractBlogSlugsFromPaths,
  formatBlogLiveUrl,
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
    "parses --strict-procedure and 600s default timeout, and injects full Lion Procedure checklists into buildWorkerPrompt",
    {
      isResearch: Schema.Boolean,
      mag: magnitudeArb,
      slug: slugArb,
      strictProcedure: Schema.Boolean,
    },
    ({ isResearch, mag, slug, strictProcedure }) => {
      const argv = strictProcedure ? ["--strict-procedure"] : [];
      const parsed = parseWorkerArgs(argv);
      expect(parsed.printTimeout).toBe(DEFAULT_WORKER_PRINT_TIMEOUT);
      expect(parsed.strictProcedure).toBe(strictProcedure);
      expect(parsed.unknownFlags).toEqual([]);

      const taskId = isResearch ? `res-${slug}` : `task-${slug}`;
      const prompt = buildWorkerPrompt(
        taskId,
        `Implement ${slug}`,
        "worker-1",
        1,
        `worker/${taskId}-e1`,
        mag
      );
      expect(prompt).toContain(`Implement ${slug}`);
      expect(prompt).toContain("bun run project:prime --fast");
      const expectsFull = isFeatureMagnitude(mag) || isResearch;
      expect(prompt.includes("bun run history new-note")).toBe(expectsFull);
      expect(prompt.includes("docs-model/blog/<slug>.json")).toBe(expectsFull);
      expect(prompt.includes("policy/friction/<topic>.json")).toBe(expectsFull);
      expect(prompt.includes("research-runner roadmap")).toBe(isResearch);
    }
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

          // Pass 2 (epoch 2): include history note, docs-model/blog post, and property test -> succeeds & lands!
          const secondReport = await runWorkerPool({
            clockNowMs: 3000,
            concurrency: 1,
            drainMergeQueue: true,
            executeTask: ({ worktreeDir }) => {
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
              return Promise.resolve({ ok: true, turns: 3 });
            },
            once: true,
            repoRoot,
            storePath,
            strictProcedure: true,
            targetBranch: "main",
            ttlMs: 30_000,
            workerPrefix: `strict-${seed}`,
          });

          expect(secondReport.completed).toBe(1);
          expect(secondReport.failed).toBe(0);
          const secondOutcome = secondReport.outcomes[0];
          expect(secondOutcome?.ok).toBe(true);
          expect(secondOutcome?.epoch).toBe(2);
          expect(secondOutcome?.mergedQueued).toBe(true);
          expect(secondOutcome?.missingDeliverables).toEqual([]);
          expect(secondOutcome?.blogUrls).toEqual([
            `https://lionlang.dev/blog/${blogSlug}.html`,
          ]);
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
