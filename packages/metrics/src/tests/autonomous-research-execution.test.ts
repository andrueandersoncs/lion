import { execFileSync } from "node:child_process";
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
import { isAllowedOpsAction } from "../ops-kernel.ts";
import { findLambdaIfMissingReturns } from "../policy/spec-lambda-return.ts";
import {
  buildAutonomousResearchPrompt,
  buildRepairPrompt,
  executeAutonomousResearchRun,
  readPersistedResearchRuns,
} from "../research-deep-dive.ts";
import {
  clampMaxRepairRounds,
  computeResearchQualityScore,
  deriveCleanRunSlug,
  deriveShortPrefix,
  evaluateResearchQualityGate,
  formatResearchRunId,
  type ResearchQualityMetrics,
  shouldRunRepairRound,
} from "../research-quality-kernel.ts";
import { parseRunnerArgs } from "../research-runner.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugWordArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

const makeGoldMetrics = (
  overrides: Partial<ResearchQualityMetrics> = {}
): ResearchQualityMetrics => ({
  assumptionsTested: 3,
  candidatesWeighed: 4,
  closedObligations: 3,
  comprehensivenessProofValid: true,
  docsSynced: true,
  explorerOk: true,
  incompleteComprehensivenessCount: 0,
  independentPublishers: 3,
  invertedConcernCount: 0,
  liveCapabilityProbes: 3,
  misquotedCount: 0,
  openObligationsCount: 0,
  policyOk: true,
  probeContradictionCount: 0,
  quoteCount: 18,
  quotesOk: true,
  replayOk: true,
  reportProseOk: true,
  unexaminedAdoptionCount: 0,
  unmappedClaimsCount: 0,
  unquotedCount: 0,
  unreadCount: 0,
  ...overrides,
});

