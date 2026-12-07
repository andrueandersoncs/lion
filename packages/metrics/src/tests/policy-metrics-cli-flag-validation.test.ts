/**
 * Property-based tests for the `metrics-cli-flag-validation` modular policy
 * invariant (both unknown-flag validation and readArguments bypass detection)
 * and `assertKnownFlags` in `report.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditCliFlagValidationSource,
  collectMetricsCliFlagValidationAtoms,
  metricsCliFlagValidationExtension,
} from "../policy/metrics-cli-flag-validation.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { assertKnownFlags, readArguments } from "../report.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const SLUG_RE = /^[a-z][a-z0-9]{1,8}$/;
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(SLUG_RE))
);

describe("metrics-cli-flag-validation modular policy invariant", () => {
  it.prop(
    "auditCliFlagValidationSource detects unvalidated readArguments CLIs, bypassing process.argv CLIs, and accepts assertKnownFlags / unknownFlags",
    {
      cliName: slugArb,
      flagName: slugArb,
      typoName: slugArb,
    },
    ({ cliName, flagName, typoName }) => {
      const file = `packages/metrics/${cliName}.ts`;
      const unvalidated = `const args = readArguments(process.argv.slice(2), ["against"]);\nconsole.log(args.flag("${flagName}"));\n`;
      expect(auditCliFlagValidationSource(file, unvalidated)).toEqual({
        file,
        readsProcessArgv: true,
        usesReadArguments: true,
        validated: false,
      });

      const withAssert = `const args = readArguments(process.argv.slice(2), ["against"]);\nassertKnownFlags("${cliName}", args, ["${flagName}"]);\n`;
      expect(auditCliFlagValidationSource(file, withAssert)).toEqual({
        file,
        readsProcessArgv: true,
        usesReadArguments: true,
        validated: true,
      });

      const withUnknownFlags = `const args = readArguments(process.argv.slice(2), ["against"]);\nconst bad = args.unknownFlags(["${flagName}"]);\n`;
      expect(auditCliFlagValidationSource(file, withUnknownFlags)).toEqual({
        file,
        readsProcessArgv: true,
        usesReadArguments: true,
        validated: true,
      });

      const bypassing = `const isJson = process.argv.includes("--${flagName}");\nconsole.log(isJson);\n`;
      expect(auditCliFlagValidationSource(file, bypassing)).toEqual({
        file,
        readsProcessArgv: true,
        usesReadArguments: false,
        validated: false,
      });

      const known = `known-${flagName}`;
      const typo = `typo-${typoName}`;
      const okArgs = readArguments([`--${known}`], []);
      expect(() => assertKnownFlags(cliName, okArgs, [known])).not.toThrow();

      const badArgs = readArguments([`--${known}`, `--${typo}`], []);
      expect(() => assertKnownFlags(cliName, badArgs, [known])).toThrow(
        `Unknown flag(s) for ${cliName}: --${typo}`
      );
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "Datalog rules flag unvalidated readArguments CLIs and new bypassing CLIs while allowing bootstrap extract.ts, delegated src CLIs, and passing cleanly on live repo",
    { slug: slugArb },
    ({ slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const file = `packages/metrics/new-${slug}.ts`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              ["metrics_cli_flag_validation", ["quote", file], false],
              ["metrics_cli_argv_audit", ["quote", file], true, false],
              [
                "metrics_cli_argv_audit",
                ["quote", "packages/metrics/extract.ts"],
                true,
                false,
              ],
            ],
          })
        );
        const unval = report.violations.find(
          (v) =>
            v.kind === "metrics-cli-unvalidated-flags" && v.subject === file
        );
        expect(unval).toBeDefined();
        expect(unval?.proofValid).toBe(true);

        const bypass = report.violations.find(
          (v) =>
            v.kind === "metrics-cli-bypasses-read-arguments" &&
            v.subject === file
        );
        expect(bypass).toBeDefined();
        expect(bypass?.proofValid).toBe(true);

        // extract.ts is permanently bootstrap-exempt
        expect(
          report.violations.find(
            (v) =>
              v.kind === "metrics-cli-bypasses-read-arguments" &&
              v.subject === "packages/metrics/extract.ts"
          )
        ).toBeUndefined();

        // Delegated ./src/*.ts CLI using readArguments + assertKnownFlags passes
        const root = mkdtempSync(join(tmpdir(), "lion-cli-delegate-"));
        try {
          mkdirSync(join(root, "packages/metrics/src"), { recursive: true });
          writeFileSync(
            join(root, `packages/metrics/del-${slug}.ts`),
            `import { runDel } from "./src/del-${slug}.ts";\nrunDel(process.argv.slice(2));\n`
          );
          writeFileSync(
            join(root, `packages/metrics/src/del-${slug}.ts`),
            `export const runDel = (argv: string[]) => { const args = readArguments(argv, []); assertKnownFlags("del", args, []); };\n`
          );
          const delAtoms = collectMetricsCliFlagValidationAtoms(root);
          const delReport = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({ extraAtoms: delAtoms })
          );
          expect(
            delReport.violations.filter(
              (v) =>
                v.kind === "metrics-cli-unvalidated-flags" ||
                v.kind === "metrics-cli-bypasses-read-arguments"
            )
          ).toEqual([]);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }

        const liveAtoms = collectMetricsCliFlagValidationAtoms(REPOSITORY);
        expect(liveAtoms.length).toBeGreaterThanOrEqual(30);
        const liveReport = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: liveAtoms })
        );
        expect(
          liveReport.violations.filter(
            (v) =>
              v.kind === "metrics-cli-unvalidated-flags" ||
              v.kind === "metrics-cli-bypasses-read-arguments"
          )
        ).toEqual([]);
        expect(metricsCliFlagValidationExtension.name).toBe(
          "metrics-cli-flag-validation"
        );
      }),
    { arbitrary: { runs: 2 } }
  );
});
