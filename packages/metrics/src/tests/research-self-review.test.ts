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
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  collectOpsSnapshot,
  type OpsSnapshot,
  readResearchExplorerHtml,
} from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  readMergedResearchInboxRecords,
  updateInboxLeadStatus,
} from "../research-execute-helpers.ts";
import {
  promoteRoadmapCandidatesToQueue,
  type ResearchRoadmapReport,
} from "../research-promote.ts";
import {
  computeJaccardPermille,
  isSemanticallyDuplicateTask,
} from "../research-promote-kernel.ts";
import {
  evaluateResearchSelfReviewVerdict,
  selectResearchSelfReviewDecision,
  shouldAutoPromoteAfterReview,
} from "../research-quality-kernel.ts";
import { parseRunnerArgs } from "../research-runner.ts";
import {
  buildAdversarialReviewPrompt,
  countSharedTokens,
  finalizeLandedResearchBranch,
  parseResearchSelfReviewFile,
  resolveSharedResearchRunsDir,
  summarizeQueueForSelfReview,
  tokenizeTaskTitle,
} from "../research-self-review.ts";
import { REPOSITORY } from "../sources.ts";
import { enqueueWorkTask } from "../work-queue.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{4,10}$/))
);

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const runGit = (cwd: string, args: readonly string[]) => {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...cleanGitEnv(),
      GIT_AUTHOR_EMAIL: "test@lionlang.dev",
      GIT_AUTHOR_NAME: "Lion Test",
      GIT_COMMITTER_EMAIL: "test@lionlang.dev",
      GIT_COMMITTER_NAME: "Lion Test",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${res.stderr || res.stdout}`
    );
  }
  return res.stdout.trim();
};

const makePassingReviewJson = (depthScore: number, model: string) => ({
  blockingFindings: [] as string[],
  checkedAxes: {
    caveatsExamined: true,
    formalProofNonTrivial: true,
    hostAuditSharpness: true,
    primarySourceDepth: true,
    queueDeduplicated: true,
  },
  depthScore,
  improvementsApplied: [
    "Deepened source quotes and checked work queue overlap",
  ],
  reviewerModel: model,
  summary:
    "Verified primary sources, non-trivial proofs, and zero queue duplicates.",
  verdict: "approved",
});

describe("Autonomous Research Fail-Closed Self-Review, Semantic Dedup & Auto-Landing", () => {
  it.prop(
    "verified self-review and Jaccard dedup kernels enforce fail-closed approval and exact overlap bounds",
    {
      blockers: intBetween(0, 5),
      depth: intBetween(-10, 120),
      gatesOk: Schema.Boolean,
      leftCount: intBetween(0, 12),
      rightCount: intBetween(0, 12),
      sharedCount: intBetween(0, 12),
      slug: slugArb,
    },
    ({
      blockers,
      depth,
      gatesOk,
      leftCount,
      rightCount,
      sharedCount,
      slug,
    }) => {
      const approved = evaluateResearchSelfReviewVerdict(
        "approved",
        blockers,
        gatesOk,
        depth
      );
      expect(approved).toBe(blockers === 0 && gatesOk && depth >= 70);
      expect(
        evaluateResearchSelfReviewVerdict("needs_revision", 0, true, 95)
      ).toBe(false);
      expect(evaluateResearchSelfReviewVerdict("rejected", 0, true, 95)).toBe(
        false
      );

      expect(selectResearchSelfReviewDecision(true, true, false, 0, 2)).toBe(
        "auto_land_and_queue"
      );
      expect(selectResearchSelfReviewDecision(true, false, true, 0, 2)).toBe(
        "run_revision"
      );
      expect(selectResearchSelfReviewDecision(true, false, false, 2, 2)).toBe(
        "rotate_retrying"
      );
      expect(selectResearchSelfReviewDecision(false, true, false, 2, 2)).toBe(
        "rotate_retrying"
      );

      expect(shouldAutoPromoteAfterReview(true, true, false, true, 3)).toBe(
        false
      );
      expect(shouldAutoPromoteAfterReview(true, true, true, true, 3)).toBe(
        true
      );
      expect(shouldAutoPromoteAfterReview(true, true, true, false, 3)).toBe(
        false
      );

      const boundedShared = Math.min(sharedCount, leftCount, rightCount);
      const union = leftCount + rightCount - boundedShared;
      const jaccard = computeJaccardPermille(boundedShared, union);
      expect(jaccard).toBeGreaterThanOrEqual(0);
      expect(jaccard).toBeLessThanOrEqual(1000);
      expect(
        isSemanticallyDuplicateTask(boundedShared, leftCount, rightCount, 720)
      ).toBe(boundedShared >= 3 && union > 0 && jaccard >= 720);

      // Default CLI flag: deepReview is ON unless --no-deep-review is passed, and accepts --reviewer-model
      const defParsed = parseRunnerArgs([
        "execute",
        "--url",
        `https://example.org/${slug}`,
      ]);
      expect(defParsed.deepReview).toBe(true);
      expect(defParsed.reviewerModel).toBeUndefined();

      const revParsed = parseRunnerArgs([
        "execute",
        "--url",
        `https://example.org/${slug}`,
        "--reviewer-model",
        "claude-opus-4-6",
      ]);
      expect(revParsed.deepReview).toBe(true);
      expect(revParsed.reviewerModel).toBe("claude-opus-4-6");

      const noRevParsed = parseRunnerArgs([
        "execute",
        "--url",
        `https://example.org/${slug}`,
        "--no-deep-review",
      ]);
      expect(noRevParsed.deepReview).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "parseResearchSelfReviewFile fails closed on missing, malformed, incomplete-axis, low-depth, or blocking review.json and approves valid files",
    {
      depth: intBetween(70, 100),
      lowDepth: intBetween(0, 69),
      slug: slugArb,
    },
    ({ depth, lowDepth, slug }) => {
      const tmp = mkdtempSync(join(tmpdir(), "lion-self-review-parse-"));
      try {
        const runDir = join(tmp, "research/runs", slug);
        mkdirSync(runDir, { recursive: true });
        const revPath = join(runDir, "review.json");

        // 1. Missing file fails closed
        const missing = parseResearchSelfReviewFile(
          tmp,
          slug,
          true,
          "reviewer-a"
        );
        expect(missing.approved).toBe(false);
        expect(missing.valid).toBe(false);
        expect(missing.parseError).toBe("missing-review-json");

        // 2. Malformed JSON fails closed
        writeFileSync(revPath, "{not-valid-json", "utf8");
        const bad = parseResearchSelfReviewFile(tmp, slug, true, "reviewer-a");
        expect(bad.approved).toBe(false);
        expect(bad.valid).toBe(false);

        // 3. Low depthScore (< 70) fails closed even if verdict == approved
        writeFileSync(
          revPath,
          JSON.stringify(makePassingReviewJson(lowDepth, "reviewer-a")),
          "utf8"
        );
        const low = parseResearchSelfReviewFile(tmp, slug, true, "reviewer-a");
        expect(low.approved).toBe(false);

        // 4. Missing one required axis fails closed
        const missingAxis = makePassingReviewJson(depth, "reviewer-a");
        writeFileSync(
          revPath,
          JSON.stringify({
            ...missingAxis,
            checkedAxes: {
              ...missingAxis.checkedAxes,
              queueDeduplicated: false,
            },
          }),
          "utf8"
        );
        const axFail = parseResearchSelfReviewFile(
          tmp,
          slug,
          true,
          "reviewer-a"
        );
        expect(axFail.approved).toBe(false);
        expect(axFail.blockingFindings.length).toBeGreaterThan(0);

        // 5. Blocking findings fail closed even when verdict says approved
        writeFileSync(
          revPath,
          JSON.stringify({
            ...makePassingReviewJson(depth, "reviewer-a"),
            blockingFindings: ["Tautological theorem in probe"],
          }),
          "utf8"
        );
        const blkFail = parseResearchSelfReviewFile(
          tmp,
          slug,
          true,
          "reviewer-a"
        );
        expect(blkFail.approved).toBe(false);

        // 6. Valid review.json passes iff gatesPassedAll is true
        writeFileSync(
          revPath,
          JSON.stringify(makePassingReviewJson(depth, "reviewer-b")),
          "utf8"
        );
        const gateFail = parseResearchSelfReviewFile(
          tmp,
          slug,
          false,
          "reviewer-a"
        );
        expect(gateFail.approved).toBe(false);

        const ok = parseResearchSelfReviewFile(tmp, slug, true, "reviewer-a");
        expect(ok.approved).toBe(true);
        expect(ok.valid).toBe(true);
        expect(ok.depthScore).toBe(depth);
        expect(ok.reviewerModel).toBe("reviewer-b");

        // Prompt embeds queue context + prior blockers + mandatory review.json contract
        const prompt = buildAdversarialReviewPrompt(
          {
            domain: "pl_compilers",
            level: "system",
            slug,
            title: `Study ${slug}`,
            url: `https://example.org/${slug}`,
          },
          slug.slice(0, 3),
          "- [open] res-existing: Content-addressed spec cache",
          ["Tighten proof/smt assertion"]
        );
        expect(prompt).toContain("review.json");
        expect(prompt).toContain("res-existing");
        expect(prompt).toContain("Tighten proof/smt assertion");
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "promoteRoadmapCandidatesToQueue semantically deduplicates near-duplicate titles as skipped_duplicate while enqueuing distinct candidates",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-res-sem-dedup-"));
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          // Verify token overlap matches the real-world duplicate collision pattern
          const leftToks = tokenizeTaskTitle(
            `content-addressed-spec-early-cutoff-cache ${slug} content addressed spec early cutoff build cache`
          );
          const rightToks = tokenizeTaskTitle(
            `content-addressed-spec-extractor-cache ${slug} content addressed spec early cutoff build cache`
          );
          const shared = countSharedTokens(leftToks, rightToks);
          expect(
            isSemanticallyDuplicateTask(
              shared,
              leftToks.size,
              rightToks.size,
              720
            )
          ).toBe(true);

          // Build a deterministic preloaded roadmap fixture so this test exercises
          // promoteRoadmapCandidatesToQueue semantic dedup, runId filtering, and live
          // enqueue without replaying the 212-step live research model.
          const runId = `run-${slug}`;
          const dupCandidateId = `bayesian-posterior-abstain-${slug}`;
          const dupTitle =
            "Bayesian posterior calibration gate for autonomous tool abstention";
          const distinctCandidateId = `incremental-prolly-diff-${slug}`;
          const distinctTitle =
            "Incremental prolly tree structural diff index for journal snapshots";
          const otherRunCandidateId = `other-run-candidate-${slug}`;
          const roadmap: ResearchRoadmapReport = {
            items: [
              {
                blockedByCandidates: [],
                candidateId: dupCandidateId,
                caveats: ["calibration-drift"],
                isUnexamined: false,
                liveProbeIds: ["probe-calibration-1"],
                magnitude: "M",
                mitigations: ["Recalibrate thresholds on holdout slices"],
                runId,
                stage: 1,
                taskId: `res-${dupCandidateId}`,
                title: dupTitle,
                verdict: "worth adopting",
              },
              {
                blockedByCandidates: [],
                candidateId: distinctCandidateId,
                caveats: [],
                isUnexamined: false,
                liveProbeIds: ["probe-prolly-1"],
                magnitude: "S",
                mitigations: [],
                runId,
                stage: 1,
                taskId: `res-${distinctCandidateId}`,
                title: distinctTitle,
                verdict: "worth adopting",
              },
              {
                blockedByCandidates: [],
                candidateId: otherRunCandidateId,
                caveats: [],
                isUnexamined: false,
                liveProbeIds: ["probe-other-1"],
                magnitude: "S",
                mitigations: [],
                runId: "unrelated-run",
                stage: 1,
                taskId: `res-${otherRunCandidateId}`,
                title: "Unrelated run candidate excluded by runId filter",
                verdict: "worth adopting",
              },
            ],
            modelPath: join(tmp, "fixture-model.json"),
            runFilter: undefined,
            totalOpen: 3,
          };

          // Pre-seed an open task with a different task ID but near-identical domain title
          const handle = await openSharedQueueSession(REPOSITORY, storePath, {
            readOnly: false,
          });
          try {
            await enqueueWorkTask(handle.session, {
              blockedBy: [],
              createdAtMs: Date.now(),
              id: `custom-existing-${slug}`,
              magnitude: "M",
              title: `Implement [${runId}] custom-dup: ${dupTitle} (see research/runs/${runId}/report.md; 2 caveats, 3 live probes)`,
            });
          } finally {
            handle.close();
          }

          const queueSummary = await summarizeQueueForSelfReview(
            REPOSITORY,
            storePath
          );
          expect(queueSummary).toContain(`custom-existing-${slug}`);

          // Dry-run promotion MUST filter by runId, skip the near-duplicate, and plan the distinct candidate
          const promoDry = await promoteRoadmapCandidatesToQueue({
            dryRun: true,
            repoRoot: REPOSITORY,
            roadmap,
            runId,
            storePath,
          });
          expect(promoDry.enqueuedCount).toBe(0);
          expect(promoDry.skippedCount).toBe(1);
          expect(
            promoDry.results.find(
              (r) =>
                r.candidateId === dupCandidateId &&
                r.status === "skipped_duplicate"
            )
          ).toBeDefined();
          expect(
            promoDry.results.find(
              (r) =>
                r.candidateId === distinctCandidateId &&
                r.status === "planned_dry_run"
            )
          ).toBeDefined();
          expect(
            promoDry.results.some((r) => r.candidateId === otherRunCandidateId)
          ).toBe(false);

          // Live promotion MUST still skip the near-duplicate while enqueuing the distinct candidate
          const promoLive = await promoteRoadmapCandidatesToQueue({
            dryRun: false,
            repoRoot: REPOSITORY,
            roadmap,
            runId,
            storePath,
          });
          expect(promoLive.enqueuedCount).toBe(1);
          expect(promoLive.skippedCount).toBe(1);
          expect(
            promoLive.results.find(
              (r) =>
                r.candidateId === dupCandidateId &&
                r.status === "skipped_duplicate"
            )
          ).toBeDefined();
          expect(
            promoLive.results.find(
              (r) =>
                r.candidateId === distinctCandidateId && r.status === "enqueued"
            )
          ).toBeDefined();
          expect(
            promoLive.results.some((r) => r.candidateId === otherRunCandidateId)
          ).toBe(false);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );

  it.effect.prop(
    "finalizeLandedResearchBranch guards unmerged branches fail-closed, deletes merged research/auto/* branches, updates shared reports + inbox, and collectOpsSnapshot excludes merged branches",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-res-finalize-"));
        const storePath = join(tmp, "shared-db", "lion-project.sqlite");
        try {
          runGit(tmp, ["init", "-b", "main"]);
          mkdirSync(join(tmp, "research"), { recursive: true });
          const runId = `20261206-${slug}`;
          const branchName = `research/auto/${runId}`;
          const inboxPath = join(tmp, "research/inbox.json");
          writeFileSync(
            inboxPath,
            JSON.stringify(
              {
                items: [
                  {
                    addedAt: "2026-12-06T00:00:00.000Z",
                    branchName,
                    domain: "pl_compilers",
                    id: `lead-${slug}`,
                    level: "system",
                    notes: "",
                    status: "queued_merge",
                    title: `Lead ${slug}`,
                    url: `https://example.org/${slug}`,
                  },
                ],
                version: 1,
              },
              null,
              2
            ),
            "utf8"
          );
          runGit(tmp, ["add", "."]);
          runGit(tmp, ["commit", "-m", "init main"]);

          // Create an unmerged research/auto/* branch with 1 commit ahead
          runGit(tmp, ["checkout", "-b", branchName]);
          writeFileSync(
            join(tmp, "research-note.txt"),
            `study ${slug}\n`,
            "utf8"
          );
          runGit(tmp, ["add", "."]);
          runGit(tmp, ["commit", "-m", `docs(research): ${slug}`]);
          runGit(tmp, ["checkout", "main"]);

          // Write shared report + explorer HTML in shared lion-research-runs dir
          const sharedRunsDir = resolveSharedResearchRunsDir(tmp, storePath);
          mkdirSync(sharedRunsDir, { recursive: true });
          const reportPath = join(sharedRunsDir, `${runId}.json`);
          writeFileSync(
            reportPath,
            JSON.stringify(
              {
                audit: {
                  candidatesCount: 2,
                  closedObligationsCount: 2,
                  externalPublishersCount: 3,
                  liveCapProbesCount: 2,
                  scorecard: {
                    failingGates: [],
                    passedCount: 12,
                    totalCount: 12,
                  },
                },
                autoPromotedCount: 1,
                branchName,
                changedFiles: ["research-note.txt"],
                commitSha: "abc1234",
                completedAt: "2026-12-06T12:00:00.000Z",
                costCents: 120,
                costUsd: 1.2,
                domain: "pl_compilers",
                id: runId,
                landedOnMain: false,
                leadId: `lead-${slug}`,
                level: "system",
                ok: true,
                phase: "queued_merge",
                promotedTaskIds: [`res-${slug}-1`],
                reportMarkdown: "# Study\n\n## Verdict\n\nAdopt cleanly.",
                selfReview: makePassingReviewJson(92, "gemini-4-neon-high"),
                selfReviewApproved: true,
                selfReviewDepthScore: 92,
                selfReviewVerdict: "approved",
                slug,
                title: `Study ${slug}`,
                tokens: 5000,
                turns: 4,
                url: `https://example.org/${slug}`,
                verdictSummary: "Adopt cleanly.",
                wipSaved: false,
              },
              null,
              2
            ),
            "utf8"
          );
          writeFileSync(
            join(sharedRunsDir, `${runId}.explorer.html`),
            `<!doctype html><html><body>Explorer ${slug}</body></html>`,
            "utf8"
          );

          // Shared explorer HTML is readable via readResearchExplorerHtml
          const expRes = readResearchExplorerHtml(tmp, runId, storePath);
          expect(expRes.status).toBe(200);
          expect(expRes.html).toContain(`Explorer ${slug}`);

          // 1. Before merge: finalizeLandedResearchBranch MUST fail closed (branch ahead > 0)
          const beforeFin = finalizeLandedResearchBranch(
            tmp,
            branchName,
            "main",
            storePath,
            [`res-${slug}-2`]
          );
          expect(beforeFin.branchDeleted).toBe(false);
          expect(beforeFin.reportUpdated).toBe(false);
          expect(beforeFin.inboxUpdated).toBe(false);

          // Snapshot shows unmerged branch as in-flight and reads shared report + self-review fields
          const snapBefore = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmp,
            storePath,
          });
          expect(snapBefore.branches.researchBranches).toContain(branchName);
          expect(snapBefore.researchRuns).toHaveLength(1);
          expect(snapBefore.researchRuns[0]?.selfReviewVerdict).toBe(
            "approved"
          );
          expect(snapBefore.researchRuns[0]?.selfReviewDepthScore).toBe(92);
          expect(snapBefore.researchRuns[0]?.selfReviewApproved).toBe(true);

          // 2. Fast-forward merge onto main: collectOpsSnapshot ALREADY excludes 0-ahead merged branch
          runGit(tmp, ["merge", "--ff-only", branchName]);
          const snapMergedBeforeDelete = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmp,
            storePath,
          });
          expect(
            snapMergedBeforeDelete.branches.researchBranches
          ).not.toContain(branchName);

          // 3. finalizeLandedResearchBranch deletes merged branch and records landed in the runtime inbox,
          //    never in the git-tracked seed (a dirty seed blocks every CAS ref update on the checked-out target)
          const seedBefore = readFileSync(inboxPath, "utf8");
          const afterFin = finalizeLandedResearchBranch(
            tmp,
            branchName,
            "main",
            storePath,
            [`res-${slug}-2`]
          );
          expect(afterFin.branchDeleted).toBe(true);
          expect(afterFin.reportUpdated).toBe(true);
          expect(afterFin.inboxUpdated).toBe(true);

          const updatedRep = JSON.parse(readFileSync(reportPath, "utf8")) as {
            readonly autoPromotedCount: number;
            readonly landedOnMain: boolean;
            readonly phase: string;
            readonly promotedTaskIds: readonly string[];
          };
          expect(updatedRep.phase).toBe("landed");
          expect(updatedRep.landedOnMain).toBe(true);
          expect(updatedRep.autoPromotedCount).toBe(2);
          expect(updatedRep.promotedTaskIds).toContain(`res-${slug}-1`);
          expect(updatedRep.promotedTaskIds).toContain(`res-${slug}-2`);

          expect(readFileSync(inboxPath, "utf8")).toBe(seedBefore);
          expect(
            runGit(tmp, [
              "status",
              "--porcelain",
              "--untracked-files=no",
            ]).trim()
          ).toBe("");
          const merged = readMergedResearchInboxRecords(tmp);
          expect(
            merged.find((it) => String(it.branchName ?? "") === branchName)
              ?.status
          ).toBe("landed");

          // Verify updateInboxLeadStatus works directly too
          updateInboxLeadStatus(
            tmp,
            `lead-${slug}`,
            `https://example.org/${slug}`,
            {
              abstract: "",
              arxivId: "",
              authors: "",
              categories: "",
              domain: "pl_compilers",
              htmlUrl: `https://example.org/${slug}`,
              level: "system",
              publishedCompact: "20261206",
              slug,
              title: `Updated ${slug}`,
              url: `https://example.org/${slug}`,
            },
            "landed",
            branchName,
            "12/12"
          );
          expect(existsSync(inboxPath)).toBe(true);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "Mission Control UI removes manual-staging copy, renders self-review verdict & auto-landed state, passes verifyUiTree, and verifies all 4 self-review SMT/TLA+ proofs",
    {
      depth: intBetween(75, 100),
      slug: slugArb,
    },
    ({ depth, slug }) =>
      Effect.gen(function* () {
        const snap: OpsSnapshot = {
          branches: {
            researchBranches: [],
            workerBranches: [],
          },
          budget: {
            dailyCapCents: 1200,
            dateCompact: "20261206",
            spentTodayCents: 150,
            spentWeekCents: 300,
            weeklyCapCents: 10_000,
          },
          claimableCount: 2,
          frictionEvents: [],
          frontier: {
            coveredNiches: 2,
            domains: ["pl_compilers"],
            levels: ["system"],
            rows: [
              {
                counts: { system: 2 },
                domain: "pl_compilers",
                total: 2,
              },
            ],
            totalNiches: 2,
            uncoveredNiches: 0,
          },
          inboxItems: [],
          liveWorkers: [],
          mergeItems: [],
          processes: [],
          researchRuns: [
            {
              autoPromotedCount: 3,
              branchName: `research/auto/20261206-${slug}`,
              candidatesCount: 4,
              changedFiles: [`research/runs/${slug}/report.md`],
              closedObligationsCount: 3,
              commitSha: "abc1234",
              completedAt: "2026-12-06T12:00:00.000Z",
              costCents: 150,
              costUsd: 1.5,
              criticApplied: true,
              domain: "pl_compilers",
              error: undefined,
              externalPublishersCount: 4,
              failingGates: [],
              id: `20261206-${slug}`,
              landedOnMain: true,
              leadId: `lead-${slug}`,
              level: "system",
              liveCapProbesCount: 4,
              ok: true,
              passedCount: 12,
              phase: "landed",
              promotedTaskIds: [
                `res-${slug}-1`,
                `res-${slug}-2`,
                `res-${slug}-3`,
              ],
              repairAttempted: false,
              reportMarkdown: `# Study ${slug}\n\n## Verdict\n\nAdopt cleanly.`,
              selfReviewApproved: true,
              selfReviewDepthScore: depth,
              selfReviewSummary: "All 5 self-review axes verified.",
              selfReviewVerdict: "approved",
              slug,
              title: `Self-Reviewed Study ${slug}`,
              tokens: 14_000,
              totalCount: 12,
              turns: 9,
              url: `https://example.org/${slug}`,
              verdictSummary: "Adopt cleanly.",
              wipSaved: false,
            },
          ],
          roadmap: [],
          roadmapLoaded: true,
          scopeLocks: [],
          scoutLeads: [],
          storePath: "/tmp/lion-project.sqlite",
          tasks: [],
          telemetry: [],
          updatedAt: "2026-12-06T12:00:00.000Z",
          workerRuns: [],
        };

        const base = createDefaultOpsUiState();
        const resTree = buildOpsDashboardUi(
          snap,
          {
            ...base,
            activeTab: "researchers",
            selectedResearchRunId: `20261206-${slug}`,
          },
          []
        );
        const resJson = JSON.stringify(resTree);
        expect(resJson).toContain("3. Self-Review & 12-Gate");
        expect(resJson).toContain("4. Landed");
        expect(resJson).toContain(`Self-Review: approved (${depth}/100)`);
        expect(resJson).toContain("Auto-Promoted 3 tasks");
        expect(resJson).not.toContain("auto-merge to main stays disabled");
        expect(resJson).not.toContain("4. Staged");
        expect(resJson).not.toContain("ops-rr-enqueue-merge");
        expect(resJson).not.toContain("ops-rr-discard");
        expect(resJson).not.toContain("HITL");
        const resVerified = yield* verifyUiTree(resTree);
        expect(resVerified.violations).toEqual([]);
        expect(resVerified.hardPassed).toBe(true);

        const mergeTree = buildOpsDashboardUi(
          snap,
          { ...base, activeTab: "merge" },
          []
        );
        const mergeJson = JSON.stringify(mergeTree);
        expect(mergeJson).not.toContain("Pending Research Branches (0)");
        expect(mergeJson).not.toContain("Staged Research Branches");
        const mergeVerified = yield* verifyUiTree(mergeTree);
        expect(mergeVerified.violations).toEqual([]);
        expect(mergeVerified.hardPassed).toBe(true);

        const pendingMergeTree = buildOpsDashboardUi(
          {
            ...snap,
            branches: {
              ...snap.branches,
              researchBranches: [`research/auto/20261206-${slug}`],
            },
          },
          { ...base, activeTab: "merge" },
          []
        );
        const pendingMergeJson = JSON.stringify(pendingMergeTree);
        expect(pendingMergeJson).toContain("Pending Research Branches (1)");
        expect(pendingMergeJson).not.toContain("Staged Research Branches");
        const pendingMergeVerified = yield* verifyUiTree(pendingMergeTree);
        expect(pendingMergeVerified.violations).toEqual([]);
        expect(pendingMergeVerified.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 5 } }
  );

  it("formal-spec.lion.json and tla-model.lion.json verify all 4 research self-review SMT and TLA+ proofs", () => {
    const checks = runOpsFormalVerification();
    for (const reqName of [
      "research_self_review_required_smt",
      "research_self_review_auto_queue_safety",
      "unreviewed_research_auto_queue_bug_caught",
      "research_self_review_to_queue_liveness",
    ]) {
      expect(checks.some((c) => c.name === reqName && c.holds && c.valid)).toBe(
        true
      );
    }
  });
});