describe("Autonomous deep-dive research quality kernel and executor", () => {
  it.prop(
    "research-quality-kernel clamps repairs, enforces fail-closed gate, bounds score in [0, 100], and derives safe slugs",
    {
      badCount: intBetween(1, 5),
      maxRounds: intBetween(-5, 10),
      round: intBetween(-2, 6),
      wordA: slugWordArb,
      wordB: slugWordArb,
    },
    ({ badCount, maxRounds, round, wordA, wordB }) => {
      const clamped = clampMaxRepairRounds(maxRounds);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(3);
      expect(shouldRunRepairRound(true, round, maxRounds)).toBe(false);
      if (round >= 3 || round < 0) {
        expect(shouldRunRepairRound(false, round, maxRounds)).toBe(false);
      }

      const slug = deriveCleanRunSlug(
        `${wordA} ${wordB}!`,
        `https://www.${wordA}.dev/docs`,
        "inbox-999"
      );
      expect(slug).toMatch(SAFE_SLUG_RE);
      expect(slug).not.toBe("main");
      expect(slug).not.toBe("master");
      expect(slug.length).toBeLessThanOrEqual(36);

      const urlSlug = deriveCleanRunSlug(
        `https://www.${wordA}.dev/`,
        `https://www.${wordA}.dev/`,
        "inbox-999"
      );
      expect(urlSlug).toBe(wordA);

      const prefix = deriveShortPrefix(slug);
      expect(prefix.length).toBeGreaterThanOrEqual(1);
      expect(prefix.length).toBeLessThanOrEqual(5);
      expect(formatResearchRunId("20261205", slug)).toBe(`20261205-${slug}`);

      const gold = makeGoldMetrics();
      expect(evaluateResearchQualityGate(gold)).toBe(true);
      expect(computeResearchQualityScore(gold)).toBe(100);

      const defects: readonly Partial<ResearchQualityMetrics>[] = [
        { replayOk: false },
        { quotesOk: false },
        { quoteCount: 4 },
        { unquotedCount: badCount },
        { misquotedCount: badCount },
        { unreadCount: badCount },
        { openObligationsCount: badCount },
        { probeContradictionCount: badCount },
        { unexaminedAdoptionCount: badCount },
        { incompleteComprehensivenessCount: badCount },
        { invertedConcernCount: badCount },
        { unmappedClaimsCount: badCount },
        { reportProseOk: false },
        { explorerOk: false },
        { policyOk: false },
        { comprehensivenessProofValid: false },
        { docsSynced: false },
        { independentPublishers: 1 },
        { closedObligations: 1 },
        { assumptionsTested: 1 },
        { liveCapabilityProbes: 0 },
        { candidatesWeighed: 1 },
      ];
      for (const patch of defects) {
        const broken = makeGoldMetrics(patch);
        expect(evaluateResearchQualityGate(broken)).toBe(false);
        const s = computeResearchQualityScore(broken);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThan(100);
      }

      const parsed = parseRunnerArgs([
        "run",
        "--lead-id",
        wordA,
        "--runner",
        "agy",
        "--model",
        "gemini-4-neon-high",
        "--max-repairs",
        String(clamped),
        "--dry-run",
      ]);
      expect(parsed.command).toBe("run");
      expect(parsed.leadId).toBe(wordA);
      expect(parsed.maxRepairs).toBe(clamped);
      expect(parsed.dryRun).toBe(true);

      const parsedVerify = parseRunnerArgs([
        "verify",
        "--branch",
        `research/auto/20261205-${wordA}`,
        "--max-repairs",
        String(clamped),
      ]);
      expect(parsedVerify.command).toBe("verify");
      expect(parsedVerify.branchName).toBe(`research/auto/20261205-${wordA}`);
      expect(parsedVerify.maxRepairs).toBe(clamped);

      const repairTxt = buildRepairPrompt(slug, prefix, 0, {
        candidates: [],
        comprehensivenessProbePath: undefined,
        failures: ["unquoted numbers > 0 (1)"],
        metrics: gold,
        pagePath: `research/runs/${slug}/page.json`,
        passed: false,
        reportPath: `research/runs/${slug}/report.md`,
        reportPreview: "",
        score: 90,
      });
      expect(repairTxt).toContain(
        "NEVER modify unrelated historical research runs"
      );
      expect(repairTxt).toContain(`prefix \`${prefix}-\``);
      expect(isAllowedOpsAction("verify-research-branch")).toBe(true);

      const badLambdaAst = [
        "lambda",
        [["k", "string"]],
        ["if", ["=", "k", ["quote", wordA]], ["quote", wordA], ["array/make"]],
      ];
      expect(findLambdaIfMissingReturns(badLambdaAst).length).toBe(1);
      const goodLambdaAst = [
        "lambda",
        [["k", "string"]],
        [
          "block",
          [
            "if",
            ["=", "k", ["quote", wordA]],
            ["return", ["quote", wordA]],
            ["return", ["array/make"]],
          ],
        ],
      ];
      expect(findLambdaIfMissingReturns(goodLambdaAst).length).toBe(0);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "executeAutonomousResearchRun isolates research/auto/* branches, runs bounded reflexion repair rounds, saves WIP checkpoints on failure, and persists scorecards",
    {
      maxRepairs: intBetween(0, 2),
      word: slugWordArb,
    },
    ({ maxRepairs, word }) =>
      Effect.promise(async () => {
        const tmpRepo = mkdtempSync(join(tmpdir(), "lion-auto-res-test-"));
        const gitEnv = cleanGitEnv();
        try {
          execFileSync("git", ["init", "-b", "main"], {
            cwd: tmpRepo,
            env: gitEnv,
          });
          execFileSync("git", ["config", "user.email", "test@lion.local"], {
            cwd: tmpRepo,
            env: gitEnv,
          });
          execFileSync("git", ["config", "user.name", "Lion Test"], {
            cwd: tmpRepo,
            env: gitEnv,
          });
          mkdirSync(join(tmpRepo, "research"), { recursive: true });
          writeFileSync(
            join(tmpRepo, "research/charter.json"),
            JSON.stringify({
              allowAutoMergeToMain: false,
              budget: {
                circuitBreakerMinPromotions: 1,
                circuitBreakerWindow: 3,
                dailyMaxCents: 1200,
                perRunMaxCents: 400,
                tier1TriageCostCents: 10,
                tier2DeepDiveCostCents: 400,
                weeklyMaxCents: 10_000,
              },
              schedule: {
                branchPrefix: "research/auto/",
                mergeCommand: "bun run merge-main",
              },
            }),
            "utf8"
          );
          execFileSync("git", ["add", "-A"], { cwd: tmpRepo, env: gitEnv });
          execFileSync("git", ["commit", "-m", "init"], {
            cwd: tmpRepo,
            env: gitEnv,
          });

          const roundsSeen: number[] = [];
          const report = await executeAutonomousResearchRun({
            dateCompact: "20261205",
            executeTask: ({ round, worktreeDir }) => {
              roundsSeen.push(round);
              writeFileSync(
                join(worktreeDir, `research/draft-round-${round}.txt`),
                `partial work round ${round}\n`,
                "utf8"
              );
              return Promise.resolve({
                costUsd: 0.25,
                ok: true,
                tokens: 1000,
                turns: 2,
              });
            },
            lead: {
              channel: "inbox",
              domain: "applied_verticals",
              id: `inbox-${word}`,
              isInbox: true,
              level: "system",
              notes: "Evaluate architecture and Lion integration",
              title: word,
              url: `https://www.${word}.dev/`,
            },
            maxRepairRounds: maxRepairs,
            repoRoot: tmpRepo,
            runner: "cmd",
          });

          // Initial round 0 + exact bounded repair rounds (1..maxRepairs)
          expect(roundsSeen).toHaveLength(maxRepairs + 1);
          expect(report.repairRoundsUsed).toBe(maxRepairs);
          expect(report.branch).toBe(`research/auto/20261205-${word}`);
          expect(report.ok).toBe(false);
          expect(report.wipSaved).toBe(true);
          expect(report.verification.passed).toBe(false);
          expect(report.verification.failures.length).toBeGreaterThan(0);

          // Main branch untouched (HITL invariant), WIP checkpoint saved on isolated branch
          const mainLog = execFileSync("git", ["log", "--oneline", "main"], {
            cwd: tmpRepo,
            encoding: "utf8",
            env: gitEnv,
          });
          expect(mainLog.trim().split("\n")).toHaveLength(1);
          const branchLog = execFileSync(
            "git",
            ["log", "--oneline", report.branch],
            { cwd: tmpRepo, encoding: "utf8", env: gitEnv }
          );
          expect(branchLog).toContain(`wip(research): ${word}`);

          // Scorecard persisted cleanly for Mission Control
          const persisted = readPersistedResearchRuns(tmpRepo);
          expect(persisted).toHaveLength(1);
          expect(persisted[0]?.runId).toBe(report.runId);
          expect(
            existsSync(join(tmpRepo, ".cache/research-worktrees", report.runId))
          ).toBe(false);

          // Prompt builders embed untrusted-data boundary & exact failure list
          const prompt = buildAutonomousResearchPrompt({
            branch: report.branch,
            dateCompact: "20261205",
            lead: {
              domain: "applied_verticals",
              id: word,
              level: "system",
              notes: "Check AsyncAPI",
              title: word,
              url: `https://www.${word}.dev/`,
            },
            ontologySummary: "Existing research runs (1): autofit",
            prefetchedExcerpt: "Sample web text",
            prefetchedSourceRelPath: `research/sources/${word}-home.txt`,
            prefix: word.slice(0, 4),
            slug: word,
          });
          expect(prompt).toContain("BEGIN UNTRUSTED_WEB_DATA nonce=");
          expect(prompt).toContain("comprehensiveness_proof");

          const repair = buildRepairPrompt(
            word,
            word.slice(0, 4),
            0,
            report.verification
          );
          expect(repair).toContain("Reflexion Repair Round 1");
          expect(repair).toContain(report.verification.failures[0] ?? "");

          // Ledger updated atomically
          expect(
            readFileSync(
              join(tmpRepo, ".cache/research-runner/ledger.json"),
              "utf8"
            )
          ).toContain(report.runId);
        } finally {
          rmSync(tmpRepo, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
