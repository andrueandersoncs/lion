/**
 * Property-based tests for out-of-core `LsmSpine` reach-map queries and
 * declarative Lion `loop diff` metric deltas.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import type { LsmSpine } from "@lionlang/core/logic/spine";
import { Arbitrary, Effect, Schema } from "effect";
import type { ReachMap } from "../affected.ts";
import { load } from "../lion.ts";
import { diffMetricMaps } from "../loop-diff.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  buildSpilledReachIndex,
  DEFAULT_REACH_MEMTABLE_LIMIT,
  DEFAULT_REACH_PROLLY_OPTIONS,
  isSpilledIndexFresh,
  loadSpilledReachIndex,
  mapFingerprint,
  querySpilledAffected,
  saveSpilledReachIndex,
} from "../spine-reach.ts";

const fileIdxArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 24 }))
);
const numArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }))
);

const syntheticReachMap = (): ReachMap => ({
  commit: "abc123",
  tests: Array.from({ length: 25 }, (_, i) => ({
    functions: [
      [`packages/core/src/mod_${i}.ts`, `fn_${i}`],
      [`packages/core/src/shared_${i % 5}.ts`, `helper_${i % 5}`],
    ] as const,
    package: "packages/core",
    packages: ["packages/core"],
    reaches: [
      `packages/core/src/mod_${i}.ts`,
      `packages/core/src/shared_${i % 5}.ts`,
    ],
    repository: i === 24,
    seconds: 0.1,
    test: `packages/core/src/tests/t_${i}.test.ts`,
  })),
});

describe("out-of-core LsmSpine reach-map pushdown & loop diff", () => {
  it.effect.prop(
    "matches exact file, function, and repo-level test reach with zero spine hydration",
    { f1: fileIdxArb, f2: fileIdxArb },
    ({ f1, f2 }) =>
      Effect.gen(function* () {
        const map = syntheticReachMap();
        const index = yield* buildSpilledReachIndex(map, { memtableLimit: 6 });
        expect(index.spilledRelations).toEqual([
          "reached_file",
          "reached_fn",
          "reached_pkg",
        ]);
        expect(index.db.hydratedSpines.size).toBe(0);

        const targetFiles = [
          `packages/core/src/mod_${f1}.ts`,
          `packages/core/src/shared_${f2 % 5}.ts`,
        ];
        const result = yield* querySpilledAffected(index, {
          files: targetFiles,
        });

        // Compute ground truth in TypeScript
        const expected = new Set<string>();
        for (const t of map.tests) {
          if (t.repository || t.reaches.some((r) => targetFiles.includes(r))) {
            expected.add(t.test);
          }
        }
        expect(result.tests).toEqual([...expected].sort());
        expect(result.hydratedSpines).toBe(0);

        // Function-level pushdown query also keeps hydratedSpines === 0
        const fnRes = yield* querySpilledAffected(index, {
          files: [],
          functions: [[`packages/core/src/mod_${f1}.ts`, `fn_${f1}`]],
        });
        expect(fnRes.tests).toContain(
          `packages/core/src/tests/t_${f1}.test.ts`
        );
        expect(fnRes.tests).toContain("packages/core/src/tests/t_24.test.ts");
        expect(fnRes.hydratedSpines).toBe(0);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "cold-loads persisted on-disk LsmSpine reach map via FsObjectStore with zero spine hydration",
    { f1: fileIdxArb },
    ({ f1 }) =>
      Effect.gen(function* () {
        const dir = mkdtempSync(join(tmpdir(), "lion-reach-spine-"));
        try {
          const map = syntheticReachMap();
          yield* saveSpilledReachIndex(map, dir, { memtableLimit: 6 });

          const loaded = yield* loadSpilledReachIndex(dir);
          expect(loaded).toBeDefined();
          if (loaded === undefined) {
            return;
          }
          expect(loaded.db.hydratedSpines.size).toBe(0);
          expect(isSpilledIndexFresh(loaded, map)).toBe(true);
          expect(isSpilledIndexFresh(undefined, map)).toBe(false);
          expect(
            isSpilledIndexFresh(loaded, { ...map, commit: "different-commit" })
          ).toBe(false);
          const mutated: ReachMap = {
            ...map,
            tests: map.tests.map((t, i) =>
              i === f1
                ? { ...t, reaches: [...t.reaches, "packages/core/src/new.ts"] }
                : t
            ),
          };
          expect(mapFingerprint(mutated)).not.toBe(mapFingerprint(map));
          expect(isSpilledIndexFresh(loaded, mutated)).toBe(false);

          const res = yield* querySpilledAffected(loaded, {
            files: [`packages/core/src/mod_${f1}.ts`],
          });
          expect(res.tests).toContain(
            `packages/core/src/tests/t_${f1}.test.ts`
          );
          expect(res.tests).toContain("packages/core/src/tests/t_24.test.ts");
          expect(res.hydratedSpines).toBe(0);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "defaults to bulk memtable and coarse Prolly chunks (single run per relation, zero hydration, exact matches)",
    { f1: fileIdxArb, f2: fileIdxArb },
    ({ f1, f2 }) =>
      Effect.gen(function* () {
        expect(DEFAULT_REACH_MEMTABLE_LIMIT).toBeGreaterThanOrEqual(4096);
        expect(
          DEFAULT_REACH_PROLLY_OPTIONS.targetChunkEntries
        ).toBeGreaterThanOrEqual(256);
        const map = syntheticReachMap();
        const index = yield* buildSpilledReachIndex(map);
        expect(index.db.hydratedSpines.size).toBe(0);
        for (const rel of index.spilledRelations) {
          const spine = index.db.spines.get(rel) as LsmSpine | undefined;
          expect(spine?.stats().runCount).toBe(1);
        }
        const targetFiles = [
          `packages/core/src/mod_${f1}.ts`,
          `packages/core/src/shared_${f2 % 5}.ts`,
        ];
        const result = yield* querySpilledAffected(index, {
          files: targetFiles,
        });
        const expected = map.tests
          .filter(
            (t) =>
              t.repository || t.reaches.some((r) => targetFiles.includes(r))
          )
          .map((t) => t.test)
          .sort();
        expect(result.tests).toEqual(expected);
        expect(result.hydratedSpines).toBe(0);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "computes exact numeric metric deltas declaratively in Lion",
    { a1: numArb, a2: numArb, b1: numArb, b2: numArb },
    ({ a1, a2, b1, b2 }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const before = new Map<string, number>([
          ["code_lines", b1],
          ["hardest_fn", b2],
          ["unchanged_stat", 42],
        ]);
        const after = new Map<string, number>([
          ["code_lines", a1],
          ["hardest_fn", a2],
          ["unchanged_stat", 42],
        ]);
        const deltas = yield* diffMetricMaps(lion, before, after);
        expect(deltas.some((d) => d.question === "unchanged_stat")).toBe(false);

        const byQ = new Map(deltas.map((d) => [d.question, d]));
        if (a1 === b1) {
          expect(byQ.has("code_lines")).toBe(false);
        } else {
          expect(byQ.get("code_lines")?.delta).toBe(a1 - b1);
        }
        if (a2 === b2) {
          expect(byQ.has("hardest_fn")).toBe(false);
        } else {
          expect(byQ.get("hardest_fn")?.delta).toBe(a2 - b2);
        }
      }),
    { arbitrary: { runs: 15 } }
  );
});
