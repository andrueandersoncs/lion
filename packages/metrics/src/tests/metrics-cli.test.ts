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
import { runBwcCli } from "../../bwc.ts";
import {
  collectExtractedMutationWarnings,
  formatExtractedMutationWarnings,
  resolveSpecArgs,
  selectSpecs,
} from "../../extract.ts";
import { formatReanchorReport } from "../../mutate.ts";
import type { ReachMap } from "../affected.ts";
import { expandSpecTargets, mapPackagesOf } from "../affected-cli.ts";
import {
  findMutatedSourceParseErrors,
  findStaleMutations,
  type MutatedSourceParseError,
  type Mutation,
  type StaleMutationAnchor,
} from "../mutation.ts";
import { REPOSITORY } from "../sources.ts";
import { between, element, word } from "./generators.ts";

const REAL_SPECS = [
  "specs/calm-kernel.lion.json",
  "specs/spine-kernel.lion.json",
  "specs/prolly-kernel.lion.json",
  "specs/proof-kernel.lion.json",
] as const;

const EXPECTED_TARGETS: Readonly<Record<string, string>> = {
  "specs/calm-kernel.lion.json": "packages/core/src/logic/calm-kernel.ts",
  "specs/prolly-kernel.lion.json": "packages/core/src/logic/prolly-kernel.ts",
  "specs/proof-kernel.lion.json": "packages/core/src/logic/proof-kernel.ts",
  "specs/spine-kernel.lion.json": "packages/core/src/logic/spine-kernel.ts",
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

  it.prop(
    "formatExtractedMutationWarnings emits deterministic sorted stale and parse-error warning blocks iff non-empty",
    {
      parseEntries: Arbitrary.array(
        Arbitrary.all({
          diagCount: between(0, 3),
          fileIdx: between(0, 3),
          slug: word,
        }),
        { maxLength: 6 }
      ),
      staleEntries: Arbitrary.array(
        Arbitrary.all({
          fileIdx: between(0, 3),
          matches: element([0, 2]),
          slug: word,
        }),
        { maxLength: 6 }
      ),
    },
    ({ parseEntries, staleEntries }) => {
      const staleAnchors: StaleMutationAnchor[] = staleEntries.map(
        (entry, idx) => ({
          file: `packages/metrics/src/stale_${entry.fileIdx}.ts`,
          matches: entry.matches,
          name: `stale-${idx}-${entry.slug}`,
        })
      );
      const parseErrors: MutatedSourceParseError[] = parseEntries.map(
        (entry, idx) => {
          const file = `packages/metrics/src/parse_${entry.fileIdx}.ts`;
          const diagnostics = Array.from(
            { length: entry.diagCount },
            (_, dIdx) => `${file}:${dIdx + 1}: syntax error ${dIdx}`
          );
          return {
            diagnostics,
            file,
            name: `parse-${idx}-${entry.slug}`,
          };
        }
      );

      const lines = formatExtractedMutationWarnings(staleAnchors, parseErrors);
      const reversed = formatExtractedMutationWarnings(
        [...staleAnchors].reverse(),
        [...parseErrors].reverse()
      );
      expect(lines).toEqual(reversed);

      const joined = lines.join("\n");
      if (staleAnchors.length === 0 && parseErrors.length === 0) {
        expect(lines).toEqual([]);
        return;
      }

      const staleFiles = new Set(staleAnchors.map((a) => a.file));
      const parseFiles = new Set(parseErrors.map((e) => e.file));

      if (staleAnchors.length > 0) {
        expect(joined).toContain(
          `[WARN] ${staleAnchors.length} stale mutation anchor(s) across ${staleFiles.size} extracted file(s) in packages/metrics/src/mutations.ts:`
        );
        for (const file of staleFiles) {
          const count = staleAnchors.filter((a) => a.file === file).length;
          expect(lines).toContain(`  ${file}: ${count} stale`);
        }
      } else {
        expect(joined).not.toContain("stale mutation anchor(s)");
      }

      if (parseErrors.length > 0) {
        expect(joined).toContain(
          `[WARN] ${parseErrors.length} mutated source parse error(s) across ${parseFiles.size} extracted file(s) in packages/metrics/src/mutations.ts:`
        );
        for (const file of parseFiles) {
          const count = parseErrors.filter((e) => e.file === file).length;
          expect(lines).toContain(`  ${file}: ${count} parse error(s)`);
        }
        for (const err of parseErrors) {
          const expectedDiag =
            err.diagnostics[0] ?? "TypeScript parse diagnostic";
          const expectedExtra =
            err.diagnostics.length > 1
              ? ` (+${err.diagnostics.length - 1} more)`
              : "";
          expect(lines).toContain(
            `    - ${err.name}: ${expectedDiag}${expectedExtra}`
          );
        }
      } else {
        expect(joined).not.toContain("mutated source parse error(s)");
      }
    }
  );

  it.prop(
    "collectExtractedMutationWarnings surfaces findMutatedSourceParseErrors alongside findStaleMutations strictly for extracted targets",
    {
      cases: Arbitrary.array(
        Arbitrary.all({
          ext: element([".ts", ".tsx", ".json"] as const),
          inTarget: element([false, true]),
          kind: element([
            "valid",
            "stale",
            "unclosed-brace",
            "unclosed-paren",
          ] as const),
          slug: word,
          val: between(1, 50),
        }),
        { maxLength: 8, minLength: 1 }
      ),
    },
    ({ cases }) => {
      const files = new Map<string, string>();
      const targets = new Set<string>();
      const mutations: Mutation[] = cases.map((entry, idx) => {
        const file = `packages/metrics/src/synth_${idx}${entry.ext}`;
        if (entry.inTarget) {
          targets.add(file);
        }
        if (entry.ext === ".json") {
          files.set(file, `{"v": ${entry.val}}`);
          return {
            file,
            find:
              entry.kind === "stale" ? "missing_json_anchor" : `${entry.val}`,
            name: `json-${idx}-${entry.kind}`,
            replace: "{",
          };
        }
        const anchor = `({ value: arg + ${entry.val} })`;
        files.set(
          file,
          `export const fn_${entry.slug} = (arg: number) => ${anchor};\n`
        );
        let replace: string;
        switch (entry.kind) {
          case "valid":
            replace = `({ value: arg - ${entry.val} })`;
            break;
          case "unclosed-brace":
            replace = `({ value: arg + ${entry.val},`;
            break;
          case "unclosed-paren":
            replace = `({ value: arg + ${entry.val} }`;
            break;
          default:
            replace = "({ broken";
            break;
        }
        return {
          file,
          find: entry.kind === "stale" ? "missing_ts_anchor" : anchor,
          name: `ts-${idx}-${entry.kind}`,
          replace,
        };
      });

      const mutationMod = {
        findMutatedSourceParseErrors,
        findStaleMutations,
      };
      const readText = (file: string) => files.get(file);

      expect(
        collectExtractedMutationWarnings(
          mutationMod,
          mutations,
          ".",
          new Set(),
          readText
        )
      ).toEqual({
        parseErrors: [],
        staleAnchors: [],
        warnings: [],
      });

      const collected = collectExtractedMutationWarnings(
        mutationMod,
        mutations,
        ".",
        targets,
        readText
      );

      const expectedStaleNames = cases
        .map((entry, idx) => ({
          entry,
          name:
            entry.ext === ".json"
              ? `json-${idx}-${entry.kind}`
              : `ts-${idx}-${entry.kind}`,
        }))
        .filter(({ entry }) => entry.inTarget && entry.kind === "stale")
        .map(({ name }) => name);

      const expectedParseNames = cases
        .map((entry, idx) => ({
          entry,
          name:
            entry.ext === ".json"
              ? `json-${idx}-${entry.kind}`
              : `ts-${idx}-${entry.kind}`,
        }))
        .filter(
          ({ entry }) =>
            entry.inTarget &&
            entry.ext !== ".json" &&
            (entry.kind === "unclosed-brace" || entry.kind === "unclosed-paren")
        )
        .map(({ name }) => name);

      expect(collected.staleAnchors.map((a) => a.name)).toEqual(
        expectedStaleNames
      );
      expect(collected.parseErrors.map((e) => e.name)).toEqual(
        expectedParseNames
      );

      const joined = collected.warnings.join("\n");
      if (expectedStaleNames.length > 0) {
        expect(joined).toContain(
          `[WARN] ${expectedStaleNames.length} stale mutation anchor(s)`
        );
      } else {
        expect(joined).not.toContain("stale mutation anchor(s)");
      }
      if (expectedParseNames.length > 0) {
        expect(joined).toContain(
          `[WARN] ${expectedParseNames.length} mutated source parse error(s)`
        );
        for (const err of collected.parseErrors) {
          expect(joined).toContain(`- ${err.name}: ${err.diagnostics[0]}`);
        }
      } else {
        expect(joined).not.toContain("mutated source parse error(s)");
      }
    }
  );

  it("validates runBwcCli flags and executes the BWC matrix cleanly", async () => {
    await expect(runBwcCli(["--max-ms", "0"])).rejects.toThrow(
      "--max-ms must be a positive integer."
    );
    await expect(runBwcCli(["--unknown-bwc-flag"])).rejects.toThrow();
    expect(await runBwcCli(["--no-api-spec", "--max-ms", "2000"])).toBe(0);
  });
});
