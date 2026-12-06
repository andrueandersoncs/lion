import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { validateSpecExpressions } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { load } from "../lion.ts";
import {
  collectSpecUnresolvedConstants,
  specUnresolvedConstantsExtension,
} from "../policy/spec-unresolved-constants.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  extractDottedBaseName,
  isScreamingConstantName,
  shouldFlagUnresolvedConstant,
} from "../spec-unresolved-constant-kernel.ts";
import {
  findUnresolvedSpecConstants,
  formatUnresolvedSpecConstantDiagnostic,
} from "../spec-unresolved-constants.ts";
import { emptyFacts } from "./policy-test-helpers.ts";

const UPPER_SEG_RE = /^[A-Z][A-Z0-9]{2,8}$/;
const upperSegSchema = Schema.String.check(
  Schema.isMinLength(3),
  Schema.isMaxLength(9),
  Schema.isPattern(UPPER_SEG_RE)
);
const boolSchema = Schema.Boolean;

describe("modular policy extension & extractor guard: spec-unresolved-constants", () => {
  it.prop(
    "kernel predicates enforce exact SCREAMING_SNAKE_CASE and scope/builtin guards",
    [upperSegSchema, upperSegSchema, boolSchema, boolSchema, boolSchema],
    ([prefix, suffix, isScreaming, isInScope, isBuiltin]) => {
      const constName = `${prefix}_${suffix}`;
      expect(isScreamingConstantName(constName)).toBe(true);
      expect(isScreamingConstantName(prefix)).toBe(false);
      expect(extractDottedBaseName(`${constName}.length`)).toBe(constName);
      expect(extractDottedBaseName(constName)).toBe(constName);

      const expected = isScreaming && !isInScope && !isBuiltin;
      expect(
        shouldFlagUnresolvedConstant(isScreaming, isInScope, isBuiltin)
      ).toBe(expected);
    }
  );

  it.effect.prop(
    "flags unresolved moved SCREAMING_SNAKE_CASE constants in extractor and Datalog policy iff undeclared and unquoted",
    [upperSegSchema, upperSegSchema, boolSchema, boolSchema],
    ([prefix, suffix, declaredInSpec, wrappedInQuote]) =>
      Effect.gen(function* () {
        const constName = `DEFAULT_${prefix}_${suffix}`;
        const spec: LionModuleSpec = {
          constants: declaredInSpec
            ? [
                {
                  export: false,
                  name: constName,
                  type: "number",
                  value: 42,
                },
              ]
            : [],
          description: "Synthetic test spec for unresolved constant guard.",
          functions: [
            {
              body: [
                "begin",
                ["return", wrappedInQuote ? ["quote", constName] : constName],
              ],
              export: true,
              name: "readConfig",
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            },
          ],
          imports: [],
          module: "synthetic-unresolved-const",
          target: "packages/metrics/src/synthetic-unresolved-const.ts",
          theorems: [],
          tier: "compiled-module",
        };

        const shouldFail = !(declaredInSpec || wrappedInQuote);
        const findings = findUnresolvedSpecConstants(spec);
        expect(findings.length > 0).toBe(shouldFail);
        if (shouldFail) {
          const first = findings[0];
          expect(first?.symbol).toBe(constName);
          if (first !== undefined) {
            expect(formatUnresolvedSpecConstantDiagnostic(first)).toContain(
              constName
            );
          }
        }

        const extractErrors = validateSpecExpressions(spec);
        expect(
          extractErrors.some((err) =>
            err.includes(`unresolved constant "${constName}"`)
          )
        ).toBe(shouldFail);

        const root = mkdtempSync(join(tmpdir(), "lion-spec-unresolved-const-"));
        try {
          mkdirSync(join(root, "specs/metrics"), { recursive: true });
          writeFileSync(
            join(root, "specs/metrics/synthetic-unresolved-const.lion.json"),
            `${JSON.stringify(spec, null, 2)}\n`,
            "utf8"
          );

          const records = collectSpecUnresolvedConstants(root);
          expect(records.length > 0).toBe(shouldFail);

          const lion = yield* load(join(REPOSITORY, CORE));
          const policyProgram = loadPolicyProgram(REPOSITORY);
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: specUnresolvedConstantsExtension.collectAtoms(root, []),
          };
          const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
          const hit = report.violations.find(
            (v) => v.kind === "spec-unresolved-constant"
          );
          expect(hit !== undefined).toBe(shouldFail);
          if (hit) {
            expect(formatPolicyHint(hit)).toContain(constName);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "ignores parameterized, imported, or locally bound SCREAMING_SNAKE_CASE identifiers",
    [upperSegSchema, upperSegSchema],
    ([prefix, suffix]) => {
      const paramConst = `PARAM_${prefix}_${suffix}`;
      const importConst = `IMPORT_${prefix}_${suffix}`;
      const localConst = `LOCAL_${prefix}_${suffix}`;
      const spec: LionModuleSpec = {
        constants: [],
        description: "Synthetic test spec for bound constants.",
        functions: [
          {
            body: [
              "begin",
              ["define", localConst, "1"],
              ["return", ["array/make", paramConst, importConst, localConst]],
            ],
            export: true,
            name: "useAll",
            params: [[paramConst, "string"]],
            returns: "readonly unknown[]",
            runtimeOnly: true,
          },
        ],
        imports: [
          {
            from: "./other.ts",
            names: [importConst],
          },
        ],
        module: "synthetic-bound-const",
        target: "packages/metrics/src/synthetic-bound-const.ts",
        theorems: [],
        tier: "compiled-module",
      };
      expect(findUnresolvedSpecConstants(spec)).toEqual([]);
    }
  );
});
