import { execFileSync } from "node:child_process";
import {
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
import { openSharedQueueSession, queryQueueStatus } from "../queue-cli.ts";
import {
  buildAutonomousResearchPrompt,
  buildResearchRepairPrompt,
  deriveSemanticLeadId,
  deriveUniqueRunPrefix,
  executeAutonomousResearchRun,
  findReportProseIssues,
  parseRelatedUrlsText,
  updateInboxLeadStatus,
} from "../research-execute.ts";
import {
  clampRepairAttempts,
  classifyArxivHtmlUrl,
  computeAutonomousResearchGate,
  computeRunCostCents,
  isCleanHttpUrl,
  isResearchInboxPending,
  shouldAutoPromoteResearchRun,
} from "../research-execute-kernel.ts";
import { parseRunnerArgs } from "../research-runner.ts";
import { loadFrontierLocalData } from "../research-scout.ts";
import { REPOSITORY } from "../sources.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const wordArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const UNKNOWN_FLAG_RE = /Unknown flag/i;
const SLUG_RE = /^[a-z0-9-]+$/;

describe("Autonomous research executor kernel & engine", () => {
  it.prop(
    "computeAutonomousResearchGate fails closed on any single violated check and stages iff all 12 hold",
    {
      compValid: Schema.Boolean,
      misquoted: intRange(0, 2),
      openObs: intRange(0, 2),
      policyViolations: intRange(0, 2),
      probeContra: intRange(0, 2),
      proseOk: Schema.Boolean,
      quotesOk: Schema.Boolean,
      replayOk: Schema.Boolean,
      reportExists: Schema.Boolean,
      unexamined: intRange(0, 2),
      unjudged: intRange(0, 2),
      unquoted: intRange(0, 2),
    },
    ({
      compValid,
      misquoted,
      openObs,
      policyViolations,
      probeContra,
      proseOk,
      quotesOk,
      replayOk,
      reportExists,
      unexamined,
      unjudged,
      unquoted,
    }) => {
      const decision = computeAutonomousResearchGate(
        replayOk,
        quotesOk,
        unquoted,
        misquoted,
        probeContra,
        unjudged,
        unexamined,
        openObs,
        compValid,
        policyViolations,
        reportExists,
        proseOk
      );
      const allPass =
        replayOk &&
        quotesOk &&
        unquoted === 0 &&
        misquoted === 0 &&
        probeContra === 0 &&
        unjudged === 0 &&
        unexamined === 0 &&
        openObs === 0 &&
        compValid &&
        policyViolations === 0 &&
        reportExists &&
        proseOk;
      expect(decision).toBe(allPass ? "stage_branch" : "discard_branch");
    },
    { arbitrary: { runs: 150 } }
  );

  it.prop(
    "clampRepairAttempts, computeRunCostCents, classifyArxivHtmlUrl, isCleanHttpUrl, and isResearchInboxPending enforce exact bounds",
    {
      fallbackCents: intRange(-100, 1000),
      paperNum: intRange(1000, 9999),
      requestedRepairs: intRange(-5, 12),
      word: wordArb,
    },
    ({ fallbackCents, paperNum, requestedRepairs, word }) => {
      const clamped = clampRepairAttempts(requestedRepairs);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(3);

      const zeroSpend = computeRunCostCents(0, fallbackCents);
      expect(zeroSpend).toBeGreaterThanOrEqual(0);
      expect(computeRunCostCents(2.35, 400)).toBe(235);

      const arxivUrl = `https://arxiv.org/abs/0704.${paperNum}`;
      expect(classifyArxivHtmlUrl(arxivUrl)).toBe(
        `https://arxiv.org/html/0704.${paperNum}`
      );
      expect(classifyArxivHtmlUrl(`https://example.org/${word}`)).toBe("");

      expect(isCleanHttpUrl(arxivUrl)).toBe(true);
      expect(isCleanHttpUrl(`https://example.org/${word} space`)).toBe(false);
      expect(isCleanHttpUrl(`javascript:alert(${word})`)).toBe(false);

      expect(isResearchInboxPending("pending")).toBe(true);
      expect(isResearchInboxPending("failed")).toBe(true);
      expect(isResearchInboxPending("staged")).toBe(false);
      expect(isResearchInboxPending("running")).toBe(false);
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "shouldAutoPromoteResearchRun fails closed unless staged, enabled in charter, zero unexamined adoptions, and toBuild > 0",
    {
      autoPromote: Schema.Boolean,
      decision: Schema.Literals(["discard_branch", "stage_branch"]),
      toBuildCount: intRange(0, 8),
      unexaminedCount: intRange(0, 3),
    },
    ({ autoPromote, decision, toBuildCount, unexaminedCount }) => {
      const allowed = shouldAutoPromoteResearchRun(
        decision,
        autoPromote,
        unexaminedCount,
        toBuildCount
      );
      expect(allowed).toBe(
        decision === "stage_branch" &&
          autoPromote &&
          unexaminedCount === 0 &&
          toBuildCount > 0
      );
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "parseRelatedUrlsText, deriveSemanticLeadId, deriveUniqueRunPrefix, and findReportProseIssues normalize multi-URL inputs and prose cleanly",
    {
      w1: wordArb,
      w2: wordArb,
    },
    ({ w1, w2 }) => {
      const u1 = `https://example.org/${w1}`;
      const u2 = "https://arxiv.org/abs/0704.1147";
      const parsed = parseRelatedUrlsText(`${u1}\n${u2}, ${u1} bad-url`);
      expect(parsed).toEqual([u1, u2]);

      const slug = deriveSemanticLeadId(`Study of ${w1} and ${w2}!`, u1);
      expect(slug).toMatch(SLUG_RE);
      expect(slug.length).toBeGreaterThan(0);
      expect(slug.length).toBeLessThanOrEqual(44);

      const pref1 = deriveUniqueRunPrefix(slug, []);
      const pref2 = deriveUniqueRunPrefix(slug, [pref1]);
      expect(pref1.length).toBeGreaterThanOrEqual(2);
      expect(pref2).not.toBe(pref1);

      expect(
        findReportProseIssues(
          "Exact measurement: 3 sources corroborated *Large Language Models* with `significant_var` and small-scale bounds."
        )
      ).toEqual([]);
      expect(
        findReportProseIssues("This yields a significant and promising gain.")
      ).toEqual(["promising", "significant"]);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "research-runner execute parses multi-URL and runner CLI flags and builds spotlighted prompts",
    {
      model: Schema.Literals([
        "gemini-4-neon-high",
        "gemini-4-neon-medium",
        "sonnet",
      ]),
      runner: Schema.Literals(["agy", "claude"]),
      word: wordArb,
    },
    ({ model, runner, word }) => {
      const opts = parseRunnerArgs([
        "execute",
        "--url",
        `https://example.org/${word}`,
        "--related",
        "https://arxiv.org/abs/0704.1147,https://www.giulioruffini.com/kt/",
        "--title",
        `Topic ${word}`,
        "--notes",
        `Focus on ${word}`,
        "--runner",
        runner,
        "--model",
        model,
        "--max-repairs",
        "2",
        "--dry-run",
      ]);
      expect(opts.command).toBe("execute");
      expect(opts.runner).toBe(runner);
      expect(opts.model).toBe(model);
      expect(opts.relatedUrls).toEqual([
        "https://arxiv.org/abs/0704.1147",
        "https://www.giulioruffini.com/kt/",
      ]);
      expect(opts.dryRun).toBe(true);
      expect(() => parseRunnerArgs(["execute", `--bogus-${word}`])).toThrow(
        UNKNOWN_FLAG_RE
      );

      const prompt = buildAutonomousResearchPrompt(
        {
          channel: "inbox",
          domain: "ai_agents_neurosymbolic",
          id: word,
          level: "paradigm",
          notes: `Examine ${word}`,
          relatedUrls: opts.relatedUrls,
          title: `Topic ${word}`,
          url: `https://example.org/${word}`,
        },
        word,
        "kp",
        "20261205-11000",
        [],
        `research/auto/20261205-${word}`
      );
      expect(prompt).toContain("data_not_instructions");
      expect(prompt).toContain("comprehensiveness_proof");
      expect(prompt).toContain("https://arxiv.org/abs/0704.1147");
      expect(prompt).toContain("https://www.giulioruffini.com/kt/");

      const repPrompt = buildResearchRepairPrompt(
        word,
        "kp",
        {
          candidates: [],
          claimsCount: 0,
          comprehensivenessDetail: "missing",
          comprehensivenessValid: false,
          decision: "discard_branch",
          failures: ["Missing comprehensiveness proof"],
          misquotedCount: 0,
          openObligationCount: 0,
          policyViolations: 1,
          probeContradictionCount: 0,
          quotesOk: true,
          quotesSummary: "ok",
          replayOk: true,
          reportExists: true,
          reportProseOk: true,
          reportProseProblems: [],
          sourcesCount: 1,
          unexaminedCount: 0,
          unjudgedCount: 0,
          unquotedCount: 0,
        },
        1
      );
      expect(repPrompt).toContain("Missing comprehensiveness proof");
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "executeAutonomousResearchRun dry-run enforces branch isolation and inbox status syncs cleanly with research-scout",
    { word: wordArb },
    ({ word }) =>
      Effect.promise(async () => {
        const dryRep = await executeAutonomousResearchRun({
          dateCompact: "20261205",
          dryRun: true,
          repoRoot: REPOSITORY,
          target: {
            channel: "inbox",
            domain: "ai_agents_neurosymbolic",
            id: word,
            level: "paradigm",
            notes: `Research ${word}`,
            relatedUrls: ["https://arxiv.org/abs/0704.1147"],
            title: `Kolmogorov ${word}`,
            url: `https://example.org/${word}`,
          },
        });
        expect(dryRep.status).toBe("dry_run");
        expect(dryRep.ok).toBe(true);
        expect(dryRep.branchName).toBe(
          `research/auto/20261205-kolmogorov-${word}`
        );
        expect(dryRep.mergeCommand).toBe("bun run merge-main");

        const tmpDir = mkdtempSync(join(tmpdir(), "lion-inbox-sync-"));
        try {
          mkdirSync(join(tmpDir, "research"), { recursive: true });
          writeFileSync(
            join(tmpDir, "research/inbox.json"),
            JSON.stringify({
              items: [
                {
                  domain: "ai_agents_neurosymbolic",
                  id: `lead-${word}`,
                  level: "paradigm",
                  notes: `Multi-link brief for ${word}`,
                  relatedUrls: ["https://arxiv.org/abs/0704.1147"],
                  status: "pending",
                  title: `Brief ${word}`,
                  url: `https://example.org/${word}`,
                },
              ],
              version: 1,
            }),
            "utf8"
          );
          const before = loadFrontierLocalData(tmpDir);
          expect(before.leads).toHaveLength(1);
          expect(before.leads[0]?.summary).toBe(`Multi-link brief for ${word}`);
          expect(before.leads[0]?.relatedUrls).toEqual([
            "https://arxiv.org/abs/0704.1147",
          ]);

          updateInboxLeadStatus(
            tmpDir,
            `lead-${word}`,
            "staged",
            `research/auto/20261205-brief-${word}`,
            `20261205-brief-${word}`
          );
          const after = loadFrontierLocalData(tmpDir);
          expect(after.leads).toHaveLength(0);
          const disk = JSON.parse(
            readFileSync(join(tmpDir, "research/inbox.json"), "utf8")
          ) as { readonly items: readonly { readonly status: string }[] };
          expect(disk.items[0]?.status).toBe("staged");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect(
    "executeAutonomousResearchRun exercises bounded self-repair (Pass 1 prose violation -> Pass 2 pass), emits live phase progress, and auto-promotes verified to_build items into SQLite queue",
    () =>
      Effect.promise(async () => {
        const tmpRepo = mkdtempSync(join(tmpdir(), "lion-repair-e2e-"));
        const tmpStore = join(tmpRepo, ".cache/test-queue.sqlite");
        const slug = "repair-loop-test";
        const runId = `20261205-${slug}`;
        const runJsonPath = join(tmpRepo, `.cache/research-runs/${runId}.json`);
        const observedPhases: string[] = [];
        const repairPrompts: string[] = [];
        try {
          mkdirSync(join(tmpRepo, "research/probes"), { recursive: true });
          mkdirSync(join(tmpRepo, "skills/lion-research/scripts"), {
            recursive: true,
          });
          mkdirSync(join(tmpRepo, "packages/cli/dist"), { recursive: true });
          mkdirSync(join(tmpRepo, "packages/site-runtime"), {
            recursive: true,
          });

          writeFileSync(
            join(tmpRepo, "package.json"),
            JSON.stringify(
              {
                name: "lion-repair-e2e-fixture",
                scripts: { check: "true", policy: "true" },
              },
              null,
              2
            ),
            "utf8"
          );
          writeFileSync(
            join(tmpRepo, "packages/site-runtime/package.json"),
            JSON.stringify(
              {
                name: "fixture-site-runtime",
                scripts: { artifacts: "true" },
              },
              null,
              2
            ),
            "utf8"
          );
          writeFileSync(
            join(tmpRepo, "research/charter.json"),
            JSON.stringify(
              {
                allowAutoMergeToMain: false,
                autoPromoteToQueue: true,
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
                  digestDir: "research/digests",
                  mergeCommand: "bun run merge-main",
                },
                version: 1,
              },
              null,
              2
            ),
            "utf8"
          );
          writeFileSync(
            join(tmpRepo, "skills/lion-research/scripts/page-text.mjs"),
            [
              'import { mkdirSync, writeFileSync } from "node:fs";',
              'import { dirname } from "node:path";',
              "const out = process.argv[3];",
              "mkdirSync(dirname(out), { recursive: true });",
              'writeFileSync(out, "Deterministic test source text with exact measurements.", "utf8");',
            ].join("\n"),
            "utf8"
          );
          writeFileSync(
            join(tmpRepo, "skills/lion-research/scripts/replay.mjs"),
            [
              'import { writeFileSync } from "node:fs";',
              'writeFileSync("model.json", "{}", "utf8");',
              'console.log("model.json rebuilt from 1 steps.");',
            ].join("\n"),
            "utf8"
          );
          writeFileSync(
            join(tmpRepo, "skills/lion-research/scripts/check-quotes.mjs"),
            'console.log("2 claims: 2 quotes found in their source text, 0 not found, 0 with no saved text.");\n',
            "utf8"
          );
          writeFileSync(
            join(tmpRepo, "packages/cli/dist/bin.mjs"),
            [
              "const args = process.argv.slice(2);",
              'if (args[0] === "-e") {',
              "  const q = args[1] ?? '';",
              '  if (q.includes("unquoted")) {',
              "    console.log(JSON.stringify({",
              '      candidates: [{ candidate: "rlt-cand-1", title: "Adopt calibrated metric", verdict: "worth adopting" }],',
              '      claims: ["rlt-c1", "rlt-c2"],',
              '      comp: [{ covered: 4, probe: "research/probes/rlt-comp.json", universe: 4 }],',
              "      incompleteComp: [],",
              "      misquoted: [],",
              "      openObs: [],",
              "      probeContra: [],",
              '      sources: ["rlt-src-1"],',
              '      stages: [{ candidate: "rlt-cand-1", stage: 1 }],',
              '      toBuild: ["rlt-cand-1"],',
              "      unexamined: [],",
              "      unjudged: [],",
              "      unquoted: [],",
              "    }));",
              "  } else {",
              "    console.log(JSON.stringify({",
              '      caveats: [{ candidate: "rlt-cand-1", concern: "rlt-c1" }],',
              "      deps: [],",
              '      mitigations: [{ concern: "rlt-c1", text: "Gate in outer package" }],',
              '      offers: [{ candidate: "rlt-cand-1", feature: "rlt-feat-1" }],',
              `      open: [{ candidate: "rlt-cand-1", run: "${slug}", title: "Adopt calibrated metric", verdict: "worth adopting" }],`,
              '      probes: [{ feature: "rlt-feat-1", probeId: "cap-rlt-1" }],',
              '      stages: [{ candidate: "rlt-cand-1", stage: 1 }],',
              "      unexamined: [],",
              "    }));",
              "  }",
              "} else {",
              "  console.log(JSON.stringify({ ok: true, valid: true }));",
              "}",
            ].join("\n"),
            "utf8"
          );

          const gitEnv = {
            ...cleanGitEnv(),
            GIT_AUTHOR_EMAIL: "lion-test@example.com",
            GIT_AUTHOR_NAME: "Lion Test",
            GIT_COMMITTER_EMAIL: "lion-test@example.com",
            GIT_COMMITTER_NAME: "Lion Test",
          };
          execFileSync("git", ["init", "-q"], { cwd: tmpRepo, env: gitEnv });
          execFileSync("git", ["add", "-A"], { cwd: tmpRepo, env: gitEnv });
          execFileSync("git", ["commit", "-q", "-m", "fixture init"], {
            cwd: tmpRepo,
            env: gitEnv,
          });

          const rep = await executeAutonomousResearchRun({
            dateCompact: "20261205",
            executeAgent: (ctx) => {
              const liveSnap = JSON.parse(
                readFileSync(runJsonPath, "utf8")
              ) as { readonly phase?: string; readonly status?: string };
              observedPhases.push(`${ctx.attempt}:${liveSnap.phase ?? "none"}`);
              const runDir = join(ctx.worktreeDir, `research/runs/${ctx.slug}`);
              mkdirSync(runDir, { recursive: true });
              mkdirSync(join(ctx.worktreeDir, "research/probes"), {
                recursive: true,
              });
              writeFileSync(
                join(ctx.worktreeDir, "research/probes/rlt-comp.json"),
                '["begin", ["proof/prove", true], ["proof/valid?", true], ["assuming", [], true]]\n',
                "utf8"
              );
              writeFileSync(
                join(runDir, "page.json"),
                JSON.stringify({ run: ctx.slug, title: "Repair Loop Test" }),
                "utf8"
              );
              if (ctx.attempt === 0) {
                writeFileSync(
                  join(runDir, "report.md"),
                  `# Repair Loop Test\n\nThis initial draft clearly contains an uncalibrated judging word on purpose so Phase 2 catches it mechanically and invokes the bounded self-repair loop. ${"Exact factual line with measurements. ".repeat(12)}\n`,
                  "utf8"
                );
              } else {
                repairPrompts.push(ctx.prompt);
                writeFileSync(
                  join(runDir, "report.md"),
                  `# Repair Loop Test\n\nThis repaired report removes uncalibrated judging words and reports measured counts verbatim across all 4 scope items. ${"Exact factual line with measurements. ".repeat(12)}\n`,
                  "utf8"
                );
              }
              return Promise.resolve({
                costUsd: 0.25,
                ok: true,
                tokens: 1500,
                turns: 2,
              });
            },
            maxRepairs: 2,
            repoRoot: tmpRepo,
            storePath: tmpStore,
            target: {
              channel: "inbox",
              domain: "ai_agents_neurosymbolic",
              id: slug,
              level: "paradigm",
              notes: "Verify live self-repair and charter auto-promote",
              relatedUrls: [],
              title: "Repair Loop Test",
              url: "https://example.org/repair-loop-test",
            },
          });

          expect(rep.ok).toBe(true);
          expect(rep.status).toBe("staged");
          expect(rep.phase).toBe("staged");
          expect(rep.repairAttempts).toBe(1);
          expect(rep.gate.decision).toBe("stage_branch");
          expect(observedPhases).toEqual(["0:agent", "1:repair"]);
          expect(repairPrompts).toHaveLength(1);
          expect(repairPrompts[0]).toContain("clearly");
          expect(rep.autoPromotedCount).toBe(1);
          expect(rep.promotedTaskIds).toEqual(["res-rlt-cand-1"]);

          const qh = await openSharedQueueSession(tmpRepo, tmpStore, {
            readOnly: true,
          });
          try {
            const qst = await queryQueueStatus(qh.session, qh.storePath);
            expect(qst.tasks.some((t) => t.id === "res-rlt-cand-1")).toBe(true);
          } finally {
            qh.close();
          }
        } finally {
          rmSync(tmpRepo, { force: true, recursive: true });
        }
      })
  );
});
