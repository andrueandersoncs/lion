/**
 * Property-based tests for Lion's modular `tcb-safe-boundary` policy invariant
 * (`policy/invariants/tcb-safe-boundary.json` + `policy/tcb-manifest.json`),
 * verifying audited assume-safe TCB boundary manifests, pure safe-mode LOC
 * surface floors (>= 66% LOC, <= 34% TCB), and live capability probe parity.
 */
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
import { Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  type AssumeSafeTcbManifest,
  auditAssumeSafeTcbManifest,
  collectTcbSafeBoundaryAtoms,
  TCB_MANIFEST_PATH,
  tcbSafeBoundaryExtension,
} from "../policy/tcb-safe-boundary.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const makeTempCoreRepo = (
  pureLines: number,
  tcbLines: number,
  opts: {
    readonly includeUnlisted?: boolean;
    readonly manifest?: AssumeSafeTcbManifest | null;
  }
): string => {
  const root = mkdtempSync(join(tmpdir(), "lion-tcb-boundary-"));
  mkdirSync(join(root, "packages/core/src"), { recursive: true });
  mkdirSync(join(root, "policy"), { recursive: true });

  const pureBody = [
    "// Generated from specs/example.lion.json by `bun run extract`. Do not edit by hand.",
    ...Array.from(
      { length: Math.max(1, pureLines - 1) },
      (_, i) => `export const p${i} = ${i};`
    ),
  ].join("\n");
  writeFileSync(join(root, "packages/core/src/generated.ts"), pureBody, "utf8");

  const tcbBody = Array.from(
    { length: Math.max(1, tcbLines) },
    (_, i) => `export const t${i} = ${i};`
  ).join("\n");
  writeFileSync(
    join(root, "packages/core/src/tcb-primitive.ts"),
    tcbBody,
    "utf8"
  );

  if (opts.includeUnlisted) {
    writeFileSync(
      join(root, "packages/core/src/unlisted-host.ts"),
      "export const extra = 1;\n",
      "utf8"
    );
  }

  if (opts.manifest !== null && opts.manifest !== undefined) {
    writeFileSync(
      join(root, TCB_MANIFEST_PATH),
      JSON.stringify(opts.manifest, null, 2),
      "utf8"
    );
  }
  return root;
};

