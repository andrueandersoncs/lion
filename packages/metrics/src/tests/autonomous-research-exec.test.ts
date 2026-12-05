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
  buildAutonomousResearchPrompt,
  executeAutonomousResearchRun,
} from "../research-exec.ts";
import {
  clampResearchRepairs,
  classifyResearchRunOutcome,
  computeResearchCostCents,
  deriveRunPrefix,
  deriveSemanticLeadSlug,
  evaluateResearchQualityGate,
  resolveResearchModelDefault,
} from "../research-exec-kernel.ts";
import { parseRunnerArgs } from "../research-runner.ts";
import { assertBranchIsolatedSafety } from "../research-runner-kernel.ts";

const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 500 }))
);

const posIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 }))
);

const wordArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[A-Za-z][a-z]{2,8}$/))
);

const BUDGET_ERR_RE = /budget|circuit-breaker|paused/i;

describe("Autonomous research executor kernel and CLI", () => {
  it.prop(
    "clampResearchRepairs stays in [0, 3], computeResearchCostCents is always non-negative, and semantic slugs produce safe research/auto branches",
    {
      fallbackCents: posIntArb,
      org: wordArb,
      rawRepairs: intArb,
      repo: wordArb,
    },
    ({ fallbackCents, org, rawRepairs, repo }) => {
      const clamped = clampResearchRepairs(rawRepairs);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(3);
      expect(clampResearchRepairs(clamped)).toBe(clamped);

      expect(computeResearchCostCents(0, fallbackCents)).toBe(fallbackCents);
      expect(computeResearchCostCents(0.001, fallbackCents)).toBe(1);
      expect(computeResearchCostCents(2.5, fallbackCents)).toBe(250);
      expect(computeResearchCostCents(-5, 0)).toBe(0);

      const url = `https://github.com/${org}/${repo}`;
      const slugFromTitle = deriveSemanticLeadSlug(
        `${org}/${repo}`,
        url,
        "inbox-123456"
      );
      const slugFromUrl = deriveSemanticLeadSlug("", url, "inbox-123456");
      const expected = `${org.toLowerCase()}-${repo.toLowerCase()}`;
      expect(slugFromTitle).toBe(expected);
      expect(slugFromUrl).toBe(expected);
      expect(
        assertBranchIsolatedSafety(
          `research/auto/20261205-${slugFromTitle}`,
          false
        )
      ).toBe(true);

      const prefix = deriveRunPrefix(slugFromTitle);
      expect(prefix.length).toBeGreaterThanOrEqual(2);
      expect(prefix.length).toBeLessThanOrEqual(4);
      expect(prefix).toBe(
        `${org.toLowerCase().slice(0, 2)}${repo.toLowerCase().slice(0, 2)}`
      );
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "evaluateResearchQualityGate fails closed whenever any mechanical or depth criterion fails and classifyResearchRunOutcome requires zero missing gates for passed",
    {
      assumptions: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))
      ),
      candidates: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))
      ),
      closedOb: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
      ),
      formalProofs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
      ),
      liveProbes: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
      ),
      openOb: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
      ),
      policyOk: Schema.Boolean,
      pubs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
      ),
      quotesOk: Schema.Boolean,
      replayOk: Schema.Boolean,
      reportOk: Schema.Boolean,
      unexamined: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
      ),
      unrelatedMod: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
      ),
    },
    ({
      assumptions,
      candidates,
      closedOb,
      formalProofs,
      liveProbes,
      openOb,
      policyOk,
      pubs,
      quotesOk,
      replayOk,
      reportOk,
      unexamined,
      unrelatedMod,
    }) => {
      const missing = evaluateResearchQualityGate(
        replayOk,
        quotesOk,
        reportOk,
        policyOk,
        openOb,
        unexamined,
        0,
        0,
        0,
        unrelatedMod,
        candidates,
        closedOb,
        pubs,
        liveProbes,
        formalProofs,
        assumptions,
        true,
        true,
        true,
        true,
        true
      );
      const shouldPass =
        replayOk &&
        quotesOk &&
        reportOk &&
        policyOk &&
        openOb === 0 &&
        unexamined === 0 &&
        unrelatedMod === 0 &&
        candidates >= 3 &&
        closedOb >= 2 &&
        pubs >= 2 &&
        liveProbes >= 1 &&
        formalProofs >= 1 &&
        assumptions >= 2;
      expect(missing.length === 0).toBe(shouldPass);
      expect(missing.includes("unrelated_files_modified")).toBe(
        unrelatedMod > 0
      );
      expect(classifyResearchRunOutcome(missing.length, true, true)).toBe(
        shouldPass ? "passed" : "needs_review"
      );
      expect(classifyResearchRunOutcome(missing.length, false, false)).toBe(
        "failed"
      );
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "research-runner execute CLI parsing, prompt generation, dry-run, and charter budget gating work cleanly",
    {
      org: wordArb,
      repo: wordArb,
    },
    ({ org, repo }) => {
      const url = `https://github.com/${org}/${repo}`;
      const title = `${org}/${repo}`;
      const parsed = parseRunnerArgs([
        "execute",
        "--url",
        url,
        "--title",
        title,
        "--model",
        "gemini-4-neon-xhigh",
        "--max-repairs",
        "2",
        "--dry-run",
        "--json",
      ]);
      expect(parsed.command).toBe("execute");
      expect(parsed.url).toBe(url);
      expect(parsed.title).toBe(title);
      expect(parsed.model).toBe("gemini-4-neon-xhigh");
      expect(parsed.maxRepairs).toBe(2);
      expect(parsed.deepReview).toBe(true);
      expect(parsed.dryRun).toBe(true);
      expect(parsed.json).toBe(true);

      expect(resolveResearchModelDefault("agy", "")).toBe(
        "gemini-4-neon-xhigh"
      );
      expect(resolveResearchModelDefault("claude", "")).toBe("sonnet");
      expect(resolveResearchModelDefault("agy", "claude-opus-5-5-high")).toBe(
        "claude-opus-5-5-high"
      );

      const slug = deriveSemanticLeadSlug(title, url, "lead");
      const prefix = deriveRunPrefix(slug);
      const prompt = buildAutonomousResearchPrompt(
        {
          domain: "ai_agents_neurosymbolic",
          id: slug,
          level: "system",
          notes: "Check architecture vs Lion",
          title,
          url,
        },
        slug,
        prefix,
        "20261205-10000",
        "Existing model has 342 candidates."
      );
      expect(prompt).toContain(url);
      expect(prompt).toContain(`research/runs/${slug}/report.md`);
      expect(prompt).toContain(`research/probes/capabilities/${slug}.json`);
      expect(prompt).toContain(`research/probes/${prefix}-formal-proofs.json`);
      expect(prompt).toContain("Check architecture vs Lion");
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "executeAutonomousResearchRun enforces dry-run branch safety and charter daily spend caps fail-closed",
    {
      org: wordArb,
      repo: wordArb,
    },
    ({ org, repo }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-res-exec-"));
        try {
          mkdirSync(join(tmpDir, "research"), { recursive: true });
          writeFileSync(
            join(tmpDir, "research/charter.json"),
            JSON.stringify({
              allowAutoMergeToMain: false,
              budget: {
                circuitBreakerMinPromotions: 1,
                circuitBreakerWindow: 3,
                dailyMaxCents: 400,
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
          const url = `https://github.com/${org}/${repo}`;
          const dry = await executeAutonomousResearchRun({
            dateCompact: "20261205",
            dryRun: true,
            repoRoot: tmpDir,
            title: `${org}/${repo}`,
            url,
          });
          const expectedSlug = `${org.toLowerCase()}-${repo.toLowerCase()}`;
          expect(dry.slug).toBe(expectedSlug);
          expect(dry.branchName).toBe(`research/auto/20261205-${expectedSlug}`);
          expect(dry.phase).toBe("dry-run");
          expect(dry.model).toBe("gemini-4-neon-xhigh");

          // Exceed daily cap in ledger -> non-dry-run MUST fail closed!
          const ledgerPath = join(tmpDir, ".cache/research-runner/ledger.json");
          mkdirSync(join(tmpDir, ".cache/research-runner"), {
            recursive: true,
          });
          writeFileSync(
            ledgerPath,
            JSON.stringify({
              entries: [
                {
                  branchName: "research/auto/20261205-prior",
                  channel: "inbox",
                  costCents: 400,
                  dateCompact: "20261205",
                  domain: "ai_agents_neurosymbolic",
                  id: "prior",
                  level: "system",
                  outcome: "promote_to_deep_dive",
                  promoted: true,
                  weekKey: "2026-W49",
                },
              ],
              version: 1,
            }),
            "utf8"
          );
          await expect(
            executeAutonomousResearchRun({
              dateCompact: "20261205",
              dryRun: false,
              ledgerPath,
              repoRoot: tmpDir,
              title: `${org}/${repo}`,
              url,
            })
          ).rejects.toThrow(BUDGET_ERR_RE);
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "executeAutonomousResearchRun executes non-dry-run worktree lifecycle with custom cmd runner, persists run JSON, updates inbox status, and records ledger spend",
    {
      org: wordArb,
      repo: wordArb,
    },
    ({ org, repo }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-res-live-cmd-"));
        try {
          const env = cleanGitEnv();
          spawnSync("git", ["init", "-q", "-b", "main"], { cwd: tmpDir, env });
          spawnSync("git", ["config", "user.name", "Test Bot"], {
            cwd: tmpDir,
            env,
          });
          spawnSync("git", ["config", "user.email", "test@lionlang.dev"], {
            cwd: tmpDir,
            env,
          });
          mkdirSync(join(tmpDir, "research"), { recursive: true });
          writeFileSync(
            join(tmpDir, "research/charter.json"),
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
          const expectedSlug = `${org.toLowerCase()}-${repo.toLowerCase()}`;
          writeFileSync(
            join(tmpDir, "research/inbox.json"),
            JSON.stringify({
              items: [
                {
                  addedAt: "2026-12-05T00:00:00.000Z",
                  domain: "ai_agents_neurosymbolic",
                  id: expectedSlug,
                  level: "system",
                  notes: "Live cmd test",
                  status: "pending",
                  title: `${org}/${repo}`,
                  url: `https://github.com/${org}/${repo}`,
                },
              ],
              version: 1,
            }),
            "utf8"
          );
          spawnSync("git", ["add", "-A"], { cwd: tmpDir, env });
          spawnSync("git", ["commit", "-q", "-m", "init"], {
            cwd: tmpDir,
            env,
          });

          const rec = await executeAutonomousResearchRun({
            customCmd:
              'mkdir -p "research/runs/$LION_RESEARCH_SLUG" && echo "# Synthetic Verdict\\n\\nConcrete architecture study for $LION_RESEARCH_SLUG with verified notes." > "research/runs/$LION_RESEARCH_SLUG/report.md"',
            dateCompact: "20261205",
            deepReview: false,
            dryRun: false,
            leadId: expectedSlug,
            maxRepairs: 0,
            repoRoot: tmpDir,
            runner: "cmd",
          });

          expect(rec.slug).toBe(expectedSlug);
          expect(rec.branchName).toBe(`research/auto/20261205-${expectedSlug}`);
          expect(rec.phase).toBe("complete");
          expect(rec.costCents).toBe(400);
          expect(rec.headSha).toBeDefined();
          expect(rec.outcome).toBe("needs_review");
          expect(
            existsSync(
              join(tmpDir, `.cache/research-runs/${expectedSlug}.json`)
            )
          ).toBe(true);
          expect(
            existsSync(
              join(tmpDir, `.cache/research-runs/${expectedSlug}/report.md`)
            )
          ).toBe(true);
          expect(
            existsSync(join(tmpDir, ".cache/research-runner/ledger.json"))
          ).toBe(true);
          const inboxAfter = JSON.parse(
            readFileSync(join(tmpDir, "research/inbox.json"), "utf8")
          ) as { readonly items: readonly { readonly status?: string }[] };
          expect(inboxAfter.items[0]?.status).toBe("needs_review");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
