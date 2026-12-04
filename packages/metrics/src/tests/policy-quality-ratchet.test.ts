import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  CROSS_SPEC_CLONE_CEILING,
  CYCLIC_IMPORT_FILE_CEILING,
  collectQualityRatchetAtoms,
  countCyclicImportFiles,
  DUPLICATE_SPEC_EXPORT_CEILING,
  HANDWRITTEN_TS_CLONE_CEILING,
  MESSAGE_READINGS_CEILING,
  qualityRatchetExtension,
  UNEXTRACTED_SURFACE_BPS_CEILING,
} from "../policy/quality-ratchet.ts";
import { between, element } from "./generators.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

const withTempRepo = (fn: (root: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), "lion-quality-ratchet-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

describe("policy/quality-ratchet", () => {
  it.prop(
    "detects every spec missing a canonical kebab-case module field",
    {
      missingCount: between(1, 4),
      validCount: between(0, 4),
    },
    ({ missingCount, validCount }) => {
      withTempRepo((root) => {
        mkdirSync(join(root, "specs"), { recursive: true });
        mkdirSync(join(root, "packages/core/src"), { recursive: true });
        for (let i = 0; i < validCount; i++) {
          const target = `packages/core/src/valid-${i}.ts`;
          writeFileSync(
            join(root, target),
            `// Generated from specs/valid-${i}.lion.json\nexport const ok = 1;\n`,
            "utf8"
          );
          writeFileSync(
            join(root, "specs", `valid-${i}.lion.json`),
            JSON.stringify({
              description: "Valid test spec fixture.",
              functions: [],
              module: `valid-${i}`,
              target,
              tier: "compiled-module",
            }),
            "utf8"
          );
        }
        for (let i = 0; i < missingCount; i++) {
          const target = `packages/core/src/missing-${i}.ts`;
          writeFileSync(
            join(root, target),
            `// Generated from specs/missing-${i}.lion.json\nexport const ok = 1;\n`,
            "utf8"
          );
          writeFileSync(
            join(root, "specs", `missing-${i}.lion.json`),
            JSON.stringify({
              description: "Spec fixture missing module.",
              functions: [],
              target,
              tier: "compiled-module",
            }),
            "utf8"
          );
        }
        const atoms = collectQualityRatchetAtoms(root);
        const conformance = atoms.find(
          (a) => Array.isArray(a) && a[0] === "quality_spec_conformance"
        ) as readonly [string, number, number] | undefined;
        expect(conformance).toBeDefined();
        expect(conformance?.[1]).toBe(validCount + missingCount);
        expect(conformance?.[2]).toBe(validCount);
      });
    }
  );

  it.prop(
    "detects singular/plural message-rules topic splits for arbitrary stems",
    {
      stem: element(["proof", "schema", "rule", "query", "fact"]),
    },
    ({ stem }) => {
      withTempRepo((root) => {
        mkdirSync(join(root, "packages/metrics/src"), { recursive: true });
        writeFileSync(
          join(root, "packages/metrics/src/message-rules.json"),
          JSON.stringify([
            "begin",
            [
              "fact",
              ["stated", "r1", stem, ["quote", "singular rule"]],
              ["stated", "r2", `${stem}s`, ["quote", "plural rule"]],
            ],
          ]),
          "utf8"
        );
        const atoms = collectQualityRatchetAtoms(root);
        const splits = atoms.filter(
          (a) => Array.isArray(a) && a[0] === "quality_message_topic_split"
        );
        expect(splits.length).toBe(1);
      });
    }
  );

  it.prop(
    "counts duplicate cross-spec AST functions accurately and detects ceiling violations",
    {
      copies: between(2, 4),
    },
    ({ copies }) => {
      withTempRepo((root) => {
        mkdirSync(join(root, "specs"), { recursive: true });
        for (let i = 0; i < copies; i++) {
          writeFileSync(
            join(root, "specs", `dup-${i}.lion.json`),
            JSON.stringify({
              functions: [
                {
                  body: [
                    "begin",
                    ["define", "x", ["number/add", "a", "b"]],
                    ["define", "y", ["number/multiply", "x", 2]],
                    ["return", ["number/subtract", "y", "a"]],
                  ],
                  name: `fn_${i}`,
                  params: [
                    ["a", "number"],
                    ["b", "number"],
                  ],
                  returns: "number",
                },
              ],
              module: `dup-${i}`,
              target: `packages/core/src/dup-${i}.ts`,
            }),
            "utf8"
          );
        }
        const atoms = collectQualityRatchetAtoms(root);
        const cloneAtom = atoms.find(
          (a) => Array.isArray(a) && a[0] === "quality_cross_spec_clone_count"
        ) as readonly [string, number, number] | undefined;
        expect(cloneAtom?.[1]).toBe(1);
        expect(cloneAtom?.[2]).toBe(CROSS_SPEC_CLONE_CEILING);
      });
    }
  );

  it.prop(
    "detects circular import SCCs of arbitrary length n >= 2 and reports 0 on acyclic chains",
    {
      n: between(2, 8),
    },
    ({ n }) => {
      const files = Array.from({ length: n }, (_, i) => `f${i}.ts`);
      const dagEdges = files
        .slice(0, -1)
        .map((f, i) => [f, files[i + 1] ?? ""] as const);
      expect(countCyclicImportFiles(files, dagEdges)).toBe(0);
      const cycleEdges = [
        ...dagEdges,
        [files[n - 1] ?? "", files[0] ?? ""] as const,
      ];
      expect(countCyclicImportFiles(files, cycleEdges)).toBe(n);
    }
  );

  it("enforces zero missing modules, zero topic splits, and ratcheted clone and cycle ceilings on live repository", () => {
    const atoms = collectQualityRatchetAtoms(REPO_ROOT);
    const conformance = atoms.find(
      (a) => Array.isArray(a) && a[0] === "quality_spec_conformance"
    ) as readonly [string, number, number] | undefined;
    const specClones = atoms.find(
      (a) => Array.isArray(a) && a[0] === "quality_cross_spec_clone_count"
    ) as readonly [string, number, number] | undefined;
    const tsClones = atoms.find(
      (a) => Array.isArray(a) && a[0] === "quality_handwritten_ts_clone_count"
    ) as readonly [string, number, number] | undefined;
    const cyclic = atoms.find(
      (a) => Array.isArray(a) && a[0] === "quality_cyclic_import_count"
    ) as readonly [string, number, number] | undefined;
    const dupExports = atoms.find(
      (a) => Array.isArray(a) && a[0] === "quality_duplicate_spec_export_count"
    ) as readonly [string, number, number] | undefined;
    const msgReadings = atoms.find(
      (a) => Array.isArray(a) && a[0] === "quality_message_readings_count"
    ) as readonly [string, number, number] | undefined;
    const unextracted = atoms.find(
      (a) => Array.isArray(a) && a[0] === "quality_unextracted_surface_bps"
    ) as readonly [string, number, number] | undefined;
    const topicSplits = atoms.filter(
      (a) => Array.isArray(a) && a[0] === "quality_message_topic_split"
    );

    expect(qualityRatchetExtension.name).toBe("quality-ratchet");
    expect(conformance?.[1]).toBeGreaterThan(200);
    expect(conformance?.[2]).toBe(conformance?.[1]);
    expect(topicSplits).toEqual([]);
    expect(specClones?.[1]).toBeLessThanOrEqual(CROSS_SPEC_CLONE_CEILING);
    expect(tsClones?.[1]).toBeLessThanOrEqual(HANDWRITTEN_TS_CLONE_CEILING);
    expect(cyclic?.[1]).toBeLessThanOrEqual(CYCLIC_IMPORT_FILE_CEILING);
    expect(dupExports?.[1]).toBeLessThanOrEqual(DUPLICATE_SPEC_EXPORT_CEILING);
    expect(msgReadings?.[1]).toBeLessThanOrEqual(MESSAGE_READINGS_CEILING);
    expect(unextracted?.[1]).toBeLessThanOrEqual(
      UNEXTRACTED_SURFACE_BPS_CEILING
    );
  });

  it.prop(
    "computes quality_unextracted_surface_bps accurately from generated vs handwritten package TS files",
    {
      generated: between(1, 5),
      handwritten: between(0, 5),
    },
    ({ generated, handwritten }) => {
      withTempRepo((root) => {
        mkdirSync(join(root, "packages/core/src"), { recursive: true });
        for (let i = 0; i < generated; i++) {
          writeFileSync(
            join(root, `packages/core/src/gen-${i}.ts`),
            `// Generated from specs/gen-${i}.lion.json\nexport const g${i} = ${i};\n`,
            "utf8"
          );
        }
        for (let i = 0; i < handwritten; i++) {
          writeFileSync(
            join(root, `packages/core/src/hand-${i}.ts`),
            `export const h${i} = ${i};\n`,
            "utf8"
          );
        }
        const atoms = collectQualityRatchetAtoms(root);
        const unextracted = atoms.find(
          (a) => Array.isArray(a) && a[0] === "quality_unextracted_surface_bps"
        ) as readonly [string, number, number] | undefined;
        const expectedBps = Math.round(
          (handwritten * 10_000) / (generated + handwritten)
        );
        expect(unextracted?.[1]).toBe(expectedBps);
        expect(unextracted?.[2]).toBe(UNEXTRACTED_SURFACE_BPS_CEILING);
      });
    }
  );
});