describe("tcb-safe-boundary modular policy invariant", () => {
  it.effect.prop(
    "detects unlisted handwritten core files, stale entries, empty justifications, maxLoc breaches, and pure surface budget violations with actionable hints",
    {
      unlisted: Schema.Boolean,
      stale: Schema.Boolean,
      emptyJustification: Schema.Boolean,
      locOverBudget: Schema.Boolean,
      surfaceOverTcbPct: Schema.Boolean,
    },
    ({
      unlisted,
      stale,
      emptyJustification,
      locOverBudget,
      surfaceOverTcbPct,
    }) =>
      Effect.gen(function* () {
        const tcbLines = surfaceOverTcbPct ? 50 : 10;
        const pureLines = surfaceOverTcbPct ? 50 : 90;
        const maxLoc = locOverBudget ? tcbLines - 1 : tcbLines + 10;
        const boundaries = [
          {
            justification: emptyJustification ? "   " : "Audited host boundary",
            kind: "host-primitive",
            maxLoc,
            path: "packages/core/src/tcb-primitive.ts",
          },
          ...(stale
            ? [
                {
                  justification: "Removed legacy file",
                  kind: "host-primitive",
                  maxLoc: 50,
                  path: "packages/core/src/deleted-file.ts",
                },
              ]
            : []),
        ];
        const manifest: AssumeSafeTcbManifest = {
          assumeSafeBoundaries: boundaries,
          maxAssumeSafeLocPct: 34,
          minPureSurfaceLocPct: 66,
          package: "@lionlang/core",
          version: 1,
        };
        const root = makeTempCoreRepo(pureLines, tcbLines, {
          includeUnlisted: unlisted,
          manifest,
        });
        try {
          const audit = auditAssumeSafeTcbManifest(root, manifest);
          expect(audit.unlistedFiles.length > 0).toBe(unlisted);
          expect(audit.staleEntries.length > 0).toBe(stale);
          expect(audit.missingJustification.length > 0).toBe(
            emptyJustification
          );
          expect(audit.locExceeded.length > 0).toBe(locOverBudget);
          expect(audit.assumeSafeLocPct > 34).toBe(surfaceOverTcbPct);

          const lion = yield* load(join(REPOSITORY, CORE));
          const atoms = collectTcbSafeBoundaryAtoms(root);
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            extraAtoms: atoms,
          });
          const kinds = new Set(report.violations.map((v) => v.kind));
          expect(kinds.has("tcb-unlisted-core-file")).toBe(unlisted);
          expect(kinds.has("tcb-stale-manifest-entry")).toBe(stale);
          expect(kinds.has("tcb-missing-justification")).toBe(
            emptyJustification
          );
          expect(kinds.has("tcb-entry-loc-exceeded")).toBe(locOverBudget);
          expect(kinds.has("tcb-surface-budget-exceeded")).toBe(
            surfaceOverTcbPct
          );
          for (const v of report.violations) {
            if (v.kind.startsWith("tcb-")) {
              expect(formatPolicyHint(v)).toBeDefined();
            }
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 24 } }
  );

  it.effect(
    "flags missing policy/tcb-manifest.json when packages/core/src exists and returns [] for empty temp dirs",
    () =>
      Effect.gen(function* () {
        const emptyRoot = mkdtempSync(join(tmpdir(), "lion-tcb-empty-"));
        const missingManifestRoot = makeTempCoreRepo(90, 10, {
          manifest: null,
        });
        try {
          expect(collectTcbSafeBoundaryAtoms(emptyRoot)).toEqual([]);
          const lion = yield* load(join(REPOSITORY, CORE));
          const atoms = collectTcbSafeBoundaryAtoms(missingManifestRoot);
          const report = yield* evaluateRepoPolicy(lion, policyProgram, {
            ...emptyFacts(),
            extraAtoms: atoms,
          });
          const tcbViolations = report.violations.filter((v) =>
            v.kind.startsWith("tcb-")
          );
          expect(tcbViolations.map((v) => v.kind)).toEqual([
            "tcb-manifest-missing",
          ]);
        } finally {
          rmSync(emptyRoot, { force: true, recursive: true });
          rmSync(missingManifestRoot, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "live repository passes tcb-safe-boundary policy with zero violations and satisfies live probe cap-gp-static-capability-escape-lint",
    () =>
      Effect.gen(function* () {
        expect(tcbSafeBoundaryExtension.name).toBe("tcb-safe-boundary");
        const manifest = JSON.parse(
          readFileSync(join(REPOSITORY, TCB_MANIFEST_PATH), "utf8")
        ) as AssumeSafeTcbManifest;
        const audit = auditAssumeSafeTcbManifest(REPOSITORY, manifest);
        expect(audit.pureSurfaceLocPct).toBeGreaterThanOrEqual(66);
        expect(audit.assumeSafeLocPct).toBeLessThanOrEqual(34);
        expect(audit.unlistedFiles).toEqual([]);
        expect(audit.staleEntries).toEqual([]);
        expect(audit.missingJustification).toEqual([]);
        expect(audit.locExceeded).toEqual([]);

        const lion = yield* load(join(REPOSITORY, CORE));
        const atoms = collectTcbSafeBoundaryAtoms(REPOSITORY);
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: atoms,
        });
        const tcbViolations = report.violations.filter((v) =>
          v.kind.startsWith("tcb-")
        );
        expect(tcbViolations).toEqual([]);

        // Verify live capability probe `cap-gp-static-capability-escape-lint`
        const lintSrc = readFileSync(
          join(REPOSITORY, "packages/core/src/analysis/lint.ts"),
          "utf8"
        );
        const checksSrc = readFileSync(
          join(REPOSITORY, "packages/core/src/analysis/checks.ts"),
          "utf8"
        );
        expect(
          lintSrc.includes("escaped_capability") ||
            lintSrc.includes("delay_capture_escape")
        ).toBe(true);
        expect(
          lintSrc.includes("assume_safe") || checksSrc.includes("assumeSafe")
        ).toBe(true);
      })
  );
});
