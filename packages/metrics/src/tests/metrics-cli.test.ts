/**
 * Property-based tests for pure CLI helpers exported by `packages/metrics/affected.ts`
 * and `packages/metrics/extract.ts`, ensuring those entrypoints are directly covered
 * and reached in the reach map without triggering unrelated package-wide fallbacks.
 */
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary } from "effect";
import { computeSharedVitestConfig } from "../../../../vitest.shared.ts";
import { parseAffectedArgs } from "../../affected.ts";
import { resolveSpecArgs, selectSpecs } from "../../extract.ts";
import { formatReanchorReport } from "../../mutate.ts";
import type { ReachMap } from "../affected.ts";
import { expandSpecTargets, mapPackagesOf } from "../affected-cli.ts";
import { REPOSITORY } from "../sources.ts";
import { between, element, word } from "./generators.ts";

const REAL_SPECS = [
  "specs/model.lion.json",
  "specs/spine.lion.json",
  "specs/prolly.lion.json",
  "specs/terms.lion.json",
] as const;

const EXPECTED_TARGETS: Readonly<Record<string, string>> = {
  "specs/model.lion.json": "packages/core/src/logic/model.ts",
  "specs/prolly.lion.json": "packages/core/src/logic/prolly.ts",
  "specs/spine.lion.json": "packages/core/src/logic/spine.ts",
  "specs/terms.lion.json": "packages/core/src/logic/terms.ts",
};

describe("metrics CLI entrypoints (affected.ts & extract.ts)", () => {
  it.prop(
    "expandSpecTargets preserves every input file and appends each real spec's generated TS target",
    {
      extras: Arbitrary.array(word, { maxLength: 3 }),
      specs: Arbitrary.array(element(REAL_SPECS), { maxLength: 4 }),
    },
    ({ extras, specs }) => {
      const input = [
        ...specs,
        ...extras.map((name) => `packages/a/${name}.ts`),
      ];
      const expanded = expandSpecTargets(input);
      for (const file of input) {
        expect(expanded).toContain(file);
      }
      for (const spec of specs) {
        expect(expanded).toContain(EXPECTED_TARGETS[spec]);
      }
      expect(expanded.length).toBe(new Set(expanded).size);
    }
  );

  it.prop(
    "mapPackagesOf collects the unique union of test.package and test.packages across any ReachMap",
    {
      pkgs: Arbitrary.array(
        element(["packages/a", "packages/b", "packages/c"]),
        {
          maxLength: 5,
          minLength: 1,
        }
      ),
    },
    ({ pkgs }) => {
      const reachMap: ReachMap = {
        commit: "abc1234",
        tests: pkgs.map((pkg, idx) => ({
          package: pkg,
          packages: pkgs.slice(0, idx + 1),
          reaches: [],
          repository: false,
          seconds: 1,
          test: `${pkg}/src/tests/t_${idx}.test.ts`,
        })),
      };
      expect([...mapPackagesOf(reachMap)].sort()).toEqual(
        [...new Set(pkgs)].sort()
      );
      expect(
        parseAffectedArgs(["--run", "--no-cache", "--only", "a.test.ts"])
      ).toMatchObject({
        noCache: true,
        only: "a.test.ts",
        run: true,
      });
    }
  );

  it.prop(
    "resolveSpecArgs and selectSpecs resolve explicit --spec flags to absolute paths under REPOSITORY",
    {
      specs: Arbitrary.array(element(REAL_SPECS), {
        maxLength: 3,
        minLength: 1,
      }),
    },
    ({ specs }) => {
      const argv = specs.flatMap((spec) => ["--spec", spec]);
      const resolved = resolveSpecArgs(argv);
      expect(resolved).toEqual(specs.map((spec) => resolve(REPOSITORY, spec)));
      expect(selectSpecs(argv, true)).toEqual(resolved);
      expect(selectSpecs(["--check"], false)).toBeUndefined();
    }
  );

  it.prop(
    "formatReanchorReport summarizes recoverable and manual counts and includes spec annotations",
    {
      manualCount: between(0, 3),
      recoverableCount: between(0, 3),
      slug: word,
    },
    ({ manualCount, recoverableCount, slug }) => {
      const lines = formatReanchorReport({
        manual: Array.from({ length: manualCount }, (_, idx) => ({
          file: `packages/core/src/logic/${slug}.ts`,
          find: `fn(${idx})`,
          name: `manual-${idx}`,
          spec: `specs/${slug}.lion.json`,
        })),
        recoverable: Array.from({ length: recoverableCount }, (_, idx) => ({
          file: `packages/core/src/logic/${slug}.ts`,
          name: `auto-${idx}`,
          nextFind: `((fn(${idx})))`,
          previousFind: `fn(${idx})`,
        })),
      });
      const joined = lines.join("\n");
      expect(lines[0]).toContain(`${recoverableCount} auto-recoverable`);
      expect(lines[0]).toContain(`${manualCount} manual`);
      if (manualCount > 0) {
        expect(joined).toContain(`from specs/${slug}.lion.json`);
      }
    }
  );

  it.prop(
    "computeSharedVitestConfig scales testTimeout monotonically under load and throttles maxWorkers only above 1.5x cores",
    {
      baseMs: between(10_000, 300_000),
      cpuCount: between(1, 32),
      loadA: between(0, 160),
      loadB: between(0, 160),
      maxScale: between(1, 5),
    },
    ({ baseMs, cpuCount, loadA, loadB, maxScale }) => {
      const low = Math.min(loadA, loadB);
      const high = Math.max(loadA, loadB);
      const cLow = computeSharedVitestConfig(low, cpuCount, baseMs, maxScale);
      const cHigh = computeSharedVitestConfig(high, cpuCount, baseMs, maxScale);
      const upper = Math.ceil(baseMs * maxScale);

      expect(cLow.fsModuleCache).toBe(true);
      expect(cLow.testTimeout).toBeGreaterThanOrEqual(baseMs);
      expect(cLow.testTimeout).toBeLessThanOrEqual(upper);
      expect(cHigh.testTimeout).toBeGreaterThanOrEqual(cLow.testTimeout);
      expect(cHigh.testTimeout).toBeLessThanOrEqual(upper);
      if (low <= cpuCount) {
        expect(cLow.testTimeout).toBe(baseMs);
        expect(cLow.maxWorkers).toBeUndefined();
      }
      if (high / cpuCount > 1.5) {
        expect(cHigh.maxWorkers).toBeDefined();
        expect(cHigh.maxWorkers).toBeGreaterThanOrEqual(2);
      }
    }
  );
});
