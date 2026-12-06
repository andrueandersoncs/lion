/**
 * Property-based tests for Lion's modular `spec-proof-trust` policy invariant
 * (`policy/invariants/spec-proof-trust.json`), enforcing zero `runtimeOnly`
 * bypasses, `(proved: true, proof/valid?: true)` certification headers, and
 * wire record round-trip proofs across `verified-kernel` specs.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditVerifiedKernelTrust,
  collectSpecProofTrustAtoms,
  countCertifiedHeaderTheorems,
  hasWireRoundTripTheorem,
  specProofTrustExtension,
} from "../policy/spec-proof-trust.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const specNameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{2,14}$/))
);

const theoremCountArb = Arbitrary.schema(
  Schema.Number.check(
    Schema.isInt(),
    Schema.isBetween({ maximum: 6, minimum: 0 })
  )
);

const makeHeader = (certifiedCount: number): string => {
  const lines = Array.from(
    { length: certifiedCount },
    (_, i) =>
      ` * - [prove] theorem_${i} holds (proved: true, proof/valid?: true)`
  );
  return `/**\n * Formally verified in Lion (\`proof/valid?\` = true):\n${lines.join("\n")}\n */\nexport const x = 1;\n`;
};

describe("spec-proof-trust modular policy invariant", () => {
  it.prop(
    "auditVerifiedKernelTrust detects exact runtimeOnly and uncertified theorem counts",
    {
      certified: theoremCountArb,
      name: specNameArb,
      runtimeOnly: Arbitrary.schema(
        Schema.Number.check(
          Schema.isInt(),
          Schema.isBetween({ maximum: 3, minimum: 0 })
        )
      ),
      theorems: theoremCountArb,
    },
    ({ certified, name, runtimeOnly, theorems }) => {
      const spec = {
        functions: Array.from({ length: runtimeOnly }, () => ({
          runtimeOnly: true,
        })),
        target: `packages/core/src/logic/${name}.ts`,
        theorems: Array.from({ length: theorems }, (_, i) => ({
          name: `thm-${i}`,
        })),
        tier: "verified-kernel",
      };
      const header = makeHeader(certified);
      expect(countCertifiedHeaderTheorems(header)).toBe(certified);
      const record = auditVerifiedKernelTrust(
        `specs/${name}.lion.json`,
        spec,
        header
      );
      expect(record).toBeDefined();
      expect(record?.runtimeOnlyCount).toBe(runtimeOnly);
      expect(record?.theoremCount).toBe(theorems);
      expect(record?.uncertifiedCount).toBe(Math.max(0, theorems - certified));
    }
  );

  it.effect.prop(
    "Datalog invariant flags runtimeOnly bypasses, uncertified headers, zero-theorem kernels, and missing wire round-trip proofs",
    {
      hasRoundTrip: Schema.Boolean,
      name: specNameArb,
      runtimeOnly: Arbitrary.schema(
        Schema.Number.check(
          Schema.isInt(),
          Schema.isBetween({ maximum: 2, minimum: 0 })
        )
      ),
      theorems: Arbitrary.schema(
        Schema.Number.check(
          Schema.isInt(),
          Schema.isBetween({ maximum: 4, minimum: 0 })
        )
      ),
      uncertified: Arbitrary.schema(
        Schema.Number.check(
          Schema.isInt(),
          Schema.isBetween({ maximum: 2, minimum: 0 })
        )
      ),
    },
    ({ hasRoundTrip, name, runtimeOnly, theorems, uncertified }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const extraAtoms: unknown[] = [
          [
            "verified_kernel_trust",
            ["quote", `specs/${name}.lion.json`],
            ["quote", `packages/core/src/logic/${name}.ts`],
            theorems,
            runtimeOnly,
            uncertified,
          ],
          ["wire_kernel_roundtrip", hasRoundTrip],
        ];
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms,
        });
        const kinds = new Set(report.violations.map((v) => v.kind));
        expect(kinds.has("spec-proof-trust-runtime-only")).toBe(
          runtimeOnly > 0
        );
        expect(kinds.has("spec-proof-trust-unverified-header")).toBe(
          uncertified > 0
        );
        expect(kinds.has("spec-proof-trust-missing-theorems")).toBe(
          theorems === 0
        );
        expect(kinds.has("spec-proof-trust-wire-roundtrip")).toBe(
          !hasRoundTrip
        );
        for (const v of report.violations) {
          if (v.kind.startsWith("spec-proof-trust-")) {
            const hint = formatPolicyHint(v);
            expect(hint).toBeDefined();
            expect((hint ?? "").length).toBeGreaterThan(0);
          }
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "live repository passes spec-proof-trust policy with zero violations",
    { _tick: Schema.Literal(1) },
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const atoms = collectSpecProofTrustAtoms(REPOSITORY);
        expect(atoms.length).toBeGreaterThan(40);
        expect(specProofTrustExtension.name).toBe("spec-proof-trust");
        expect(
          hasWireRoundTripTheorem({
            theorems: [{ name: "wire record round-trip bijection" }],
          })
        ).toBe(true);
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: atoms,
        });
        const trustViolations = report.violations.filter((v) =>
          v.kind.startsWith("spec-proof-trust-")
        );
        expect(trustViolations).toEqual([]);
      }),
    { arbitrary: { runs: 1 } }
  );

  it.prop(
    "delegates spec discovery to listSpecFilesRecursive (recursively audits nested verified-kernel specs in sorted POSIX order, skips dotfiles/dotdirs, tolerates invalid JSON and missing specs/)",
    {
      dirA: identArb,
      dirB: identArb,
      sym: identArb,
    },
    ({ dirA, dirB, sym }) => {
      const emptyRoot = mkdtempSync(join(tmpdir(), "lion-proof-trust-empty-"));
      try {
        expect(collectSpecProofTrustAtoms(emptyRoot)).toEqual([]);
      } finally {
        rmSync(emptyRoot, { force: true, recursive: true });
      }

      const root = mkdtempSync(join(tmpdir(), "lion-spec-walk-proof-trust-"));
      try {
        const makeKernelSpec = (name: string) =>
          JSON.stringify({
            functions: [],
            target: `packages/metrics/src/${name}.ts`,
            theorems: [{ name: `thm_${name}` }],
            tier: "verified-kernel",
          });

        const firstDir = `a_${dirA}`;
        const secondDir = `z_${dirB}`;
        mkdirSync(join(root, "specs", secondDir), { recursive: true });
        mkdirSync(join(root, "specs", firstDir), { recursive: true });
        mkdirSync(join(root, "specs", ".hidden"), { recursive: true });
        mkdirSync(join(root, "packages", "metrics", "src"), {
          recursive: true,
        });

        writeFileSync(
          join(root, "specs", secondDir, `z_${sym}.lion.json`),
          makeKernelSpec(`z_${sym}`)
        );
        writeFileSync(
          join(root, "specs", firstDir, `a_${sym}.lion.json`),
          makeKernelSpec(`a_${sym}`)
        );
        writeFileSync(
          join(root, "specs", "wire-kernel.lion.json"),
          JSON.stringify({
            functions: [],
            target: "packages/metrics/src/wire-kernel.ts",
            theorems: [{ name: "wire record round-trip" }],
            tier: "verified-kernel",
          })
        );
        writeFileSync(
          join(root, "specs", ".hidden", `${sym}.lion.json`),
          makeKernelSpec(`hidden_${sym}`)
        );
        writeFileSync(
          join(root, "specs", `.dot_${sym}.lion.json`),
          makeKernelSpec(`dot_${sym}`)
        );
        writeFileSync(
          join(root, "specs", firstDir, "broken.lion.json"),
          "{not valid json"
        );
        writeFileSync(
          join(root, "specs", firstDir, "notes.json"),
          makeKernelSpec("ignored_non_spec")
        );

        const discovered = listSpecFilesRecursive(root).map((abs) =>
          relative(root, abs).replaceAll("\\", "/")
        );
        const expectedRefs = discovered.filter(
          (rel) => !rel.endsWith("broken.lion.json")
        );
        const atoms = collectSpecProofTrustAtoms(root) as readonly unknown[][];
        const trustRefs = atoms
          .filter((atom) => atom[0] === "verified_kernel_trust")
          .map((atom) => (atom[1] as readonly [string, string])[1]);
        expect(trustRefs).toEqual(expectedRefs);
        expect(trustRefs.some((ref) => ref.includes("/."))).toBe(false);
        expect(atoms.at(-1)).toEqual(["wire_kernel_roundtrip", true]);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 12 } }
  );
});
