/**
 * Property-based tests for the modular `composite-vitest-tsconfig` policy
 * extension (`packages/metrics/src/policy/composite-vitest-tsconfig.ts`).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { load } from "../lion.ts";
import { checkCompositeVitestTsconfig } from "../policy/composite-vitest-tsconfig.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

describe("modular policy extension: composite-vitest-tsconfig", () => {
  it.effect.prop(
    "detects composite-tsconfig-missing-vitest-shared via modular policy/invariants and PolicyExtension with kernel-verified why proofs",
    {
      composite: Schema.Boolean,
      excludesVitest: Schema.Boolean,
      importsShared: Schema.Boolean,
      includesShared: Schema.Boolean,
      suffix: identArb,
    },
    ({ composite, excludesVitest, importsShared, includesShared, suffix }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-composite-vitest-"));
        let missing = false;
        try {
          writeFileSync(
            join(root, "vitest.config.ts"),
            importsShared
              ? 'import { sharedVitestTestConfig } from "../../vitest.shared.ts";\nexport default { test: sharedVitestTestConfig() };\n'
              : "export default { test: {} };\n"
          );
          writeFileSync(
            join(root, "tsconfig.json"),
            JSON.stringify({
              compilerOptions: { composite },
              ...(excludesVitest ? { exclude: ["vitest.config.ts"] } : {}),
              include: includesShared
                ? ["src", "*.config.ts", "../../vitest.shared.ts"]
                : ["src", "*.config.ts"],
            })
          );
          missing = checkCompositeVitestTsconfig(root);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }

        const expectedMissing =
          importsShared && composite && !excludesVitest && !includesShared;
        expect(missing).toBe(expectedMissing);

        const lion = yield* load(join(REPOSITORY, CORE));
        const pkg = `@lionlang/pkg-${suffix}`;
        const dir = `packages/${suffix}`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          extraAtoms: [
            [
              "workspace_vitest_tsconfig",
              ["quote", pkg],
              ["quote", dir],
              missing,
            ],
          ],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) =>
            v.kind === "composite-tsconfig-missing-vitest-shared" &&
            v.subject === pkg
        );
        if (expectedMissing) {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          expect(hit?.proofValid).toBe(true);
          expect(
            formatPolicyHint({
              detail: hit?.detail ?? "",
              kind: "composite-tsconfig-missing-vitest-shared",
              subject: pkg,
            })
          ).toContain("../../vitest.shared.ts");
        } else {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        }
      }),
    { arbitrary: { runs: 25 } }
  );
});
