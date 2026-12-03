/**
 * Property-based tests for auto-discovered `POLICY_EXTENSIONS` and the modular
 * `policy-modularity` policy extension (`packages/metrics/src/policy/policy-modularity.ts`).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  discoverPolicyExtensionFiles,
  isPolicyExtensionSpec,
  POLICY_EXTENSIONS,
} from "../policy/extensions.ts";
import {
  hasExportedPolicyExtensionSpec,
  isValidLionBeginProgram,
} from "../policy/policy-modularity.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  identArb,
  identSchema,
  policyProgram,
} from "./policy-test-helpers.ts";

describe("modular policy extension: policy-modularity", () => {
  it.prop(
    "discoverPolicyExtensionFiles excludes registry/type/test files, isPolicyExtensionSpec validates specs, and POLICY_EXTENSIONS auto-discovers modular plugins",
    {
      names: Schema.Array(identSchema).check(Schema.isMaxLength(5)),
    },
    ({ names }) => {
      const unique = [...new Set(names)].sort();
      const dir = mkdtempSync(join(tmpdir(), "lion-policy-ext-"));
      try {
        writeFileSync(join(dir, "extensions.ts"), "export const x = 1;\n");
        writeFileSync(join(dir, "types.ts"), "export type X = number;\n");
        writeFileSync(join(dir, "helper.test.ts"), "export const t = 1;\n");
        writeFileSync(join(dir, "types.d.ts"), "export type D = string;\n");
        for (const name of unique) {
          writeFileSync(join(dir, `${name}.ts`), `export const ${name} = 1;\n`);
        }
        expect(discoverPolicyExtensionFiles(dir)).toEqual(
          unique.map((name) => `${name}.ts`)
        );
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }

      expect(
        isPolicyExtensionSpec({ collectAtoms: () => [], name: "sample" })
      ).toBe(true);
      expect(isPolicyExtensionSpec({ name: "missing-fn" })).toBe(false);
      expect(isPolicyExtensionSpec(null)).toBe(false);

      const liveNames = POLICY_EXTENSIONS.map((ext) => ext.name);
      expect(liveNames).toContain("composite-vitest-tsconfig");
      expect(liveNames).toContain("policy-modularity");
      expect(liveNames).toContain("unscaled-test-timeout");
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "enforces policy-monolith-ratchet, orphan-policy-extension, and malformed-policy-invariant-file with kernel-verified why proofs",
    {
      exceedsMonolith: Schema.Boolean,
      malformedInv: Schema.Boolean,
      orphanExt: Schema.Boolean,
      slug: identArb,
    },
    ({ exceedsMonolith, malformedInv, orphanExt, slug }) =>
      Effect.gen(function* () {
        const extSrc = orphanExt
          ? `export const helper_${slug} = 42;\n`
          : `export const ${slug}Ext = { collectAtoms: () => [], name: "${slug}" };\n`;
        expect(hasExportedPolicyExtensionSpec(extSrc)).toBe(!orphanExt);

        const invSrc = malformedInv
          ? `{"not": "a begin array"}`
          : `["begin", ["relation", "r_${slug}", ["x"]]]`;
        expect(isValidLionBeginProgram(invSrc)).toBe(!malformedInv);

        const lion = yield* load(join(REPOSITORY, CORE));
        const extPath = `packages/metrics/src/policy/${slug}.ts`;
        const invPath = `policy/invariants/${slug}.json`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          extraAtoms: [
            [
              "policy_monolith_lines",
              ["quote", "packages/metrics/src/policy.ts"],
              exceedsMonolith ? 9999 : 1500,
            ],
            ["policy_extension_module", ["quote", extPath], !orphanExt],
            ["policy_invariant_file", ["quote", invPath], !malformedInv],
          ],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const monoHit = report.violations.find(
          (v) => v.kind === "policy-monolith-ratchet"
        );
        const orphanHit = report.violations.find(
          (v) => v.kind === "orphan-policy-extension" && v.subject === extPath
        );
        const malformedHit = report.violations.find(
          (v) =>
            v.kind === "malformed-policy-invariant-file" &&
            v.subject === invPath
        );

        expect(monoHit !== undefined).toBe(exceedsMonolith);
        expect(orphanHit !== undefined).toBe(orphanExt);
        expect(malformedHit !== undefined).toBe(malformedInv);
        for (const hit of [monoHit, orphanHit, malformedHit]) {
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toBeDefined();
          }
        }
      }),
    { arbitrary: { runs: 15 } }
  );
});
