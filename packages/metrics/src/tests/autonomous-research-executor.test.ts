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
import { cleanGitEnv } from "../git-env.ts";
import {
  executeAutonomousResearch,
  type ResearchWorktreeVerification,
  verifyResearchWorktree,
} from "../research-executor.ts";
import {
  buildAdversarialCriticPrompt,
  buildAutonomousResearchPrompt,
  buildResearchRepairPrompt,
  clampMaxRepairs,
  deriveCleanResearchSlug,
  deriveRunPrefix,
  evaluateResearchQualityGates,
  isSafeRunId,
  type ResearchQualityMetrics,
  researchGatePassedCore,
  shouldContinueRepair,
} from "../research-executor-kernel.ts";
import { parseRunnerArgs } from "../research-runner.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const wordArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const makePassingMetrics = (
  overrides: Partial<ResearchQualityMetrics> = {}
): ResearchQualityMetrics => ({
  candidateCount: 5,
  caveatCount: 3,
  closedObligations: 3,
  distinctPublishers: 3,
  explorerOk: true,
  invertedConcerns: 0,
  liveProbeCount: 5,
  openObligations: 0,
  policyPassed: true,
  probeContradictions: 0,
  probeProgramCount: 2,
  quotesOk: true,
  readmeUpdated: true,
  replayOk: true,
  reportBytes: 12_000,
  reportProseOk: true,
  siteArtifactsOk: true,
  sourceCount: 5,
  taxonomyUpdated: true,
  unansweredClaims: 0,
  unexaminedAdoptions: 0,
  unjudgedCandidates: 0,
  unquoted: 0,
  ...overrides,
});

const initTempGitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "lion-auto-res-test-"));
  const env = cleanGitEnv();
  spawnSync("git", ["init", "-b", "main"], { cwd: dir, env });
  spawnSync("git", ["config", "user.email", "test@lionlang.dev"], {
    cwd: dir,
    env,
  });
  spawnSync("git", ["config", "user.name", "Lion Test"], { cwd: dir, env });
  mkdirSync(join(dir, "research/runs"), { recursive: true });
  mkdirSync(join(dir, "research/sources"), { recursive: true });
  writeFileSync(
    join(dir, "research/inbox.json"),
    JSON.stringify(
      {
        items: [
          {
            addedAt: "2026-12-05T00:00:00.000Z",
            domain: "ai_agents_neurosymbolic",
            id: "inbox-test-1",
            level: "system",
            notes: "Focus on orchestration",
            title: "Antigravity Teamwork Docs",
            url: "https://antigravity.google/docs/teamwork/",
          },
        ],
        version: 1,
      },
      null,
      2
    ),
    "utf8"
  );
  spawnSync("git", ["add", "-A"], { cwd: dir, env });
  spawnSync("git", ["commit", "-m", "init"], { cwd: dir, env });
  return dir;
};

