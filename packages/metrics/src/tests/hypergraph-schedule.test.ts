/**
 * Property-based tests for the outer-package Lion hypergraph schedule, partial-cut,
 * and transfer-move verifier library (`packages/examples/hypergraph-schedule.json`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const libraryPath = join(
  REPOSITORY,
  "packages/examples/hypergraph-schedule.json"
);
const libraryProgram = JSON.parse(
  readFileSync(libraryPath, "utf8")
) as unknown[];
// Extract only the schema/relation/rule definitions (before the demo facts) for property tests.
const libraryRules = libraryProgram.filter(
  (form) =>
    Array.isArray(form) &&
    (form[0] === "schema" || form[0] === "relation" || form[0] === "rule")
);

const dirArb = Schema.Literals(["forward", "reverse"]);
const shapeArb = Schema.Literals(["q*d", "m*f", "b*h"]);
const bytesArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 100_000, minimum: 1 }))
);

describe("outer hypergraph-schedule Lion library", () => {
  it.effect.prop(
    "example program verifies valid schedule, catches counterfactual opposite-direction cycles, validates partial cuts, and proves glue equivalence",
    { _tick: Schema.Literal(1) },
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const out = (yield* lion.run(libraryProgram, lion.stdlib, {
          database: new lion.LogicDatabase(),
        })) as {
          readonly counterfactualCycleConflicts: readonly unknown[];
          readonly cutDuplicateDrops: readonly unknown[];
          readonly cutShapeMismatches: readonly unknown[];
          readonly cutUnmatchedGrabs: readonly unknown[];
          readonly glueEquivalenceProved: boolean;
          readonly glueEquivalenceValid: boolean;
          readonly scheduleConflicts: readonly unknown[];
          readonly tapeBytes: readonly {
            readonly bytes: number;
            readonly expr: string;
          }[];
          readonly unifiedAfter: readonly {
            readonly dom: string;
            readonly label: string;
          }[];
          readonly unifiedBefore: readonly {
            readonly dom: string;
            readonly label: string;
          }[];
        };
        expect(out.scheduleConflicts).toEqual([]);
        expect(out.counterfactualCycleConflicts.length).toBeGreaterThan(0);
        expect(out.cutUnmatchedGrabs).toEqual([]);
        expect(out.cutShapeMismatches).toEqual([]);
        expect(out.cutDuplicateDrops).toEqual([]);
        expect(out.unifiedBefore[0]?.dom).toBe("u-qk");
        expect(out.unifiedAfter[0]?.dom).toBe("u-qk");
        expect(out.unifiedBefore[0]?.label).toBe(out.unifiedAfter[0]?.label);
        const byExpr = new Map(out.tapeBytes.map((r) => [r.expr, r.bytes]));
        expect(byExpr.get("recompute")).toBeLessThan(byExpr.get("naive") ?? 0);
        expect(out.glueEquivalenceProved).toBe(true);
        expect(out.glueEquivalenceValid).toBe(true);
      }),
    { arbitrary: { runs: 1 } }
  );

  it.effect.prop(
    "phase_direction_conflict holds iff two mutually reachable chains have opposite directions",
    {
      d0: dirArb,
      d1: dirArb,
      hasBackEdge: Schema.Boolean,
    },
    ({ d0, d1, hasBackEdge }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const facts: unknown[] = [
          ["chain", "c0", d0],
          ["chain", "c1", d1],
          ["chain_transfer", "s01", "c0", "c1", 16],
        ];
        if (hasBackEdge) {
          facts.push(["chain_transfer", "s10", "c1", "c0", 16]);
        }
        const conflicts = (yield* lion.run(
          [
            "begin",
            ...libraryRules,
            ["fact", ...facts],
            ["query", ["phase_direction_conflict", "?a", "?b"]],
          ],
          lion.stdlib,
          { database: new lion.LogicDatabase() }
        )) as readonly unknown[];
        const expectedConflict = hasBackEdge && d0 !== d1;
        expect(conflicts.length > 0).toBe(expectedConflict);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "partial-cut verification detects unmatched grabs, shape mismatches, and duplicate drops against an independent model",
    {
      dropExists: Schema.Boolean,
      dropShape: shapeArb,
      dupDrop: Schema.Boolean,
      grabShape: shapeArb,
      tapeBytesA: bytesArb,
      tapeBytesB: bytesArb,
    },
    ({ dropExists, dropShape, dupDrop, grabShape, tapeBytesA, tapeBytesB }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const facts: unknown[] = [
          ["cut_grab", "main", "slot-x", "u-grab", grabShape],
          ["hyperedge", "eA", "op1", "matmul", "u0", "u1", 10],
          ["transfer_wire", "eA", "t1", "u1", "u2", tapeBytesA],
          ["hyperedge", "eB", "op1", "matmul", "u1", "u2", 10],
          ["transfer_wire", "eB", "t1", "u0", "u1", tapeBytesB],
        ];
        if (dropExists) {
          facts.push(["cut_drop", "params", "slot-x", "u-drop", dropShape]);
          if (dupDrop) {
            facts.push(["cut_drop", "seeds", "slot-x", "u-drop2", dropShape]);
          }
        }
        const res = (yield* lion.run(
          [
            "begin",
            ...libraryRules,
            ["fact", ...facts],
            {
              dupDrops: [
                "query",
                ["partial_cut_duplicate_drop", "?s", "?c1", "?c2"],
              ],
              mismatches: [
                "query",
                ["partial_cut_shape_mismatch", "?s", "?ds", "?gs"],
              ],
              unmatched: [
                "query",
                ["partial_cut_unmatched_grab", "?c", "?s", "?u"],
              ],
              unifiedA: [
                "query",
                ["unified_edge", "eA", "?id", "?lbl", "?dom", "?cod"],
              ],
              unifiedB: [
                "query",
                ["unified_edge", "eB", "?id", "?lbl", "?dom", "?cod"],
              ],
            },
          ],
          lion.stdlib,
          { database: new lion.LogicDatabase() }
        )) as {
          readonly dupDrops: readonly unknown[];
          readonly mismatches: readonly unknown[];
          readonly unmatched: readonly unknown[];
          readonly unifiedA: readonly { readonly dom: string }[];
          readonly unifiedB: readonly { readonly dom: string }[];
        };
        expect(res.unmatched.length > 0).toBe(!dropExists);
        expect(res.mismatches.length > 0).toBe(
          dropExists && dropShape !== grabShape
        );
        expect(res.dupDrops.length > 0).toBe(dropExists && dupDrop);
        // Transfer move preserves canonical domain UID `u0` on both sides.
        expect(res.unifiedA[0]?.dom).toBe("u0");
        expect(res.unifiedB[0]?.dom).toBe("u0");
      }),
    { arbitrary: { runs: 20 } }
  );
});
