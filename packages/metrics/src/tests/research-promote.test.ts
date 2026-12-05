import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { openSharedQueueSession, queryQueueStatus } from "../queue-cli.ts";
import {
  loadResearchRoadmap,
  promoteRoadmapCandidatesToQueue,
} from "../research-promote.ts";
import {
  buildPromotionTaskTitle,
  deriveTaskIdForCandidate,
  inferCandidateMagnitude,
  isCandidatePromotable,
} from "../research-promote-kernel.ts";
import { parseRunnerArgs } from "../research-runner.ts";
import { REPOSITORY } from "../sources.ts";

const verdictArb = Schema.Literals([
  "worth adopting",
  "worth adopting in part",
  "Lion does this already",
  "deferred",
  "rejected",
]);

const slugWordArb = Schema.Literals([
  "moldable-views",
  "dynamic-docs",
  "typed-holes",
  "res-already-prefixed",
  "  padded-slug  ",
  "alpha-beta-1",
]);

const stageArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
);

const smallCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 }))
);

const RES_TASK_ID_RE = /^res-[a-z0-9-]+$/;

const MOLDABLE_UX_CANDIDATES = [
  "gradual-enrichment-dynamic-documents",
  "moldable-contextual-inspector-views",
  "typed-hole-live-incomplete-eval",
] as const;

