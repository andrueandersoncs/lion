import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  cnmModularityDelta,
  GRAVITY_WELL_FAN_IN,
  isGravityWell,
  isSetInclusionSubset,
  isStaleCycleBaselineMember,
  isSurfaceViolation,
  isUnbaselinedCycleMember,
  qualifiesForSplitCluster,
  SPLIT_MIN_CLUSTER,
  SPLIT_MIN_FILES,
  SPLIT_MIN_MODULARITY,
} from "../component-boundaries-kernel.ts";
import {
  analyzeComponentCohesion,
  componentOfFile,
  detectComponentCycles,
  detectGravityWells,
  detectSplitClusters,
  detectSurfaceViolations,
  extractCycleBaselineFromModel,
  extractExposedFilesFromModel,
} from "../component-cohesion.ts";
import { countCyclicImportFiles } from "../policy/quality-ratchet.ts";
import { REPOSITORY } from "../sources.ts";
import { between } from "./generators.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,6}$/))
);

describe("component-boundaries-kernel properties", () => {
  it.prop(
    "isGravityWell never flags exposed facades and respects fan-in threshold across all integers",
    {
      exposed: Schema.Boolean,
      fanIn: between(0, 20),
      threshold: between(1, 10),
    },
    ({ fanIn, exposed, threshold }) => {
      const hit = isGravityWell(fanIn, exposed, threshold);
      if (exposed) {
        expect(hit).toBe(false);
      } else {
        expect(hit).toBe(fanIn >= threshold);
      }
    }
  );

  it.prop(
    "isSurfaceViolation and isUnbaselinedCycleMember enforce exact boundary predicates",
    {
      hasExposes: Schema.Boolean,
      inBaseline: Schema.Boolean,
      inCycle: Schema.Boolean,
      sameComp: Schema.Boolean,
      targetExposed: Schema.Boolean,
    },
    ({ sameComp, hasExposes, targetExposed, inCycle, inBaseline }) => {
      expect(isSurfaceViolation(sameComp, hasExposes, targetExposed)).toBe(
        !sameComp && hasExposes && !targetExposed
      );
      expect(isUnbaselinedCycleMember(inCycle, inBaseline)).toBe(
        inCycle && !inBaseline
      );
      expect(isStaleCycleBaselineMember(inCycle, inBaseline)).toBe(
        inBaseline && !inCycle
      );
      expect(
        isUnbaselinedCycleMember(inCycle, inBaseline) &&
          isStaleCycleBaselineMember(inCycle, inBaseline)
      ).toBe(false);
    }
  );

  it.prop(
    "isSetInclusionSubset rejects every key-swap widening even when cardinality shrinks",
    {
      added: between(1, 10),
      removed: between(1, 10),
      retained: between(0, 10),
    },
    ({ retained, removed, added }) => {
      const baseSize = retained + removed;
      expect(isSetInclusionSubset(baseSize, retained, added)).toBe(false);
      expect(isSetInclusionSubset(baseSize, retained, 0)).toBe(true);
    }
  );

  it.prop(
    "qualifiesForSplitCluster enforces files >= 12, Q >= 0.30, and >= 2 clusters",
    {
      clusters: between(0, 6),
      files: between(0, 30),
      qBps: between(-50, 100),
    },
    ({ files, qBps, clusters }) => {
      const q = qBps / 100;
      expect(qualifiesForSplitCluster(files, q, clusters)).toBe(
        files >= SPLIT_MIN_FILES && q >= SPLIT_MIN_MODULARITY && clusters >= 2
      );
    }
  );
});

