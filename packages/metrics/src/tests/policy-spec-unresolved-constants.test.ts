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
import { validateSpecExpressions } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { load } from "../lion.ts";
import { discoverOpsProofPaths } from "../ops-ui.ts";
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
  classifyUnresolvedIdentifier,
  extractDottedBaseName,
  isScreamingConstantName,
  shouldFlagUnresolvedConstant,
  shouldFlagUnresolvedIdentifier,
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
const LOWER_SEG_RE = /^[a-z][a-z0-9]{2,7}$/;
const lowerSegSchema = Schema.String.check(
  Schema.isMinLength(3),
  Schema.isMaxLength(8),
  Schema.isPattern(LOWER_SEG_RE)
);
const CAP_SEG_RE = /^[A-Z][a-z0-9]{2,7}$/;
const capSegSchema = Schema.String.check(
  Schema.isMinLength(3),
  Schema.isMaxLength(8),
  Schema.isPattern(CAP_SEG_RE)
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

  it.prop(
    "classifyUnresolvedIdentifier and shouldFlagUnresolvedIdentifier enforce soundness, completeness, priority, and generalization",
    [boolSchema, boolSchema, boolSchema, boolSchema, boolSchema, boolSchema],
    ([isScreaming, isCamel, isPascal, isForward, isInScope, isBuiltin]) => {
      const kind = classifyUnresolvedIdentifier(
        isScreaming,
        isCamel,
        isPascal,
        isForward,
        isInScope,
        isBuiltin
      );
      const flagged = shouldFlagUnresolvedIdentifier(
        isScreaming,
        isCamel,
        isPascal,
        isForward,
        isInScope,
        isBuiltin
      );
      if (isInScope || isBuiltin) {
        expect(kind).toBe("none");
        expect(flagged).toBe(false);
      } else if (isForward) {
        expect(kind).toBe("forward_local");
        expect(flagged).toBe(true);
      } else if (isScreaming) {
        expect(kind).toBe("constant");
        expect(flagged).toBe(true);
      } else if (isCamel) {
        expect(kind).toBe("camel_identifier");
        expect(flagged).toBe(true);
      } else if (isPascal) {
        expect(kind).toBe("pascal_identifier");
        expect(flagged).toBe(true);
      } else {
        expect(kind).toBe("none");
        expect(flagged).toBe(false);
      }
      if (shouldFlagUnresolvedConstant(isScreaming, isInScope, isBuiltin)) {
        expect(flagged).toBe(true);
      }
    }
  );

  it.prop(
    "flags unresolved camelCase and PascalCase bare identifiers iff neither bound nor wrapped in quote",
    [lowerSegSchema, capSegSchema, capSegSchema, boolSchema, boolSchema],
    ([lowerSeg, capSegA, capSegB, boundInScope, wrappedInQuote]) => {
      const camelName = `${lowerSeg}${capSegA}`;
      const pascalName = `${capSegA}${capSegB}`;
      const spec: LionModuleSpec = {
        constants: [],
        description: "Synthetic test spec for camelCase and PascalCase guards.",
        functions: [
          {
            body: [
              "begin",
              [
                "return",
                [
                  "array/make",
                  wrappedInQuote ? ["quote", camelName] : camelName,
                  wrappedInQuote ? ["quote", pascalName] : pascalName,
                ],
              ],
            ],
            export: true,
            name: "checkIdents",
            params: boundInScope
              ? [
                  [camelName, "string"],
                  [pascalName, "string"],
                ]
              : [],
            returns: "readonly unknown[]",
            runtimeOnly: true,
          },
        ],
        imports: [],
        module: "synthetic-camel-pascal",
        target: "packages/metrics/src/synthetic-camel-pascal.ts",
        theorems: [],
        tier: "compiled-module",
      };

      const shouldFail = !(boundInScope || wrappedInQuote);
      const findings = findUnresolvedSpecConstants(spec);
      if (shouldFail) {
        expect(findings.map((f) => f.kind)).toEqual([
          "camel_identifier",
          "pascal_identifier",
        ]);
        expect(findings.map((f) => f.symbol)).toEqual([camelName, pascalName]);
        const errors = validateSpecExpressions(spec);
        expect(
          errors.some((e) => e.includes(`unresolved identifier "${camelName}"`))
        ).toBe(true);
        expect(
          errors.some((e) =>
            e.includes(`unresolved PascalCase identifier "${pascalName}"`)
          )
        ).toBe(true);
      } else {
        expect(findings).toEqual([]);
      }
    }
  );

  it.prop(
    "flags same-enclosing-block forward-referenced local identifiers (TDZ silent stringification) iff referenced before declaration",
    [lowerSegSchema, boolSchema, boolSchema],
    ([localName, declaredBeforeUse, wrappedInQuote]) => {
      const useStmt = [
        "define",
        "finish",
        [
          "lambda",
          [],
          [
            "ts/call",
            ["global", "clearTimeout"],
            wrappedInQuote ? ["quote", localName] : localName,
          ],
        ],
      ];
      const declStmt = ["let", localName, ["undefined"], "unknown"];
      const body = declaredBeforeUse
        ? ["begin", declStmt, useStmt, ["return", "finish"]]
        : ["begin", useStmt, declStmt, ["return", "finish"]];

      const spec: LionModuleSpec = {
        constants: [],
        description: "Synthetic test spec for forward-local TDZ guard.",
        functions: [
          {
            body,
            export: true,
            name: "runTimer",
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        imports: [],
        module: "synthetic-forward-local",
        target: "packages/metrics/src/synthetic-forward-local.ts",
        theorems: [],
        tier: "compiled-module",
      };

      const shouldFail = !(declaredBeforeUse || wrappedInQuote);
      const findings = findUnresolvedSpecConstants(spec);
      expect(findings.length > 0).toBe(shouldFail);
      if (shouldFail) {
        expect(findings[0]?.kind).toBe("forward_local");
        expect(findings[0]?.symbol).toBe(localName);
        const errors = validateSpecExpressions(spec);
        expect(
          errors.some((e) =>
            e.includes(`forward-referenced local "${localName}"`)
          )
        ).toBe(true);
      }
    }
  );

  it.effect(
    "repo regression: worker-cli uses workerLogPath, ops-conductor cancels real timer, repo specs have 0 unresolved identifiers, and formal/TLA+ shards evaluate valid in Lion",
    () =>
      Effect.gen(function* () {
        const workerSrc = readFileSync(
          join(REPOSITORY, "packages/metrics/src/worker-cli.ts"),
          "utf8"
        );
        expect(workerSrc).not.toContain('appendWorkerLogLine("logPath"');
        expect(workerSrc).toContain("appendWorkerLogLine(workerLogPath,");

        const conductorSrc = readFileSync(
          join(REPOSITORY, "packages/metrics/src/ops-conductor.ts"),
          "utf8"
        );
        expect(conductorSrc).not.toContain('clearTimeout("timer")');
        expect(conductorSrc).toContain("clearTimeout(timer)");

        expect(collectSpecUnresolvedConstants(REPOSITORY)).toEqual([]);

        const proofPaths = discoverOpsProofPaths(REPOSITORY);
        const formalRel =
          "packages/metrics/ops/proofs/spec-unresolved-identifiers.formal.lion.json";
        const tlaRel =
          "packages/metrics/ops/proofs/spec-unresolved-identifiers.tla.lion.json";
        expect(proofPaths).toContain(join(REPOSITORY, formalRel));
        expect(proofPaths).toContain(join(REPOSITORY, tlaRel));

        const lion = yield* load(join(REPOSITORY, CORE));
        for (const rel of [formalRel, tlaRel]) {
          const prog = JSON.parse(readFileSync(join(REPOSITORY, rel), "utf8"));
          const res = (yield* lion.run(prog, lion.stdlib)) as readonly {
            readonly holds: boolean;
            readonly name: string;
            readonly valid: boolean;
          }[];
          expect(res.length).toBeGreaterThan(0);
          for (const item of res) {
            expect(item.holds, `${rel} :: ${item.name} holds`).toBe(true);
            expect(item.valid, `${rel} :: ${item.name} valid`).toBe(true);
          }
        }
      })
  );
});