describe("Autonomous Research Executor & 12-Gate Quality Kernel", () => {
  it.prop(
    "kernel invariants hold universally across arbitrary scores, repair counts, slugs, and run IDs",
    {
      attempt: intBetween(-3, 10),
      crit: intBetween(0, 1),
      maxRep: intBetween(-5, 20),
      score: intBetween(0, 100),
      w1: wordArb,
      w2: wordArb,
    },
    ({ attempt, crit, maxRep, score, w1, w2 }) => {
      const clamped = clampMaxRepairs(maxRep);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(3);

      expect(shouldContinueRepair(attempt, maxRep, true)).toBe(false);
      if (attempt < 0 || attempt >= clamped) {
        expect(shouldContinueRepair(attempt, maxRep, false)).toBe(false);
      } else {
        expect(shouldContinueRepair(attempt, maxRep, false)).toBe(true);
      }

      const gateVerdict = researchGatePassedCore(crit, score);
      if (crit === 1 && score >= 85) {
        expect(gateVerdict).toBe(1);
      } else {
        expect(gateVerdict).toBe(0);
      }

      const slug = deriveCleanResearchSlug(
        `${w1} ${w2} Docs!`,
        `https://example.org/docs/${w1}/${w2}/`,
        `inbox-${w1}`
      );
      expect(slug.length).toBeGreaterThan(0);
      expect(slug.length).toBeLessThanOrEqual(36);
      expect(slug).not.toBe("main");
      expect(slug).not.toBe("master");
      expect(isSafeRunId(`20261205-${slug}`)).toBe(true);
      expect(isSafeRunId(`../${slug}`)).toBe(false);
      expect(isSafeRunId(`${slug}/evil`)).toBe(false);
      expect(isSafeRunId("main")).toBe(false);

      const prefix = deriveRunPrefix(slug);
      expect(prefix.length).toBeGreaterThanOrEqual(2);
      expect(prefix.length).toBeLessThanOrEqual(4);

      // Empty pre-replay metrics never vacuously pass any gate (including epistemic hygiene)
      const emptyCard = evaluateResearchQualityGates({
        candidateCount: 0,
        caveatCount: 0,
        closedObligations: 0,
        distinctPublishers: 0,
        explorerOk: false,
        invertedConcerns: 0,
        liveProbeCount: 0,
        openObligations: 0,
        policyPassed: false,
        probeContradictions: 0,
        probeProgramCount: 0,
        quotesOk: false,
        readmeUpdated: false,
        replayOk: false,
        reportBytes: 0,
        reportProseOk: false,
        siteArtifactsOk: false,
        sourceCount: 0,
        taxonomyUpdated: false,
        unansweredClaims: 0,
        unexaminedAdoptions: 0,
        unjudgedCandidates: 0,
        unquoted: 0,
      });
      expect(emptyCard.passed).toBe(false);
      expect(emptyCard.score).toBe(0);
      expect(emptyCard.passedCount).toBe(0);

      // Any single critical failure strictly fails closed regardless of remaining score
      const fullCard = evaluateResearchQualityGates(makePassingMetrics());
      expect(fullCard.passed).toBe(true);
      expect(fullCard.score).toBe(100);
      expect(fullCard.passedCount).toBe(12);

      for (const broken of [
        makePassingMetrics({ replayOk: false }),
        makePassingMetrics({ quotesOk: false }),
        makePassingMetrics({ unexaminedAdoptions: 1 }),
        makePassingMetrics({ unquoted: 1 }),
        makePassingMetrics({ probeContradictions: 1 }),
        makePassingMetrics({ closedObligations: 1 }),
        makePassingMetrics({ openObligations: 1 }),
        makePassingMetrics({ reportProseOk: false }),
        makePassingMetrics({ reportBytes: 500 }),
        makePassingMetrics({ explorerOk: false }),
        makePassingMetrics({ policyPassed: false }),
        makePassingMetrics({ liveProbeCount: 1 }),
      ]) {
        const badCard = evaluateResearchQualityGates(broken);
        expect(badCard.passed).toBe(false);
        expect(badCard.blockers.length).toBeGreaterThan(0);
      }

      // CLI parser accepts run command with autonomous flags
      const parsed = parseRunnerArgs([
        "run",
        "--lead-id",
        `inbox-${w1}`,
        "--runner",
        "agy",
        "--model",
        "gemini-4-neon-high",
        "--max-repairs",
        String(clamped),
      ]);
      expect(parsed.command).toBe("run");
      expect(parsed.leadId).toBe(`inbox-${w1}`);
      expect(parsed.maxRepairs).toBe(clamped);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect(
    "executes closed-loop repair + adversarial critic + HITL research/auto/* branch commit, ledger, explorer copy, and WIP fallback",
    () =>
      Effect.promise(async () => {
        const repoDir = initTempGitRepo();
        try {
          // 1. Refuse allowAutoMergeToMain = true fail-closed
          await expect(
            executeAutonomousResearch({
              allowAutoMergeToMain: true,
              dateCompact: "20261205",
              lead: {
                domain: "ai_agents_neurosymbolic",
                id: "inbox-test-1",
                level: "system",
                title: "Antigravity Teamwork Docs",
                url: "https://antigravity.google/docs/teamwork/",
              },
              repoRoot: repoDir,
            })
          ).rejects.toThrow("HITL safety violation");

          // 2. Successful repair + critic cycle on isolated branch
          const phases: string[] = [];
          let verifCalls = 0;
          const report = await executeAutonomousResearch({
            critic: true,
            dateCompact: "20261205",
            executeAgent: (ctx) => {
              phases.push(`${ctx.kind}:${ctx.attempt}`);
              const outDir = join(
                ctx.worktreeDir,
                "research/runs/antigravity-teamwork-docs"
              );
              mkdirSync(outDir, { recursive: true });
              writeFileSync(
                join(outDir, "report.md"),
                `# Report (${ctx.kind})\n${"x".repeat(4500)}\n`,
                "utf8"
              );
              return Promise.resolve({
                costUsd: 0.42,
                ok: true,
                tokens: 1500,
                turns: 4,
              });
            },
            lead: {
              domain: "ai_agents_neurosymbolic",
              id: "inbox-test-1",
              level: "system",
              notes: "Focus on orchestration",
              title: "Antigravity Teamwork Docs",
              url: "https://antigravity.google/docs/teamwork/",
            },
            maxRepairs: 2,
            repoRoot: repoDir,
            verifyWorktree: (): ResearchWorktreeVerification => {
              verifCalls += 1;
              // First check fails quotes gate -> triggers repair pass #1; repair passes -> triggers critic -> final pass!
              const metrics =
                verifCalls === 1
                  ? makePassingMetrics({ quotesOk: false })
                  : makePassingMetrics();
              return {
                diagnostics:
                  verifCalls === 1 ? "[check-quotes] 1 mismatch" : "",
                explorerHtml: "<html><body>Live Explorer</body></html>",
                metrics,
                reportMarkdown: "# Antigravity Teamwork Report\nVerified.",
                scorecard: evaluateResearchQualityGates(metrics),
              };
            },
          });

          expect(report.ok).toBe(true);
          expect(report.status).toBe("passed");
          expect(report.branchName).toBe(
            "research/auto/20261205-antigravity-teamwork-docs"
          );
          expect(report.repairAttempts).toBe(1);
          expect(report.criticApplied).toBe(true);
          expect(report.explorerAvailable).toBe(true);
          expect(report.scorecard.score).toBe(100);
          expect(phases).toEqual(["primary:0", "repair:1", "critic:1"]);

          // Persisted run JSON, explorer HTML, ledger, and updated inbox status
          expect(
            existsSync(
              join(repoDir, ".cache/research-runs", `${report.id}.json`)
            )
          ).toBe(true);
          expect(
            existsSync(
              join(
                repoDir,
                ".cache/research-runs",
                `${report.id}.explorer.html`
              )
            )
          ).toBe(true);
          expect(
            existsSync(join(repoDir, ".cache/research-runner/ledger.json"))
          ).toBe(true);

          const inboxAfter = JSON.parse(
            readFileSync(join(repoDir, "research/inbox.json"), "utf8")
          ) as {
            readonly items: readonly {
              readonly status?: string;
              readonly lastScore?: number;
            }[];
          };
          expect(inboxAfter.items[0]?.status).toBe("staged");
          expect(inboxAfter.items[0]?.lastScore).toBe(100);

          // Main branch untouched (HITL invariant)
          const mainFiles = spawnSync(
            "git",
            ["ls-tree", "-r", "--name-only", "main"],
            {
              cwd: repoDir,
              encoding: "utf8",
              env: cleanGitEnv(),
            }
          );
          expect(mainFiles.stdout).not.toContain(
            "antigravity-teamwork-docs/report.md"
          );

          // 3. Failing run saves WIP checkpoint without losing worktree edits
          const failedRep = await executeAutonomousResearch({
            critic: false,
            dateCompact: "20261205",
            executeAgent: (ctx) => {
              writeFileSync(
                join(ctx.worktreeDir, "research/partial.txt"),
                "wip",
                "utf8"
              );
              return Promise.resolve({
                costUsd: 0.1,
                ok: true,
                tokens: 300,
                turns: 1,
              });
            },
            lead: {
              domain: "pl_compilers",
              id: "inbox-fail-1",
              level: "system",
              title: "Broken Lead",
              url: "https://example.org/broken",
            },
            maxRepairs: 1,
            repoRoot: repoDir,
            verifyWorktree: (): ResearchWorktreeVerification => {
              const bad = makePassingMetrics({
                policyPassed: false,
                quotesOk: false,
              });
              return {
                diagnostics: "[policy] failed",
                explorerHtml: undefined,
                metrics: bad,
                reportMarkdown: "",
                scorecard: evaluateResearchQualityGates(bad),
              };
            },
          });
          expect(failedRep.ok).toBe(false);
          expect(failedRep.status).toBe("failed");
          expect(failedRep.wipSaved).toBe(true);
          expect(failedRep.repairAttempts).toBe(1);
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "verifyResearchWorktree and prompts enforce exact check-report.mjs (--facts) and build-explorer.mjs (model.json --page) CLI contracts",
    () =>
      Effect.promise(() => {
        const slug = "cli-contract-check";
        const prefix = "cc";
        const primaryPrompt = buildAutonomousResearchPrompt({
          branchName: `research/auto/20261205-${slug}`,
          dateCompact: "20261205",
          domain: "ai_agents_neurosymbolic",
          existingRunsPreview: "Existing research runs (1): duckdb",
          level: "system",
          notes: "",
          prefetchedExcerpt: "",
          prefix,
          slug,
          stepStamp: "20261205-120000",
          title: "CLI Contract Check",
          url: "https://example.org/spec",
        });
        const repairPrompt = buildResearchRepairPrompt(slug, prefix, 1, [], "");
        const criticPrompt = buildAdversarialCriticPrompt(
          slug,
          prefix,
          "https://example.org/spec",
          100,
          "sources=4"
        );
        for (const text of [primaryPrompt, repairPrompt, criticPrompt]) {
          expect(text).toContain(
            `build-explorer.mjs model.json --page runs/${slug}/page.json`
          );
          expect(text).not.toContain("build-explorer.mjs --plan");
          expect(text).toContain(
            `check-report.mjs --report research/runs/${slug}/report.md --facts research/model.json`
          );
        }

        const wtDir = mkdtempSync(join(tmpdir(), "lion-verif-contract-"));
        try {
          const scriptsDir = join(wtDir, "skills/lion-research/scripts");
          const runDir = join(wtDir, "research/runs", slug);
          mkdirSync(scriptsDir, { recursive: true });
          mkdirSync(runDir, { recursive: true });
          mkdirSync(join(wtDir, "research/probes/capabilities"), {
            recursive: true,
          });
          mkdirSync(join(wtDir, "research/probes", slug), { recursive: true });
          mkdirSync(join(wtDir, "research/frontier"), { recursive: true });

          writeFileSync(
            join(runDir, "report.md"),
            `# Synthetic Report\n${"Verified claim.\n".repeat(350)}`,
            "utf8"
          );
          writeFileSync(join(runDir, "page.json"), "{}", "utf8");
          writeFileSync(
            join(wtDir, "research/probes/capabilities", `${slug}.json`),
            JSON.stringify([{ id: "p1" }, { id: "p2" }, { id: "p3" }]),
            "utf8"
          );
          writeFileSync(
            join(wtDir, "research/probes", slug, "probe.json"),
            "[]",
            "utf8"
          );
          writeFileSync(
            join(wtDir, "research/README.md"),
            `Run: ${slug}\n`,
            "utf8"
          );
          writeFileSync(
            join(wtDir, "research/frontier/taxonomy.json"),
            `["${slug}"]\n`,
            "utf8"
          );

          // Strict mock scripts mirroring real skills/lion-research/scripts/ argument contracts
          writeFileSync(
            join(scriptsDir, "replay.mjs"),
            [
              'import { writeFileSync } from "node:fs";',
              'if (!process.argv.includes("--no-cache")) process.exit(2);',
              'writeFileSync("model.json", "{}");',
            ].join("\n"),
            "utf8"
          );
          writeFileSync(
            join(scriptsDir, "check-quotes.mjs"),
            "process.exit(0);\n",
            "utf8"
          );
          writeFileSync(
            join(scriptsDir, "check-report.mjs"),
            [
              "const args = process.argv.slice(2);",
              'const rIdx = args.indexOf("--report");',
              'const fIdx = args.indexOf("--facts");',
              "if (rIdx === -1 || !args[rIdx + 1] || fIdx === -1 || !args[fIdx + 1]) {",
              '  console.error("usage: check-report.mjs --report <path> --facts <model.json>");',
              "  process.exit(2);",
              "}",
            ].join("\n"),
            "utf8"
          );
          writeFileSync(
            join(scriptsDir, "build-explorer.mjs"),
            [
              'import { writeFileSync } from "node:fs";',
              'import { dirname, join } from "node:path";',
              "const args = process.argv.slice(2);",
              'if (args[0] !== "model.json" || args.includes("--plan")) {',
              '  console.error("usage: build-explorer.mjs <model.json> --page <page.json> --out <out.html>");',
              "  process.exit(2);",
              "}",
              'const pIdx = args.indexOf("--page");',
              'const oIdx = args.indexOf("--out");',
              "if (pIdx === -1 || !args[pIdx + 1] || oIdx === -1 || !args[oIdx + 1]) process.exit(2);",
              "const outPath = args[oIdx + 1];",
              'writeFileSync(outPath, "<html><body>Contract Explorer</body></html>");',
              'writeFileSync(join(dirname(outPath), "page-check.json"), "true");',
            ].join("\n"),
            "utf8"
          );

          const res = verifyResearchWorktree(wtDir, slug, prefix);
          expect(res.metrics.replayOk).toBe(true);
          expect(res.metrics.quotesOk).toBe(true);
          expect(res.metrics.reportProseOk).toBe(true);
          expect(res.metrics.explorerOk).toBe(true);
          expect(res.explorerHtml).toContain("Contract Explorer");
          expect(res.diagnostics).not.toContain("[check-report]");
          expect(res.diagnostics).not.toContain("[build-explorer]");
          expect(res.diagnostics).not.toContain("[page-check]");
        } finally {
          rmSync(wtDir, { force: true, recursive: true });
        }
        return Promise.resolve();
      })
  );
});
