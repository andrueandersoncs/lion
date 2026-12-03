/**
 * Property-based tests for the `metrics-cli-flag-validation` modular policy
 * invariant and `assertKnownFlags` in `report.ts`.
 */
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
    "auditCliFlagValidationSource detects unvalidated readArguments CLIs and accepts assertKnownFlags / unknownFlags",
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
        usesReadArguments: true,
        validated: false,
      });

      const withAssert = `const args = readArguments(process.argv.slice(2), ["against"]);\nassertKnownFlags("${cliName}", args, ["${flagName}"]);\n`;
      expect(auditCliFlagValidationSource(file, withAssert)).toEqual({
        file,
        usesReadArguments: true,
        validated: true,
      });

      const withUnknownFlags = `const args = readArguments(process.argv.slice(2), ["against"]);\nconst bad = args.unknownFlags(["${flagName}"]);\n`;
      expect(auditCliFlagValidationSource(file, withUnknownFlags)).toEqual({
        file,
        usesReadArguments: true,
        validated: true,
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
    "Datalog rule flags metrics-cli-unvalidated-flags on synthetic facts and passes cleanly on live repo",
    { slug: slugArb },
    ({ slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const file = `packages/metrics/${slug}.ts`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              ["metrics_cli_flag_validation", ["quote", file], false],
            ],
          })
        );
        const match = report.violations.find(
          (v) =>
            v.kind === "metrics-cli-unvalidated-flags" && v.subject === file
        );
        expect(match).toBeDefined();
        expect(match?.proofValid).toBe(true);

        const liveAtoms = collectMetricsCliFlagValidationAtoms(REPOSITORY);
        expect(liveAtoms.length).toBeGreaterThanOrEqual(9);
        const liveReport = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({ extraAtoms: liveAtoms })
        );
        expect(
          liveReport.violations.filter(
            (v) => v.kind === "metrics-cli-unvalidated-flags"
          )
        ).toEqual([]);
        expect(metricsCliFlagValidationExtension.name).toBe(
          "metrics-cli-flag-validation"
        );
      }),
    { arbitrary: { runs: 2 } }
  );
});
