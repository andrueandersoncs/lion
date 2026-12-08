import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { extractReferencedWorkspacePackages } from "../../../history/src/cache.ts";
import {
  STALE_REACH_MAP_RETRACE_CAP,
  selectBoundedRefreshTargets,
} from "../affected-planning.ts";
import {
  listOpsAppSourceFiles,
  loadOpsAppProgram,
  readOpsAppSourceBundle,
} from "../ops-app-loader.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

describe("Session velocity optimizations: sharded ops app, bounded stale affected, scoped dist cache, and formal/TLA+ proofs", () => {
  it.prop(
    "selectBoundedRefreshTargets bounds stale --map --changed retraces at STALE_REACH_MAP_RETRACE_CAP while keeping untraced + working-tree changed tests",
    {
      untracedCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 0 }))
      ),
      workingChangedCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 0 }))
      ),
      stalePickedCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 90, minimum: 0 }))
      ),
    },
    ({ untracedCount, workingChangedCount, stalePickedCount }) => {
      const untraced = Array.from(
        { length: untracedCount },
        (_, i) => `packages/cli/src/tests/u-${i}.test.ts`
      );
      const workingChanged = Array.from(
        { length: workingChangedCount },
        (_, i) => `packages/cli/src/tests/w-${i}.test.ts`
      );
      const stalePicked = Array.from(
        { length: stalePickedCount },
        (_, i) => `packages/cli/src/tests/s-${i}.test.ts`
      );
      const presentTests = [...untraced, ...workingChanged, ...stalePicked];
      const mappedTests = new Set<string>([...workingChanged, ...stalePicked]);

      const bounded = selectBoundedRefreshTargets(
        presentTests,
        mappedTests,
        workingChanged,
        stalePicked,
        workingChanged,
        false
      );
      expect(STALE_REACH_MAP_RETRACE_CAP).toBe(40);
      expect(bounded.untracedCount).toBe(untracedCount);
      for (const u of untraced) {
        expect(bounded.targets).toContain(u);
      }
      for (const w of workingChanged) {
        expect(bounded.targets).toContain(w);
      }
      if (bounded.fullTargetCount > STALE_REACH_MAP_RETRACE_CAP) {
        expect(bounded.staleCapped).toBe(true);
        expect(bounded.targets.length).toBeLessThanOrEqual(
          untracedCount + workingChangedCount
        );
      } else {
        expect(bounded.staleCapped).toBe(false);
        expect(bounded.targets.length).toBe(bounded.fullTargetCount);
      }

      const full = selectBoundedRefreshTargets(
        presentTests,
        mappedTests,
        workingChanged,
        stalePicked,
        workingChanged,
        true
      );
      expect(full.staleCapped).toBe(false);
      expect(full.targets.length).toBe(full.fullTargetCount);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "extractReferencedWorkspacePackages scopes history probe dist dependencies strictly to packages actually referenced by the probe",
    {
      pkg: Arbitrary.schema(
        Schema.Literals([
          "agent",
          "cli",
          "examples",
          "rex",
          "typesafe-ai",
          "ui",
        ])
      ),
      otherPkg: Arbitrary.schema(
        Schema.Literals([
          "agent",
          "cli",
          "examples",
          "rex",
          "typesafe-ai",
          "ui",
        ])
      ),
    },
    ({ pkg, otherPkg }) => {
      const refs = extractReferencedWorkspacePackages([
        `packages/${pkg}/src/index.ts`,
        "policy/invariants/foo.json",
      ]);
      expect(refs).toEqual([pkg]);
      if (pkg !== otherPkg) {
        expect(refs).not.toContain(otherPkg);
      }
      const docsRefs = extractReferencedWorkspacePackages([
        "docs-model/repo/agents.json",
      ]);
      expect(docsRefs).toEqual(["site-runtime"]);
      const noPkgRefs = extractReferencedWorkspacePackages([
        "policy/invariants/foo.json",
      ]);
      expect(noPkgRefs).toEqual([]);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect(
    "loads sharded Mission Control app.lion.json + 6 per-tab shards cleanly, hits mtime cache, and renders all 6 tabs with 0 verifyUiTree violations",
    () =>
      Effect.gen(function* () {
        const files = listOpsAppSourceFiles(REPO_ROOT);
        expect(files).toEqual([
          "packages/metrics/ops/app.lion.json",
          "packages/metrics/ops/tabs/board.lion.json",
          "packages/metrics/ops/tabs/overview.lion.json",
          "packages/metrics/ops/tabs/proofs.lion.json",
          "packages/metrics/ops/tabs/queue.lion.json",
          "packages/metrics/ops/tabs/researchers.lion.json",
          "packages/metrics/ops/tabs/workers.lion.json",
        ]);
        for (const rel of files) {
          expect(existsSync(join(REPO_ROOT, rel))).toBe(true);
        }

        const bundle = readOpsAppSourceBundle(REPO_ROOT);
        expect(bundle.files.length).toBe(7);
        expect(bundle.totalBytes).toBeGreaterThan(100_000);

        const prog1 = loadOpsAppProgram(REPO_ROOT);
        const prog2 = loadOpsAppProgram(REPO_ROOT);
        // Strict reference equality proves bounded mtime cache hit
        expect(prog2).toBe(prog1);

        const snap = yield* Effect.promise(() =>
          collectOpsSnapshot({ repoRoot: REPO_ROOT })
        );
        const cleanSnap = {
          ...snap,
          frontier: {
            ...snap.frontier,
            cells: [],
            coveredNiches: 0,
          },
          inboxItems: [],
          researchRuns: [],
          roadmap: [],
          scoutLeads: [],
          workerRuns: [],
        };
        for (const tab of [
          "overview",
          "queue",
          "workers",
          "researchers",
          "board",
          "proofs",
        ] as const) {
          const ui = buildOpsDashboardUi(
            cleanSnap,
            { ...createDefaultOpsUiState(), activeTab: tab },
            [],
            REPO_ROOT
          );
          const report = yield* verifyUiTree(ui);
          expect(report.violations).toEqual([]);
        }
      })
  );

  it("verifies all 10 modular Lion formal proofs and TLA+ models for session-velocity-optimizations", () => {
    const checks = runOpsFormalVerification(REPO_ROOT);
    for (const reqName of [
      "velocity:sibling_removal_strict_descending",
      "velocity:outline_limit_bounds",
      "velocity:stale_reach_map_retrace_cap_smt",
      "velocity:scoped_probe_dist_invalidation",
      "velocity:define_then_enumerate_sharded_ops_tabs_and_bottlenecks",
      "tla:velocity_patch_and_cache_safety",
      "tla:buggy_ascending_removal_index_shift_caught",
      "tla:buggy_global_dist_hash_cache_bust_caught",
      "tla:velocity_stale_retrace_liveness",
      "tla:velocity_refines_zero_echo_contract",
    ]) {
      const match = checks.find((c) => c.name === reqName);
      expect(match, `Missing proof ${reqName}`).toBeDefined();
      expect(
        match?.holds,
        `Proof ${reqName} failed: ${match?.detail ?? ""}`
      ).toBe(true);
      expect(match?.valid, `Proof ${reqName} proof/valid? false`).toBe(true);
    }
  });
});
