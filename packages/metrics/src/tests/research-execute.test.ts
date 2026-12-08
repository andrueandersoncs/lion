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
  executeAutonomousResearchLead,
  parseRelatedUrlsText,
} from "../research-execute.ts";
import {
  evaluateResearchQualityGates,
  isCleanHttpUrl,
  selectResearchRunDecision,
  shouldAutoPromoteResearchRun,
} from "../research-quality-kernel.ts";
import { loadResearchCharter, parseRunnerArgs } from "../research-runner.ts";
import {
  isResearchBranchCoveredByTarget,
  selectResearchLandingPhase,
  shouldPruneMergedResearchBranch,
} from "../research-runner-kernel.ts";
import { resolveSharedResearchRunsDir } from "../research-self-review.ts";
import { REPOSITORY } from "../sources.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const wordArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const UNKNOWN_FLAG_RE = /Unknown flag/i;

describe("Autonomous research auto-promote, multi-URL synthesis, and self-repair", () => {
  it.prop(
    "isResearchBranchCoveredByTarget, shouldPruneMergedResearchBranch, selectResearchLandingPhase, and --no-auto-land enforce fail-closed auto-integration",
    {
      activeWt: Schema.Boolean,
      allAdded: Schema.Boolean,
      covered: Schema.Boolean,
      mergeQueued: Schema.Boolean,
      merged: Schema.Boolean,
      ok: Schema.Boolean,
      repBase: Schema.Boolean,
      repTarget: Schema.Boolean,
      safe: Schema.Boolean,
      w: wordArb,
    },
    ({
      activeWt,
      allAdded,
      covered,
      mergeQueued,
      merged,
      ok,
      repBase,
      repTarget,
      safe,
      w,
    }) => {
      expect(
        isResearchBranchCoveredByTarget(safe, repTarget, repBase, allAdded)
      ).toBe(safe && repTarget && !repBase && allAdded);
      expect(
        shouldPruneMergedResearchBranch(safe, activeWt, merged, covered)
      ).toBe(safe && !activeWt && (merged || covered));
      let expectedPhase: "merged" | "queued" | "retrying" | "staged" = "staged";
      if (!ok) {
        expectedPhase = "retrying";
      } else if (merged) {
        expectedPhase = "merged";
      } else if (mergeQueued) {
        expectedPhase = "queued";
      }
      expect(selectResearchLandingPhase(ok, merged, mergeQueued)).toBe(
        expectedPhase
      );
      expect(
        parseRunnerArgs(["execute", "--url", `https://example.org/${w}`])
          .autoLand
      ).toBe(true);
      expect(
        parseRunnerArgs([
          "execute",
          "--url",
          `https://example.org/${w}`,
          "--no-auto-land",
        ]).autoLand
      ).toBe(false);
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "shouldAutoPromoteResearchRun fails closed unless passedAll, charter autoPromoteToQueue, zeroUnexamined, and candidatesCount > 0",
    {
      autoPromote: Schema.Boolean,
      candidatesCount: intRange(0, 12),
      passedAll: Schema.Boolean,
      zeroUnexamined: Schema.Boolean,
    },
    ({ autoPromote, candidatesCount, passedAll, zeroUnexamined }) => {
      expect(
        shouldAutoPromoteResearchRun(
          passedAll,
          autoPromote,
          zeroUnexamined,
          candidatesCount
        )
      ).toBe(passedAll && autoPromote && zeroUnexamined && candidatesCount > 0);
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "isCleanHttpUrl, parseRelatedUrlsText, --related CLI parsing, and multi-URL prompt synthesis preserve companion links cleanly",
    {
      w1: wordArb,
      w2: wordArb,
    },
    ({ w1, w2 }) => {
      const u1 = `https://example.org/${w1}`;
      const u2 = "https://arxiv.org/abs/0704.1147";
      const u3 = "https://www.giulioruffini.com/kt/";
      expect(isCleanHttpUrl(u1)).toBe(true);
      expect(isCleanHttpUrl(`https://example.org/${w1} bad`)).toBe(false);
      expect(isCleanHttpUrl(`javascript:alert(${w2})`)).toBe(false);

      const parsed = parseRelatedUrlsText(`${u1}\n${u2}, ${u1} bad-url ${u3}`);
      expect(parsed).toEqual([u1, u2, u3]);

      const opts = parseRunnerArgs([
        "execute",
        "--url",
        u1,
        "--related",
        `${u2},${u3}`,
        "--notes",
        `Synthesize ${w1} and ${w2}`,
        "--dry-run",
      ]);
      expect(opts.command).toBe("execute");
      expect(opts.relatedUrls).toEqual([u2, u3]);
      expect(opts.dryRun).toBe(true);
      expect(() => parseRunnerArgs(["execute", `--bogus-${w1}`])).toThrow(
        UNKNOWN_FLAG_RE
      );

      const prompt = buildAutonomousResearchPrompt(
        {
          abstract: `Abstract for ${w1}`,
          arxivId: "",
          authors: "Research Author",
          categories: "",
          domain: "ai_agents_neurosymbolic",
          htmlUrl: "",
          level: "paradigm",
          publishedCompact: "20261205",
          slug: `study-${w1}`,
          title: `Study of ${w1}`,
          url: u1,
        },
        "st",
        "20261205",
        "Existing runs: none",
        ["research/sources/st-paper-abs.txt"],
        `Synthesize ${w1} and ${w2}`,
        "",
        [u2, u3]
      );
      expect(prompt).toContain("Companion Related URLs");
      expect(prompt).toContain(u2);
      expect(prompt).toContain(u3);
      expect(prompt).toContain("comprehensiveness_proof");

      const gate = evaluateResearchQualityGates({
        artifactsOk: true,
        corroboratedPublishersOk: true,
        formalProofPresent: true,
        hostProbePresent: true,
        liveCapProbesPresent: true,
        obligationsClosed: true,
        pageBuiltOk: true,
        policyOk: true,
        quotesOk: true,
        replayOk: true,
        reportSubstantive: true,
        zeroMisquoted: true,
        zeroUnexamined: true,
        zeroUnquoted: true,
      });
      expect(gate.passedAll).toBe(true);
      expect(selectResearchRunDecision(true, 12, 12, 0, 2)).toBe(
        "commit_staged"
      );
      expect(selectResearchRunDecision(false, 8, 6, 0, 2)).toBe("run_repair");
      expect(selectResearchRunDecision(false, 6, 6, 2, 2)).toBe(
        "rotate_retrying"
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect(
    "executeAutonomousResearchLead dry-run respects charter autoPromoteToQueue=true and branch isolation",
    () =>
      Effect.promise(async () => {
        const tmpLedgerDir = mkdtempSync(join(tmpdir(), "lion-res-dry-"));
        try {
          const charter = loadResearchCharter(REPOSITORY);
          expect(charter.schedule.branchPrefix).toBe("research/auto/");
          expect(charter.autoPromoteToQueue).toBe(true);
          const rep = await executeAutonomousResearchLead({
            charter,
            dateCompact: "20261205",
            domain: "ai_agents_neurosymbolic",
            dryRun: true,
            leadId: "lpkc-dry",
            ledgerPath: join(tmpLedgerDir, "ledger.json"),
            level: "paradigm",
            relatedUrls: [
              "https://arxiv.org/abs/0704.1147",
              "https://www.giulioruffini.com/kt/",
            ],
            repoRoot: REPOSITORY,
            title: "Kolmogorov Physics Dry Run",
            url: "https://ericelmoznino.github.io/blog/2026/11/27/laws-of-physics-and-kolmogorov-complexity/",
          });
          expect(rep.dryRun).toBe(true);
          expect(rep.ok).toBe(true);
          expect(rep.branchName).toBe(
            "research/auto/20261205-kolmogorov-physics-dry-run"
          );
        } finally {
          rmSync(tmpLedgerDir, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "executeAutonomousResearchLead runs live phase progress, self-repair pass on failed audit, and charter auto-promote into isolated SQLite Work Queue",
    () =>
      Effect.promise(async () => {
        const tmpRepo = mkdtempSync(join(tmpdir(), "lion-auto-promo-e2e-"));
        const tmpStore = join(tmpRepo, ".cache/test-queue.sqlite");
        const slug = "repair-auto-promo";
        const runId = `20261205-${slug}`;
        const runJsonPath = join(
          resolveSharedResearchRunsDir(tmpRepo, tmpStore),
          `${runId}.json`
        );
        const observedPhases: string[] = [];
        try {
          mkdirSync(join(tmpRepo, "research/probes"), { recursive: true });
          mkdirSync(join(tmpRepo, "research/runs"), { recursive: true });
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
                name: "lion-auto-promo-fixture",
                scripts: { policy: "true" },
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
            join(tmpRepo, "skills/lion-research/scripts/page-text.mjs"),
            'console.log("Primary source excerpt with measured benchmark data. ".repeat(10));\n',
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
            join(tmpRepo, "skills/lion-research/scripts/build-explorer.mjs"),
            [
              'import { mkdirSync, writeFileSync } from "node:fs";',
              'import { dirname } from "node:path";',
              'const outIdx = process.argv.indexOf("--out");',
              "const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : undefined;",
              "if (outPath) {",
              "  mkdirSync(dirname(outPath), { recursive: true });",
              '  writeFileSync(outPath, "<html><body>explorer</body></html>", "utf8");',
              "}",
            ].join("\n"),
            "utf8"
          );
          mkdirSync(join(tmpRepo, "node_modules/.bin"), { recursive: true });
          writeFileSync(
            join(tmpRepo, "node_modules/.bin/ultracite"),
            "#!/bin/sh\nexit 0\n",
            { encoding: "utf8", mode: 0o755 }
          );
          writeFileSync(
            join(tmpRepo, "packages/cli/dist/bin.mjs"),
            [
              "const args = process.argv.slice(2);",
              'if (args[0] === "-e") {',
              '  const q = args[1] ?? "";',
              '  if (q.includes("unquoted")) {',
              "    console.log(JSON.stringify({",
              '      candidates: ["rap-cand-1", "rap-cand-2", "rap-cand-3"],',
              '      closedObs: ["rap-ob-1", "rap-ob-2"],',
              '      extPubs: ["Pub A", "Pub B", "Pub C"],',
              "      inverted: [],",
              "      misquoted: [],",
              "      openObs: [],",
              "      probeContra: [],",
              "      unexamined: [],",
              "      unjudged: [],",
              "      unquoted: [],",
              "      unreadClaims: [],",
              "    }));",
              "  } else {",
              "    console.log(JSON.stringify({",
              '      caveats: [{ candidate: "rap-cand-1", concern: "rap-c1" }],',
              "      deps: [],",
              '      mitigations: [{ concern: "rap-c1", text: "Gate in metrics" }],',
              '      offers: [{ candidate: "rap-cand-1", feature: "rap-feat-1" }],',
              `      open: [{ candidate: "rap-cand-1", run: "${slug}", title: "Adopt verified rule", verdict: "worth adopting" }],`,
              '      probes: [{ feature: "rap-feat-1", probeId: "cap-rap-1" }],',
              '      stages: [{ candidate: "rap-cand-1", stage: 1 }],',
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

          const charter = loadResearchCharter(REPOSITORY);
          const rep = await executeAutonomousResearchLead({
            charter,
            dateCompact: "20261205",
            domain: "ai_agents_neurosymbolic",
            executeAgent: (ctx) => {
              const live = JSON.parse(readFileSync(runJsonPath, "utf8")) as {
                readonly phase?: string;
              };
              observedPhases.push(
                `${ctx.isRepair ? "repair" : "pass1"}:${live.phase ?? "none"}`
              );
              const runDir = join(ctx.worktreeDir, `research/runs/${ctx.slug}`);
              mkdirSync(runDir, { recursive: true });
              mkdirSync(join(ctx.worktreeDir, "research/probes/capabilities"), {
                recursive: true,
              });
              mkdirSync(join(ctx.worktreeDir, `research/probes/${ctx.slug}`), {
                recursive: true,
              });
              writeFileSync(
                join(ctx.worktreeDir, `research/probes/${ctx.slug}/run.mjs`),
                'console.log("host audit");\n',
                "utf8"
              );
              writeFileSync(
                join(
                  ctx.worktreeDir,
                  `research/probes/${ctx.prefix}-formal-proofs.json`
                ),
                '["begin", ["proof/prove", true], ["proof/valid?", true]]\n',
                "utf8"
              );
              writeFileSync(
                join(
                  ctx.worktreeDir,
                  `research/probes/capabilities/${ctx.slug}.json`
                ),
                JSON.stringify([
                  {
                    feature: "rap-feat-1",
                    id: "cap-rap-1",
                    program: false,
                    run: ctx.slug,
                  },
                  {
                    feature: "rap-feat-2",
                    id: "cap-rap-2",
                    program: false,
                    run: ctx.slug,
                  },
                  {
                    feature: "rap-feat-3",
                    id: "cap-rap-3",
                    program: true,
                    run: ctx.slug,
                  },
                ]),
                "utf8"
              );
              writeFileSync(
                join(runDir, "page.json"),
                JSON.stringify({ run: ctx.slug, title: "Repair Auto Promo" }),
                "utf8"
              );
              if (ctx.isRepair) {
                writeFileSync(
                  join(runDir, "report.md"),
                  `# Repair Auto Promo\n\n## Verdict\n\nAdopt calibrated metric in @lionlang/metrics with 0 core LOC.\n\n## Caveats\n\nExplicit tradeoff and gate recorded.\n\n## Formal Proof Obligations\n\nAll obligations closed.\n\n## Assumptions Tested\n\nOverturned assumption documented.\n\n## Sources\n\n3 independent publishers verified.\n\n${"Measured architectural evidence and formal bounds across 3 independent publishers. ".repeat(55)}\n`,
                  "utf8"
                );
              } else {
                // Pass 1 omits substantive report (>= 3500 bytes) to trigger self-repair
                writeFileSync(
                  join(runDir, "report.md"),
                  "# Short draft\n",
                  "utf8"
                );
              }
              return Promise.resolve({
                costUsd: 0.25,
                finalText: "done",
                ok: true,
                tokens: 2000,
                turns: 3,
              });
            },
            leadId: slug,
            level: "paradigm",
            relatedUrls: ["https://arxiv.org/abs/0704.1147"],
            repoRoot: tmpRepo,
            storePath: tmpStore,
            title: "Repair Auto Promo",
            url: "https://example.org/repair-auto-promo",
          });

          expect(rep.ok).toBe(true);
          expect(rep.merged).toBe(true);
          expect(rep.branchDeleted).toBe(true);
          expect(rep.phase).toBe("merged");
          expect(rep.mergedSha?.length).toBeGreaterThanOrEqual(7);
          expect(rep.repairAttempted).toBe(true);
          expect(observedPhases).toEqual(["pass1:agent", "repair:repair"]);
          expect(rep.autoPromotedCount).toBe(1);
          expect(rep.promotedTaskIds).toEqual(["res-rap-cand-1"]);

          // Integrated report landed directly onto the target branch and temporary research/auto/* branch was deleted.
          const landedReport = readFileSync(
            join(tmpRepo, `research/runs/${slug}/report.md`),
            "utf8"
          );
          expect(landedReport).toContain("Repair Auto Promo");
          let branchStillExists = true;
          try {
            execFileSync(
              "git",
              [
                "rev-parse",
                "--verify",
                "--quiet",
                `refs/heads/${rep.branchName}`,
              ],
              { cwd: tmpRepo, env: gitEnv }
            );
          } catch {
            branchStillExists = false;
          }
          expect(branchStillExists).toBe(false);

          const qh = await openSharedQueueSession(tmpRepo, tmpStore, {
            readOnly: true,
          });
          try {
            const qst = await queryQueueStatus(qh.session, qh.storePath);
            expect(qst.tasks.some((t) => t.id === "res-rap-cand-1")).toBe(true);
            expect(
              qst.mergeItems.some(
                (m) => m.branch === rep.branchName && m.status === "merged"
              )
            ).toBe(true);
          } finally {
            qh.close();
          }
        } finally {
          rmSync(tmpRepo, { force: true, recursive: true });
        }
      })
  );
});