describe("component-cohesion diagnostics (cycles, exposes, gravity wells, CNM split clusters)", () => {
  it.prop(
    "detectComponentCycles catches split-file component cycles even with 0 file-level cycles",
    {
      a: slugArb,
      b: slugArb,
      pkg: slugArb,
    },
    ({ pkg, a, b }) => {
      const compA = `a${a}`;
      const compB = `b${b}`;
      const fA1 = `packages/${pkg}/src/${compA}/one.ts`;
      const fA2 = `packages/${pkg}/src/${compA}/four.ts`;
      const fB1 = `packages/${pkg}/src/${compB}/two.ts`;
      const fB2 = `packages/${pkg}/src/${compB}/three.ts`;
      const files = [fA1, fA2, fB1, fB2];
      const edges: readonly (readonly [string, string])[] = [
        [fA1, fB1],
        [fB2, fA2],
      ];
      expect(countCyclicImportFiles(files, edges)).toBe(0);
      expect(detectComponentCycles(files, edges)).toEqual([
        [`${pkg}/${compA}`, `${pkg}/${compB}`].sort(),
      ]);
      expect(componentOfFile(fA1)).toBe(`${pkg}/${compA}`);
      expect(componentOfFile(`packages/${pkg}/src/root.ts`)).toBe(
        `${pkg}/(root)`
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "detectGravityWells flags unexposed files with >= 3 external caller components and drops hits to 0 once exposed",
    {
      callerCount: between(1, 6),
      pkg: slugArb,
    },
    ({ pkg, callerCount }) => {
      const target = `packages/${pkg}/src/core/shared.ts`;
      const files = [target];
      const edges: [string, string][] = [];
      for (let i = 0; i < callerCount; i++) {
        const caller = `packages/${pkg}/src/caller${i}/use.ts`;
        files.push(caller);
        edges.push([caller, target]);
      }

      const unexposedHits = detectGravityWells(files, edges, new Map(), true);
      if (callerCount >= GRAVITY_WELL_FAN_IN) {
        expect(unexposedHits.length).toBe(1);
        expect(unexposedHits[0]?.file).toBe(target);
        expect(unexposedHits[0]?.callerCount).toBe(callerCount);
      } else {
        expect(unexposedHits).toEqual([]);
      }

      // Declaring target in file_exposed drops gravity-well hits to 0
      const exposedMap = new Map<string, ReadonlySet<string>>([
        [`${pkg}/core`, new Set([target])],
      ]);
      expect(detectGravityWells(files, edges, exposedMap, true)).toEqual([]);

      // Surface violations are 0 when only exposed file is imported, and callerCount when a sibling is unexposed
      expect(detectSurfaceViolations(files, edges, exposedMap)).toEqual([]);
      const sibling = `packages/${pkg}/src/core/private.ts`;
      const filesWithPriv = [...files, sibling];
      const edgesWithPriv: [string, string][] = [
        ...edges,
        [`packages/${pkg}/src/caller0/use.ts`, sibling],
      ];
      const sv = detectSurfaceViolations(
        filesWithPriv,
        edgesWithPriv,
        exposedMap
      );
      expect(sv.length).toBe(1);
      expect(sv[0]?.tgtFile).toBe(sibling);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "CNM detectSplitClusters recovers planted modular communities (Q >= 0.30) invariant to input permutation and rejects dense single cliques",
    {
      cliqueCount: between(2, 4),
      cliqueSize: between(4, 6),
      reverseOrder: Schema.Boolean,
    },
    ({ cliqueCount, cliqueSize, reverseOrder }) => {
      const total = cliqueCount * cliqueSize;
      // Ensure >= SPLIT_MIN_FILES (12) when cliqueCount * cliqueSize < 12 by bumping cliqueSize
      const size =
        total < SPLIT_MIN_FILES
          ? Math.ceil(SPLIT_MIN_FILES / cliqueCount)
          : cliqueSize;
      const files: string[] = [];
      const edges: [string, string][] = [];

      for (let g = 0; g < cliqueCount; g++) {
        const groupFiles: string[] = [];
        for (let i = 0; i < size; i++) {
          const f = `packages/demo/src/big/g${g}_f${String(i).padStart(2, "0")}.ts`;
          groupFiles.push(f);
          files.push(f);
        }
        // Dense intra-cluster clique
        for (let i = 0; i < groupFiles.length; i++) {
          for (let j = i + 1; j < groupFiles.length; j++) {
            edges.push([groupFiles[i] as string, groupFiles[j] as string]);
          }
        }
        // Single weak bridge edge to previous cluster
        if (g > 0) {
          edges.push([
            `packages/demo/src/big/g${g - 1}_f00.ts`,
            `packages/demo/src/big/g${g}_f00.ts`,
          ]);
        }
      }

      const forward = detectSplitClusters(files, edges);
      const permutedFiles = reverseOrder ? [...files].reverse() : files;
      const permutedEdges = reverseOrder
        ? [...edges].reverse().map(([u, v]) => [v, u] as const)
        : edges;
      const permuted = detectSplitClusters(permutedFiles, permutedEdges);

      expect(forward.length).toBe(1);
      expect(forward[0]?.component).toBe("demo/big");
      expect(forward[0]?.modularityQ).toBeGreaterThanOrEqual(
        SPLIT_MIN_MODULARITY
      );
      expect(forward[0]?.clusters.length).toBeGreaterThanOrEqual(2);
      expect(
        forward[0]?.clusters.every((c) => c.size >= SPLIT_MIN_CLUSTER)
      ).toBe(true);
      // Permutation invariance
      expect(permuted).toEqual(forward);

      // A single dense clique of size >= 12 has Q <= 0 and MUST NOT be flagged as split-worthy
      const singleCliqueFiles: string[] = [];
      const singleCliqueEdges: [string, string][] = [];
      for (let i = 0; i < 12; i++) {
        singleCliqueFiles.push(`packages/demo/src/cohesive/f${i}.ts`);
      }
      for (let i = 0; i < 12; i++) {
        for (let j = i + 1; j < 12; j++) {
          singleCliqueEdges.push([
            singleCliqueFiles[i] as string,
            singleCliqueFiles[j] as string,
          ]);
        }
      }
      expect(detectSplitClusters(singleCliqueFiles, singleCliqueEdges)).toEqual(
        []
      );
      expect(cnmModularityDelta(0.25, 0.5, 0.5)).toBeCloseTo(0, 9);
    },
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "executable Datalog rules in .lion/model.json derive surface_violation, new_comp_cycle, gravity_well, why/proof/valid?, and assuming counterfactuals",
    {
      compSlug: slugArb,
    },
    ({ compSlug }) =>
      Effect.gen(function* () {
        const modelRaw = readFileSync(
          join(REPOSITORY, ".lion/model.json"),
          "utf8"
        );
        const modelJson = JSON.parse(modelRaw) as unknown;
        const exposed = extractExposedFilesFromModel(modelJson);
        const baseline = extractCycleBaselineFromModel(modelJson);
        expect(exposed.size).toBeGreaterThanOrEqual(8);
        expect(baseline.size).toBe(5);
        expect(baseline.has("metrics/(root)")).toBe(false);
        expect(baseline.has("metrics/policy")).toBe(false);

        const modelExpr = yield* readJson(modelRaw);
        const db = new LogicDatabase();
        yield* run(modelExpr, stdlib, { database: db });

        const cA = `syn/${compSlug}a`;
        const cB = `syn/${compSlug}b`;
        const cC = `syn/${compSlug}c`;
        const fInt = `packages/syn/src/${compSlug}a/internal.ts`;
        const fPub = `packages/syn/src/${compSlug}a/public.ts`;
        const fB1 = `packages/syn/src/${compSlug}b/one.ts`;
        const fB2 = `packages/syn/src/${compSlug}b/two.ts`;
        const fC1 = `packages/syn/src/${compSlug}c/one.ts`;
        const fD1 = `packages/syn/src/${compSlug}d/one.ts`;

        yield* run(
          [
            "fact",
            ["file_comp", fInt, cA],
            ["file_comp", fPub, cA],
            ["file_comp", fB1, cB],
            ["file_comp", fB2, cB],
            ["file_comp", fC1, cC],
            ["file_comp", fD1, `syn/${compSlug}d`],
            ["file_exposed", cA, fPub],
            ["file_imports", fB1, fInt],
            ["file_imports", fC1, fInt],
            ["file_imports", fD1, fInt],
            ["file_imports", fPub, fB2],
          ],
          stdlib,
          { database: db }
        );

        const surfaceRows = (yield* run(
          ["query", ["surface_violation", "?s", "?t", "?c"]],
          stdlib,
          { database: db }
        )) as readonly unknown[];
        expect(surfaceRows.length).toBe(3);

        const newCycleRows = (yield* run(
          ["query", ["new_comp_cycle", "?c"]],
          stdlib,
          { database: db }
        )) as readonly unknown[];
        expect(newCycleRows.length).toBe(2);

        const gwRows = (yield* run(
          ["query", ["gravity_well", "?f", "?c", "?n"]],
          stdlib,
          { database: db }
        )) as readonly unknown[];
        expect(gwRows.length).toBe(1);

        // Provenance + zero-solver proof/valid? + sensitivity on surface_violation
        const whyCert = yield* run(
          ["why", ["surface_violation", fB1, fInt, cA]],
          stdlib,
          { database: db }
        );
        const whyValid = yield* run(
          ["proof/valid?", ["quote", whyCert]],
          stdlib,
          {
            database: db,
          }
        );
        expect(whyValid).toBe(true);

        const sens = (yield* run(
          ["proof/sensitivity", ["surface_violation", fB1, fInt, cA]],
          stdlib,
          { database: db }
        )) as { readonly minCutSize: number };
        expect(sens.minCutSize).toBeGreaterThanOrEqual(1);

        // Counterfactual assuming: exposing fInt drops BOTH surface_violation and gravity_well to 0!
        const afterExposeSurface = (yield* run(
          [
            "assuming",
            ["fact", ["file_exposed", cA, fInt]],
            [
              "array/length",
              ["query", ["surface_violation", "?s", "?t", "?c"]],
            ],
          ],
          stdlib,
          { database: db }
        )) as number;
        const afterExposeGw = (yield* run(
          [
            "assuming",
            ["fact", ["file_exposed", cA, fInt]],
            ["array/length", ["query", ["gravity_well", "?f", "?c", "?n"]]],
          ],
          stdlib,
          { database: db }
        )) as number;
        expect(afterExposeSurface).toBe(0);
        expect(afterExposeGw).toBe(0);

        // Parity with TypeScript analyzeComponentCohesion
        const tsRes = analyzeComponentCohesion(
          [fInt, fPub, fB1, fB2, fC1, fD1],
          [
            [fB1, fInt],
            [fC1, fInt],
            [fD1, fInt],
            [fPub, fB2],
          ],
          new Map([[cA, new Set([fPub])]]),
          baseline
        );
        expect(tsRes.surfaceViolations.length).toBe(3);
        expect(tsRes.gravityWells.length).toBe(1);
        expect(tsRes.unbaselinedCycleComponents.length).toBe(2);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "shrunk .lion/model.json comp_cycle_baseline rejects any re-introduced metrics/(root) <-> metrics/policy cycle in Datalog and TS parity",
    {
      policySlug: slugArb,
      rootSlug: slugArb,
    },
    ({ rootSlug, policySlug }) =>
      Effect.gen(function* () {
        const modelRaw = readFileSync(
          join(REPOSITORY, ".lion/model.json"),
          "utf8"
        );
        const baseline = extractCycleBaselineFromModel(
          JSON.parse(modelRaw) as unknown
        );
        expect(baseline.has("metrics/(root)")).toBe(false);
        expect(baseline.has("metrics/policy")).toBe(false);

        const rootFile = `packages/metrics/src/${rootSlug}.ts`;
        const policyFile = `packages/metrics/src/policy/${policySlug}.ts`;
        const modelExpr = yield* readJson(modelRaw);
        const db = new LogicDatabase();
        yield* run(modelExpr, stdlib, { database: db });
        yield* run(
          [
            "fact",
            ["file_comp", rootFile, "metrics/(root)"],
            ["file_comp", policyFile, "metrics/policy"],
            ["file_imports", rootFile, policyFile],
            ["file_imports", policyFile, rootFile],
          ],
          stdlib,
          { database: db }
        );

        const newCycles = (yield* run(
          ["find", "?c", ["new_comp_cycle", "?c"]],
          stdlib,
          { database: db }
        )) as readonly string[];
        const flagged = [...newCycles].sort();
        expect(flagged).toEqual(["metrics/(root)", "metrics/policy"]);

        for (const comp of ["metrics/(root)", "metrics/policy"] as const) {
          const cert = yield* run(["why", ["new_comp_cycle", comp]], stdlib, {
            database: db,
          });
          const valid = yield* run(["proof/valid?", ["quote", cert]], stdlib, {
            database: db,
          });
          expect(valid).toBe(true);
        }

        const tsRes = analyzeComponentCohesion(
          [rootFile, policyFile],
          [
            [rootFile, policyFile],
            [policyFile, rootFile],
          ],
          new Map(),
          baseline
        );
        expect(tsRes.unbaselinedCycleComponents).toEqual([
          "metrics/(root)",
          "metrics/policy",
        ]);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "stale_comp_cycle_baseline in .lion/model.json flags broken baselined cycles with valid proofs and TS parity",
    {
      compSlug: slugArb,
    },
    ({ compSlug }) =>
      Effect.gen(function* () {
        const modelRaw = readFileSync(
          join(REPOSITORY, ".lion/model.json"),
          "utf8"
        );
        const staleCompA = `syn/${compSlug}staleA`;
        const staleCompB = `syn/${compSlug}staleB`;
        const fA = `packages/syn/src/${compSlug}staleA/one.ts`;
        const fB = `packages/syn/src/${compSlug}staleB/two.ts`;

        const modelExpr = yield* readJson(modelRaw);
        const db = new LogicDatabase();
        yield* run(modelExpr, stdlib, { database: db });
        // One-way edge (acyclic) while both components are listed in comp_cycle_baseline
        yield* run(
          [
            "fact",
            ["comp_cycle_baseline", staleCompA],
            ["comp_cycle_baseline", staleCompB],
            ["file_comp", fA, staleCompA],
            ["file_comp", fB, staleCompB],
            ["file_imports", fA, fB],
          ],
          stdlib,
          { database: db }
        );

        const staleRows = (yield* run(
          ["find", "?c", ["stale_comp_cycle_baseline", "?c"]],
          stdlib,
          { database: db }
        )) as readonly string[];
        expect(staleRows).toContain(staleCompA);
        expect(staleRows).toContain(staleCompB);

        const cert = yield* run(
          ["why", ["stale_comp_cycle_baseline", staleCompA]],
          stdlib,
          { database: db }
        );
        expect(
          yield* run(["proof/valid?", ["quote", cert]], stdlib, {
            database: db,
          })
        ).toBe(true);

        // Counterfactual assuming: re-closing the cycle removes both from stale_comp_cycle_baseline
        const remainingAfterCycle = (yield* run(
          [
            "assuming",
            ["fact", ["file_imports", fB, fA]],
            ["find", "?c", ["stale_comp_cycle_baseline", "?c"]],
          ],
          stdlib,
          { database: db }
        )) as readonly string[];
        expect(remainingAfterCycle).not.toContain(staleCompA);
        expect(remainingAfterCycle).not.toContain(staleCompB);

        // TS parity
        const tsRes = analyzeComponentCohesion(
          [fA, fB],
          [[fA, fB]],
          new Map(),
          new Set([staleCompA, staleCompB])
        );
        expect(tsRes.staleCycleBaselineComponents).toEqual(
          [staleCompA, staleCompB].sort()
        );
        expect(tsRes.unbaselinedCycleComponents).toEqual([]);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect(
    "evaluates formal proofs and TLA+ behavioral model (component-boundaries-tla.lion.json) with proof/valid? = true and injected-bug counterexamples",
    () =>
      Effect.gen(function* () {
        const raw = readFileSync(
          join(
            REPOSITORY,
            "packages/metrics/src/component-boundaries-tla.lion.json"
          ),
          "utf8"
        );
        const expr = yield* readJson(raw);
        const res = (yield* run(expr, stdlib)) as Record<string, unknown>;
        expect(res.surface_reach_in_blocked_proved).toBe(true);
        expect(res.surface_reach_in_blocked_valid).toBe(true);
        expect(res.exposed_facade_silences_gravity_well_proved).toBe(true);
        expect(res.exposed_facade_silences_gravity_well_valid).toBe(true);
        expect(res.cardinality_only_cycle_swap_proved).toBe(false);
        expect(res.cardinality_only_cycle_swap_counterexample).toBeDefined();
        expect(res.split_cluster_modularity_bounds_valid).toBe(true);
        expect(res.shrink_only_cycle_baseline_proved).toBe(true);
        expect(res.shrink_only_cycle_baseline_valid).toBe(true);
        expect(res.stale_cycle_baseline_tightening_proved).toBe(true);
        expect(res.stale_cycle_baseline_tightening_valid).toBe(true);
        expect(res.stale_baseline_bmc_caught_bug).toBe(true);
        expect(res.stale_baseline_bmc_trace_len).toBeGreaterThanOrEqual(2);
        expect(res.cycle_swap_bmc_caught_bug).toBe(true);
        expect(res.cycle_swap_bmc_trace_len).toBeGreaterThanOrEqual(2);
        expect(res.boundary_gate_refines_proved).toBe(true);
        expect(res.boundary_gate_refines_valid).toBe(true);
        expect(res.boundary_remediation_liveness_wf_proved).toBe(true);
        expect(res.boundary_remediation_liveness_wf_valid).toBe(true);
        expect(res.boundary_remediation_liveness_no_wf_proved).toBe(false);
      })
  );
});