describe("Research-to-Queue promotion bridge", () => {
  describe("verified promotion kernel", () => {
    it.prop(
      "enforces promotability gate strictly on verdict, open status, dedup, and caveat examination",
      {
        alreadyQueued: Schema.Boolean,
        isOpenToBuild: Schema.Boolean,
        isUnexamined: Schema.Boolean,
        verdict: verdictArb,
      },
      ({ alreadyQueued, isOpenToBuild, isUnexamined, verdict }) => {
        const expected =
          (verdict === "worth adopting" ||
            verdict === "worth adopting in part") &&
          isOpenToBuild &&
          !alreadyQueued &&
          !isUnexamined;
        expect(
          isCandidatePromotable(
            verdict,
            isOpenToBuild,
            alreadyQueued,
            isUnexamined
          )
        ).toBe(expected);
      }
    );

    it.prop(
      "derives idempotent res-<slug> work-queue task IDs and preserves empty inputs",
      { rawId: slugWordArb },
      ({ rawId }) => {
        const id1 = deriveTaskIdForCandidate(rawId);
        const id2 = deriveTaskIdForCandidate(id1);
        expect(id2).toBe(id1);
        expect(id1.startsWith("res-")).toBe(true);
        expect(id1).toMatch(RES_TASK_ID_RE);
        expect(deriveTaskIdForCandidate("   ")).toBe("");
      }
    );

    it.prop(
      "infers monotonic magnitude tiers and structured promotion task titles",
      {
        candId: Schema.Literals(MOLDABLE_UX_CANDIDATES),
        caveatCount: smallCountArb,
        depCount: smallCountArb,
        probeCount: smallCountArb,
        stage: stageArb,
        titleText: slugWordArb,
      },
      ({ candId, caveatCount, depCount, probeCount, stage, titleText }) => {
        const mag = inferCandidateMagnitude(stage, depCount, caveatCount);
        expect(["S", "M", "L"]).toContain(mag);
        if (depCount >= 3 || caveatCount >= 3) {
          expect(mag).toBe("L");
        } else if (stage > 1 || depCount >= 1 || caveatCount >= 1) {
          expect(mag).toBe("M");
        } else {
          expect(mag).toBe("S");
        }

        const rendered = buildPromotionTaskTitle(
          "moldable-ux",
          candId,
          titleText,
          caveatCount,
          probeCount
        );
        expect(rendered).toContain("[moldable-ux] Implement ");
        expect(rendered).toContain(candId);
        expect(rendered).toContain(`caveats: ${caveatCount}`);
        expect(rendered).toContain(`live probes: ${probeCount}`);
        expect(rendered).toContain("research/runs/moldable-ux/report.md");
      }
    );
  });

  describe("research-runner roadmap & promote CLI parsing", () => {
    it.prop(
      "parses roadmap and promote flags cleanly and rejects unknown flags",
      {
        allStage1: Schema.Boolean,
        cand: Schema.Literals(MOLDABLE_UX_CANDIDATES),
        command: Schema.Literals(["roadmap", "promote"]),
        dryRun: Schema.Boolean,
        json: Schema.Boolean,
      },
      ({ allStage1, cand, command, dryRun, json }) => {
        const argv: string[] = [
          command,
          "--run",
          "moldable-ux",
          "--candidate",
          cand,
          "--store",
          "/tmp/test-queue.sqlite",
        ];
        if (allStage1) {
          argv.push("--all-stage1");
        }
        if (dryRun) {
          argv.push("--dry-run");
        }
        if (json) {
          argv.push("--json");
        }

        const parsed = parseRunnerArgs(argv);
        expect(parsed.command).toBe(command);
        expect(parsed.runId).toBe("moldable-ux");
        expect(parsed.candidateIds).toEqual([cand]);
        expect(parsed.storePath).toBe("/tmp/test-queue.sqlite");
        expect(parsed.allStage1).toBe(allStage1);
        expect(parsed.dryRun).toBe(dryRun);
        expect(parsed.json).toBe(json);

        expect(() =>
          parseRunnerArgs([command, "--totally-unknown-flag"])
        ).toThrow();
      }
    );
  });

  describe("SQLite WAL queue automatic Stage-1 promotion & unexamined-adoption guard", () => {
    it.effect.prop(
      "auto-promotes examined Stage-1 candidates by default, preserves dry-run non-mutation, enqueues live, and stays idempotent on isolated WAL stores",
      {
        dryRun: Schema.Boolean,
        selectedIdx: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
        ),
      },
      ({ dryRun, selectedIdx }) =>
        Effect.promise(async () => {
          const tempDir = mkdtempSync(join(tmpdir(), "lion-res-promote-"));
          const storePath = join(tempDir, "project.sqlite");
          try {
            // 1. Default promotion with no manual filter auto-selects Stage-1 candidates while refusing unexamined ones fail-closed.
            const autoDry = await promoteRoadmapCandidatesToQueue({
              dryRun: true,
              repoRoot: REPOSITORY,
              storePath,
            });
            expect(autoDry.dryRun).toBe(true);
            expect(autoDry.enqueuedCount).toBe(0);
            for (const row of autoDry.results) {
              expect(["planned_dry_run", "skipped_unexamined"]).toContain(
                row.status
              );
            }

            // 2. Query live roadmap for moldable-ux (dynamically tracks open items).
            const roadmap = loadResearchRoadmap(REPOSITORY, "moldable-ux");
            expect(roadmap.runFilter).toBe("moldable-ux");
            for (const item of roadmap.items) {
              expect(item.runId).toBe("moldable-ux");
              expect(item.verdict).toBe("worth adopting");
              expect(item.isUnexamined).toBe(false);
              expect(item.liveProbeIds.length).toBeGreaterThan(0);
              expect(item.taskId).toBe(
                deriveTaskIdForCandidate(item.candidateId)
              );
            }

            if (roadmap.items.length === 0) {
              return;
            }
            const targetItem =
              roadmap.items[selectedIdx % roadmap.items.length];
            if (!targetItem) {
              return;
            }

            // 3. First promotion pass (either dryRun or live enqueue).
            const first = await promoteRoadmapCandidatesToQueue({
              candidateIds: [targetItem.candidateId],
              dryRun,
              repoRoot: REPOSITORY,
              runId: "moldable-ux",
              storePath,
            });
            expect(first.dryRun).toBe(dryRun);
            expect(first.results).toHaveLength(1);
            const firstRow = first.results[0];
            expect(firstRow?.candidateId).toBe(targetItem.candidateId);
            expect(firstRow?.taskId).toBe(targetItem.taskId);

            if (dryRun) {
              expect(first.enqueuedCount).toBe(0);
              expect(firstRow?.status).toBe("planned_dry_run");
              const handle = await openSharedQueueSession(
                REPOSITORY,
                storePath
              );
              try {
                const status = await queryQueueStatus(
                  handle.session,
                  handle.storePath
                );
                expect(status.tasks).toHaveLength(0);
              } finally {
                handle.close();
              }
            } else {
              expect(first.enqueuedCount).toBe(1);
              expect(firstRow?.status).toBe("enqueued");

              // 4. Second promotion pass must be strictly idempotent.
              const second = await promoteRoadmapCandidatesToQueue({
                candidateIds: [targetItem.candidateId],
                dryRun: false,
                repoRoot: REPOSITORY,
                runId: "moldable-ux",
                storePath,
              });
              expect(second.enqueuedCount).toBe(0);
              expect(second.skippedCount).toBe(1);
              expect(second.results[0]?.status).toBe("skipped_already_queued");

              const handle = await openSharedQueueSession(
                REPOSITORY,
                storePath
              );
              try {
                const status = await queryQueueStatus(
                  handle.session,
                  handle.storePath
                );
                expect(status.tasks).toHaveLength(1);
              } finally {
                handle.close();
              }
            }
          } finally {
            rmSync(tempDir, { force: true, recursive: true });
          }
        }),
      { arbitrary: { runs: 2 } }
    );

    it.effect(
      "refuses to promote unexamined adoption candidates lacking caveat examination",
      () =>
        Effect.promise(async () => {
          const allRoadmap = loadResearchRoadmap(REPOSITORY);
          const unexamined = allRoadmap.items.find((item) => item.isUnexamined);
          if (!unexamined) {
            return;
          }
          const tempDir = mkdtempSync(join(tmpdir(), "lion-res-unexam-"));
          const storePath = join(tempDir, "project.sqlite");
          try {
            const report = await promoteRoadmapCandidatesToQueue({
              candidateIds: [unexamined.candidateId],
              dryRun: false,
              repoRoot: REPOSITORY,
              runId: unexamined.runId,
              storePath,
            });
            expect(report.enqueuedCount).toBe(0);
            expect(report.skippedCount).toBe(1);
            expect(report.results[0]?.status).toBe("skipped_unexamined");
          } finally {
            rmSync(tempDir, { force: true, recursive: true });
          }
        })
    );
  });
});
